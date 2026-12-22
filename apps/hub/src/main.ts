import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';

import Anthropic from '@anthropic-ai/sdk';
import { openNodeDatabase } from '@golf/data/node';
import { ClipView, ClipViewSchema, Environment } from '@golf/types';

import { announceHub } from './capture/announce';
import { findBallStrike } from './capture/ball-strike';
import { extractFrameWithFfmpeg } from './capture/labels';
import { createClipStore } from './capture/clip-store';
import { createHttpClipSeam } from './capture/client';
import { createEyeMiniImages } from './capture/eye-mini/driver';
import {
  MiniImageServer,
  createMiniImageServer,
} from './capture/eye-mini/image-server';
import { createCaptureRegistry } from './capture/requests';
import { runPracticeDayRecap } from './coach/recap-runner';
import { createGsproRelay, loadGsproSettings } from './gspro/config';
import { attachRelayToMonitor } from './gspro/relay';
import { createRecapTracker } from './recap-endpoint';
import { startHubServer } from './server';
import { createHubServices } from './services';
import { createNodeTcpFactory } from './transports/tcp';
import { createNodeUdpFactory } from './transports/udp';

/**
 * Hub entry (`yarn nx run hub:serve`): live EYE MINI discovery + HackMotion
 * stream + per-shot SQLite join, with the session UI served on localhost.
 * macOS note: run through the FairwayHub.app wrapper (tools/make-hub-app.sh)
 * or Bluetooth access gets the process killed — see @golf/hub wrist-ble.ts.
 */
const UI_PORT = 4271;
/** The phone camera's port on the local network: the camera endpoints only. */
const CAMERA_PORT = 4272;

// Tim's garage, 6,500 ft (1,981 m). The hub runs its own flight model, so
// at 0 m every carry and total came out as a sea-level number.
const ENVIRONMENT: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};

interface CameraConfig {
  source: 'phone';
  view: ClipView;
}

/**
 * Cameras the hub should ask for footage, as `source:view` pairs —
 * `HUB_CAMERAS=phone:down_the_line`. Unset means no cameras, and therefore no
 * capture requests: a hub with nothing pointed at the hitting bay should not
 * spend every shot asking an empty room for a clip. The phone finds the hub
 * itself, on Bonjour.
 */
function configuredCameras(): CameraConfig[] {
  const raw = process.env.HUB_CAMERAS?.trim();
  if (!raw) return [];
  return raw.split(',').flatMap((entry) => {
    const [source, view] = entry.trim().split(':');
    if (source !== 'phone') {
      console.log(`[capture] ${entry.trim()} ignored: only the phone films`);
      return [];
    }
    return [{ source, view: ClipViewSchema.parse(view) }];
  });
}

