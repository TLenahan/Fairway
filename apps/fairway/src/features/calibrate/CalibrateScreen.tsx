import {
  CalibrationProgress,
  FlatRaiseCalibrator,
  RAISE_TARGET_DEG,
} from '@golf/wrist';
import { WristSample } from '@golf/types';
import { Button, Card, SectionTitle, tw } from '@golf/ui';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { useFairwayStore, useServices, useSettings } from '@/services/context';

/**
 * Anatomical calibration, mirroring the vendor's own flow: (1) hold the lead
 * arm straight out in front, forearm parallel to the ground, wrist flat —
 * confirm with a button; (2) slowly raise the forearm 30–45° with the elbow
 * still. The raise auto-captures. The flow is @golf/wrist's
 * FlatRaiseCalibrator, shared with the hub; the result persists in settings
 * and applies to the live stream.
 */

const UI_THROTTLE_MS = 100; // sample events arrive ~100 Hz; render at ~10 Hz

const pctOf = (fraction: number): `${number}%` =>
  `${Math.max(0, Math.min(100, fraction * 100))}%`;

export default function CalibrateScreen() {
  const router = useRouter();
  const { wrist } = useServices();
  const wristConnection = useFairwayStore((s) => s.wristConnection);
  const updateSettings = useSettings((s) => s.update);

  // per-sample work happens in the calibrator — 100 Hz must not re-render 100×/s
  const calibratorRef = useRef(new FlatRaiseCalibrator());
  const [progress, setProgress] = useState<CalibrationProgress>(
    calibratorRef.current.progress(),
  );
  const lastUiRef = useRef(0);
  const { stage, flatProgress, liftDeg, issues, liveAngles } = progress;

  useEffect(() => {
    const calibrator = calibratorRef.current;
    const onSample = (s: WristSample): void => {
      const before = calibrator.progress().stage;
      const calibration = calibrator.push({ qA: s.qA, qB: s.qB });
      if (calibration !== null) {
        wrist.setCalibration(calibration);
        updateSettings({ wristCalibration: calibration });
      }
      const now = Date.now();
      const changed = calibrator.progress().stage !== before;
      if (changed || now - lastUiRef.current >= UI_THROTTLE_MS) {
        lastUiRef.current = now;
        setProgress(calibrator.progress());
      }
    };

    wrist.setEmitSamples(true);
    wrist.on('sample', onSample);
    return () => {
      wrist.off('sample', onSample);
      wrist.setEmitSamples(false);
    };
  }, [wrist, updateSettings]);

  const restart = (): void => {
    calibratorRef.current.reset();
    setProgress(calibratorRef.current.progress());
  };

  const beginFlat = (): void => {
    calibratorRef.current.beginFlat();
    setProgress(calibratorRef.current.progress());
  };

  return (
    <ScrollView
      style={tw`flex-1 bg-ivory`}
      contentContainerStyle={tw`p-4 pb-8`}
    >
      <SectionTitle title="Calibrate wrist sensor" />

      {wristConnection !== 'connected' ? (
        <Card style={tw`border-warning`}>
          <Text style={tw`font-semibold text-ink`}>
            Connect the wrist sensor first
          </Text>
          <View style={tw`mt-2 self-start`}>
            <Button
              label="Go to connect"
              variant="secondary"
              compact
              onPress={() => router.push('/connect')}
            />
          </View>
        </Card>
      ) : (
        <>
          {stage === 'position' && (
            <Card>
              <Text style={tw`font-semibold text-ink`}>
                1 · Get in position
              </Text>
              <Text style={tw`mt-1 text-sm text-ink`}>
                Hold your lead arm straight out in front of you, forearm
                parallel to the ground. Make a fist with a flat top — your
                wrist flat and straight in line with the forearm.
              </Text>
              <View style={tw`mt-3`}>
                <Button label="It's in position" onPress={beginFlat} />
              </View>
            </Card>
          )}

          {stage === 'flat' && (
            <Card>
              <Text style={tw`font-semibold text-ink`}>
                Hold still — capturing the flat position…
              </Text>
              <View style={tw`mt-2 h-1.5 rounded-full bg-green-100`}>
                <View
                  style={[
                    tw`h-1.5 rounded-full bg-green-700`,
                    { width: pctOf(flatProgress) },
                  ]}
                />
              </View>
            </Card>
          )}

          {stage === 'raise' && (
            <Card>
              <Text style={tw`font-semibold text-ink`}>
                2 · Slowly raise your forearm
              </Text>
              <Text style={tw`mt-1 text-sm text-ink`}>
                Keep the elbow still and the wrist flat — lift about 30–45°
                without rotating or drifting sideways.
              </Text>
              <Text style={tw`mt-2 text-3xl font-bold text-green-700`}>
                {Math.round(liftDeg)}°
              </Text>
              <View style={tw`mt-1 h-1.5 rounded-full bg-green-100`}>
                <View
                  style={[
                    tw`h-1.5 rounded-full bg-green-700`,
                    { width: pctOf(liftDeg / RAISE_TARGET_DEG) },
                  ]}
                />
              </View>
            </Card>
          )}

          {stage === 'failed' && (
            <Card style={tw`border-danger`}>
              <Text style={tw`font-semibold text-danger`}>
                That capture didn't pass
              </Text>
              {issues.map((issue) => (
                <Text key={issue} style={tw`mt-1 text-sm text-ink`}>
                  • {issue}
                </Text>
              ))}
              <View style={tw`mt-3 self-start`}>
                <Button label="Try again" onPress={restart} />
              </View>
            </Card>
          )}

          {stage === 'done' && (
            <Card style={tw`border-green-700`}>
              <Text style={tw`font-semibold text-green-700`}>
                Calibrated ✓ — saved for future sessions
              </Text>
              <Text style={tw`mt-1 text-sm text-ink`}>
                Check it: cup your wrist (extension should go positive), then
                bow it (negative).
              </Text>
              {liveAngles && (
                <View style={tw`mt-2 flex-row gap-4`}>
                  <View>
                    <Text style={tw`text-xs uppercase text-silver`}>
                      Extension
                    </Text>
                    <Text style={tw`text-2xl font-bold text-ink`}>
                      {Math.round(liveAngles[0])}°
                    </Text>
                  </View>
                  <View>
                    <Text style={tw`text-xs uppercase text-silver`}>
                      Deviation
                    </Text>
                    <Text style={tw`text-2xl font-bold text-ink`}>
                      {Math.round(liveAngles[1])}°
                    </Text>
                  </View>
                  <View>
                    <Text style={tw`text-xs uppercase text-silver`}>
                      Rotation
                    </Text>
                    <Text style={tw`text-2xl font-bold text-ink`}>
                      {Math.round(liveAngles[2])}°
                    </Text>
                  </View>
                </View>
              )}
              <View style={tw`mt-3 flex-row gap-2`}>
                <Button label="Redo" variant="ghost" compact onPress={restart} />
                <Button
                  label="Done"
                  compact
                  onPress={() => router.back()}
                />
              </View>
            </Card>
          )}
        </>
      )}
    </ScrollView>
  );
}
