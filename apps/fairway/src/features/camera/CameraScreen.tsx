import { ClipView } from '@golf/types';
import { Button, Card, Pill, tw } from '@golf/ui';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { z } from 'zod';

import {
  CameraHealth,
  FilmingFormat,
  SwingCamera,
  SwingCameraPreview,
} from '../../../modules/swing-camera';
import { useSettings } from '@/services/context';

import {
  CaptureEvent,
  createCaptureLoop,
  fetchPending,
  normalizeHubUrl,
  uploadUrl,
} from './capture-loop';
import { PoseEvent, PoseQueue, createPoseQueue, sendPose } from './pose-queue';

const KEEP_AWAKE_TAG = 'swing-camera';
const POLL_MS = 300;
const HEALTH_MS = 1_000;
/** Ten seconds of 1080p240 is ~60–100 MB of temp files; enough for 5 s of run-up plus margin. */
const BUFFER = { maxFps: 240, segmentSeconds: 1, keepSeconds: 10 } as const;

const VIEWS: Array<{ value: ClipView; label: string }> = [
  { value: 'face_on', label: 'Face-on' },
  { value: 'down_the_line', label: 'Down the line' },
];

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'filming'; format: FilmingFormat }
  | { kind: 'error'; message: string };

/** The hub answers a filed clip with the clip; only its id is needed here. */
const FiledClipSchema = z.object({ id: z.string() });

const describePose = (event: PoseEvent): string => {
  switch (event.kind) {
    case 'tracked':
      return `Tracked the swing: ${event.frames} frames in ${(event.analysisMs / 1000).toFixed(1)} s`;
    case 'track-failed':
      return `Swing tracking failed: ${event.reason}`;
    case 'track-skipped':
      return 'Skipped tracking a swing: shots came faster than tracking';
  }
};

const describe = (event: CaptureEvent): string => {
  switch (event.kind) {
    case 'uploaded':
      return `Sent a ${(event.durationMs / 1000).toFixed(1)} s clip`;
    case 'refused':
      return `Skipped a shot: ${event.reason}`;
    case 'failed':
      return event.shotId ? `Clip failed: ${event.reason}` : `Can't reach the hub: ${event.reason}`;
    case 'other-view':
      return `No phone is filming ${VIEWS.find((v) => v.value === event.view)?.label}. If this phone should, stop and switch the view, or change HUB_CAMERAS.`;
  }
};

/** What the screen should warn about, if anything. */
const warning = (health: CameraHealth): string | null => {
  if (health.error) return `The camera stopped: ${health.error}. Stop and start filming again.`;
  if (health.interrupted) return 'The camera is paused by the system. Keep Fairway open on screen.';
  if (health.pressure === 'serious' || health.pressure === 'critical' || health.pressure === 'shutdown')
    return 'The phone is getting hot. Shade it or give it a break.';
  return null;
};

/**
 * Swing-camera mode: the phone sits on a tripod, films continuously into a
 * 10 s buffer, and sends the hub the stretch around each shot it asks for.
 */