async function main(): Promise<void> {
  // FAIRWAY_DATA_DIR points the whole hub (DB, coach resources, API key) at a
  // scratch directory — how the UI gets exercised against seeded data without
  // touching the real practice history.
  const dataDir = process.env.FAIRWAY_DATA_DIR ?? join(homedir(), '.fairway');
  mkdirSync(dataDir, { recursive: true });
  const db = openNodeDatabase(join(dataDir, 'hub.db'));

  // HUB_NO_BLE=1 skips loading the BLE stack entirely — bare `node` without
  // the FairwayHub.app wrapper is TCC-killed on CoreBluetooth access.
  const requireModule = createRequire(__filename);
  const loadWristBle = (): typeof import('./transports/wrist-ble.js') =>
    requireModule('./transports/wrist-ble');
  const wristTransport = process.env.HUB_NO_BLE
    ? undefined
    : loadWristBle().createNobleWristTransport();

  const services = await createHubServices({
    db,
    tcp: createNodeTcpFactory(),
    udp: createNodeUdpFactory(),
    ...(wristTransport ? { wristTransport } : {}),
    getEnvironment: () => ENVIRONMENT,
    onError: (err) => console.error('[hub]', err.message),
  });

  const { monitor, wrist, store } = services;

  // The Mini's own impact frames (BUILD_SPEC A.9), pulled after every shot
  // unless HUB_MINI_IMAGES=0. Its address is whatever discovery last found.
  const miniImagesOn = process.env.HUB_MINI_IMAGES !== '0';
  let miniImageServer: MiniImageServer | null = null;

  monitor.on('device', (device) => {
    console.log(
      `[mini] discovered ${device.model} ${device.serial} at ${device.ip}`,
    );
    if (miniImagesOn && miniImageServer?.address !== device.ip) {
      miniImageServer = createMiniImageServer(device.ip);
    }
    void monitor.connect(device.ip);
  });
  monitor.on('connection', (state) => console.log(`[mini] ${state}`));

  // GSPro Open Connect relay (handoff/GSPRO_CLOUD.md): raw measured shots
  // straight from the monitor — never Fairway's flight — to the GSPro VM.
  const gsproSettings = loadGsproSettings(process.env, dataDir);
  const gspro = gsproSettings
    ? createGsproRelay(gsproSettings, {
        tcp: createNodeTcpFactory(),
        statusDir: dataDir,
      })
    : null;
  if (gspro) {
    attachRelayToMonitor(gspro, monitor);
    gspro.start();
  } else {
    console.log('[gspro] disabled — set GSPRO_HOST or run `golf init`');
  }
  wrist?.on('connection', (state) => console.log(`[wrist] ${state}`));

  // Capture (Phase 2). The phone keeps a rolling buffer, so the ask goes out
  // AFTER the ball is struck, when the hub already knows which shot it is
  // asking about. That is why a clip is never matched to a shot by timing the
  // way a wrist swing is.
  const cameras = configuredCameras();
  const captureRegistry = createCaptureRegistry();
  const clipStore = createClipStore(join(dataDir, 'clips'));
  if (cameras.length === 0) {
    console.log('[capture] no cameras — set HUB_CAMERAS=phone:down_the_line');
  } else {
    console.log(
      `[capture] ${cameras.map((c) => `${c.source}:${c.view}`).join(', ')}`,
    );
  }

  store.subscribe((state, prev) => {
    const latest = state.sessionShots[0];
    if (latest && latest !== prev.sessionShots[0]) {
      const wristTag = latest.wrist ? ' +wrist' : '';
      // The club assurances and calc method on every line: on the EYE MINI the
      // club channels come and go with the stickers, and this is where the
      // first check of each session gets read.
      const a = latest.measured.assurance;
      console.log(
        `[shot] ${latest.measured.shotGuid} ` +
          `carry ${latest.flight?.carryM.toFixed(1) ?? '—'} m${wristTag} ` +
          `club calc=${a.clubCalcMethod ?? '—'} assurance ` +
          `spd/path/aoa ${a.clubSpeed}/${a.clubPath}/${a.attackAngle} ` +
          `face/loft ${a.faceAngle}/${a.loftAngle} ` +
          `strike ${a.faceImpactLateral}/${a.faceImpactVertical}`,
      );
      for (const camera of cameras) {
        const request = captureRegistry.open({
          shotId: latest.id,
          sessionId: latest.sessionId,
          ...camera,
        });
        console.log(
          `[capture] ${camera.source}:${camera.view} → request ${request.id}`,
        );
      }
      if (miniImageServer) {
        captureRegistry.open({
          shotId: latest.id,
          sessionId: latest.sessionId,
          source: 'eye_mini',
          view: 'impact',
        });
      }
    }
  });

  // Reform Coach: key from env or ~/.fairway/anthropic_api_key (chmod 600)
  const apiKey =
    process.env.ANTHROPIC_API_KEY ??
    ((): string | null => {
      try {
        return readFileSync(join(dataDir, 'anthropic_api_key'), 'utf8').trim();
      } catch {
        return null;
      }
    })();
  // A coach run outlives the request that triggered it, so the UI learns about
  // it here rather than from a response: the tracker is what /api/recaps reads
  // to say "one is being written" or "the last one failed".
  const recapTracker = createRecapTracker();
  let onPracticeDayEnd: ((day: string) => void) | undefined;
  if (apiKey) {
    const coach = {
      client: new Anthropic({ apiKey }),
      data: services.data,
      dataDir,
      handedness: 'right' as const,
    };
    onPracticeDayEnd = (day) => {
      console.log(`[coach] building the recap of ${day}…`);
      recapTracker.begin();
      runPracticeDayRecap(coach, day)
        .then(() => {
          recapTracker.succeed();
          console.log('[coach] recap saved');
        })
        .catch((err: Error) => {
          recapTracker.fail(err.message);
          console.error('[coach]', err.message);
        });
    };
  } else {
    console.log(
      '[coach] disabled — set ANTHROPIC_API_KEY or ~/.fairway/anthropic_api_key',
    );
  }

  const uiDir = join(__dirname, '../dist-ui');
  await startHubServer({
    services,
    environment: ENVIRONMENT,
    uiDir,
    port: UI_PORT,
    recapTracker,
    capture: {
      data: services.data,
      clips: clipStore,
      registry: captureRegistry,
      findImpact: findBallStrike,
      labels: {
        dir: join(dataDir, 'labels'),
        extractFrame: extractFrameWithFfmpeg,
      },
    },
    ...(cameras.length > 0 ? { cameraPort: CAMERA_PORT } : {}),
    ...(onPracticeDayEnd ? { onPracticeDayEnd } : {}),
  });
  const stopAnnounce = cameras.length > 0 ? announceHub(CAMERA_PORT) : null;
  if (cameras.length > 0)
    console.log(
      `[capture] phone camera port ${CAMERA_PORT}${stopAnnounce ? ', on Bonjour' : ''}`,
    );

  // The Mini-image client talks to the seam over loopback, so it starts once
  // the server is listening.
  const miniImages = createEyeMiniImages({
    server: () => miniImageServer,
    seam: createHttpClipSeam(`http://127.0.0.1:${UI_PORT}`),
  });
  if (miniImagesOn) miniImages.start();
  else console.log('[mini-images] off (HUB_MINI_IMAGES=0)');

  store.getState().startDiscovery();
  store.getState().startWristScan();
  console.log(`[hub] running — session UI at http://localhost:${UI_PORT}`);

  const shutDown = (): void => {
    console.log('\n[hub] shutting down');
    stopAnnounce?.();
    miniImages.stop();
    gspro?.stop();
    monitor.disconnect();
    wrist?.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutDown);
  process.on('SIGTERM', shutDown);
}

void main();