export default function CameraScreen() {
  const hubUrl = useSettings((s) => s.cameraHubUrl);
  const view = useSettings((s) => s.cameraView);
  const update = useSettings((s) => s.update);

  const [typedHub, setTypedHub] = useState(hubUrl ?? '');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [sent, setSent] = useState(0);
  const [lastEvent, setLastEvent] = useState<string | null>(null);
  const [viewHint, setViewHint] = useState<string | null>(null);
  const [health, setHealth] = useState<CameraHealth | null>(null);
  const [lastPose, setLastPose] = useState<string | null>(null);
  const timers = useRef<Array<ReturnType<typeof setInterval>>>([]);
  const poses = useRef<PoseQueue | null>(null);
  /** Cleared on unmount, so a start still in flight stops instead of filming on. */
  const mounted = useRef(true);

  const stop = async (): Promise<void> => {
    timers.current.forEach(clearInterval);
    timers.current = [];
    poses.current?.stop();
    poses.current = null;
    await SwingCamera?.stop();
    void deactivateKeepAwake(KEEP_AWAKE_TAG);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void stop();
    };
  }, []);

  if (!SwingCamera || !SwingCameraPreview) {
    return (
      <View style={tw`flex-1 bg-ivory p-4`}>
        <Card>
          <Text style={tw`text-sm text-ink`}>The swing camera works on iPhone only for now.</Text>
        </Card>
      </View>
    );
  }
  const camera = SwingCamera;

  const start = async (): Promise<void> => {
    const hub = normalizeHubUrl(typedHub);
    if (!hub) {
      setPhase({ kind: 'error', message: 'Enter the hub address, e.g. 192.168.1.20' });
      return;
    }
    update({ cameraHubUrl: hub });
    setTypedHub(hub);
    setPhase({ kind: 'starting' });
    try {
      const access = await camera.requestPermissions();
      if (!mounted.current) return;
      if (!access.camera) {
        setPhase({ kind: 'error', message: 'Camera access is off. Turn it on in Settings › Fairway.' });
        return;
      }
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG);
      const format = await camera.start(BUFFER);
      if (!mounted.current) {
        await stop();
        return;
      }
      const queue = createPoseQueue({
        track: (uri, fromMs, toMs, maxFps) => camera.trackBody(uri, fromMs, toMs, maxFps),
        send: (clipId, pose) => sendPose(hub, clipId, pose),
        discard: (uri) => camera.deleteFile(uri),
        // A queue left over from an earlier run may still finish a swing;
        // only the current one reports.
        onEvent: (event) => {
          if (poses.current === queue) setLastPose(describePose(event));
        },
      });
      poses.current = queue;
      const loop = createCaptureLoop({
        view,
        format,
        keepMs: BUFFER.keepSeconds * 1000,
        pending: () => fetchPending(hub),
        saveWindow: (startMs, endMs) => camera.saveWindow(startMs, endMs),
        upload: async (request, uri, meta) => {
          const result = await camera.upload(uploadUrl(hub, request.id, meta), uri);
          if (result.status < 200 || result.status >= 300) {
            throw new Error(`hub answered ${result.status}: ${result.body}`);
          }
          return FiledClipSchema.parse(JSON.parse(result.body)).id;
        },
        discard: (uri) => camera.deleteFile(uri),
        onUploaded: (clip) => queue.push(clip),
        onEvent: (event) => {
          if (event.kind === 'uploaded') setSent((n) => n + 1);
          if (event.kind === 'other-view') setViewHint(describe(event));
          else setLastEvent(describe(event));
        },
      });
      timers.current = [
        setInterval(() => void loop.poll(), POLL_MS),
        setInterval(() => setHealth(camera.health()), HEALTH_MS),
      ];
      setPhase({ kind: 'filming', format });
      setSent(0);
      setLastEvent(null);
      setLastPose(null);
      setViewHint(null);
    } catch (err) {
      await stop();
      setPhase({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const filming = phase.kind === 'filming';

  return (
    <ScrollView style={tw`flex-1 bg-ivory`} contentContainerStyle={tw`p-4 gap-3`}>
      <View style={tw`h-96 rounded-xl overflow-hidden bg-black`}>
        {filming ? (
          <SwingCameraPreview style={tw`flex-1`} />
        ) : (
          <View style={tw`flex-1 items-center justify-center`}>
            <Text style={tw`text-sm text-silver`}>Preview starts when filming</Text>
          </View>
        )}
      </View>

      <Card>
        {filming ? (
          <Text style={tw`text-sm text-ink`}>
            Filming {phase.format.width}p at {phase.format.fps} fps ·{' '}
            {VIEWS.find((v) => v.value === view)?.label} · {sent} clip{sent === 1 ? '' : 's'} sent
          </Text>
        ) : (
          <>
            <Text style={tw`text-xs text-silver`}>Hub address</Text>
            <TextInput
              value={typedHub}
              onChangeText={setTypedHub}
              placeholder="192.168.1.20"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={tw`border border-silver rounded-lg px-3 py-2 text-ink`}
            />
            <Text style={tw`text-xs text-silver mt-2`}>This phone films</Text>
            <View style={tw`flex-row gap-2`}>
              {VIEWS.map((v) => (
                <Pill
                  key={v.value}
                  label={v.label}
                  selected={view === v.value}
                  onPress={() => update({ cameraView: v.value })}
                />
              ))}
            </View>
          </>
        )}
        {phase.kind === 'error' && <Text style={tw`text-sm text-danger`}>{phase.message}</Text>}
        {filming && health && warning(health) && (
          <Text style={tw`text-sm text-danger`}>{warning(health)}</Text>
        )}
        {filming && health && health.droppedFrames > 0 && (
          <Text style={tw`text-xs text-silver`}>{health.droppedFrames} frames dropped</Text>
        )}
        {lastEvent && <Text style={tw`text-xs text-silver`}>{lastEvent}</Text>}
        {lastPose && <Text style={tw`text-xs text-silver`}>{lastPose}</Text>}
        {filming && viewHint && <Text style={tw`text-xs text-silver`}>{viewHint}</Text>}
        <Button
          label={filming ? 'Stop filming' : 'Start filming'}
          variant={filming ? 'ghost' : 'primary'}
          loading={phase.kind === 'starting'}
          onPress={() => {
            if (filming) {
              void stop().then(() => setPhase({ kind: 'idle' }));
            } else {
              void start();
            }
          }}
        />
      </Card>

      <Text style={tw`text-xs text-silver`}>
        The hub must list this camera: start it with HUB_CAMERAS=phone:
        {view}. Keep the phone plugged in; it stays awake while filming.
      </Text>
    </ScrollView>
  );
}
