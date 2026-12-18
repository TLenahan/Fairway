import {
  DEFAULT_SHOT_TAGS,
  ShotRecord,
  WristCoachAngles,
  WristKeyframe,
  WristShot,
} from '@golf/types';

import { toInsightShot } from './projection';

const angles = (extensionDeg: number | null): WristKeyframe['angles'] => ({
  extensionDeg,
  deviationDeg: null,
  rotationDeg: null,
});

const keyframe = (extensionDeg: number | null): WristKeyframe => ({
  tMs: 0,
  tDevS: 0,
  angularSpeedDegS: 0,
  angles: angles(extensionDeg),
  rotVecDeg: [0, 0, 0],
  rotVecFromAddressDeg: [0, 0, 0],
});

const coachAngles = (extensionDeg: number): WristCoachAngles => ({
  extensionDeg,
  deviationDeg: 0,
  rotationDeg: 0,
});

const wristShot = (overrides: Partial<WristShot> = {}): WristShot => ({
  tImpactMs: 1000,
  durationMs: 900,
  peakAngularSpeedDegS: 700,
  calibrated: true,
  addressHeldMs: 400,
  backswingMs: 500,
  topPauseMs: 20,
  downswingMs: 250,
  address: keyframe(4),
  top: keyframe(20),
  impact: keyframe(-2),
  shock: { tMs: 1000, offsetFromImpactMs: 2, peakAbsLsb: 900 },
  ...overrides,
});

const shot = (wrist?: WristShot): ShotRecord => ({
  id: 'shot-1',
  sessionId: 'ses-1',
  clubId: 'club-1',
  shotGuid: 'guid-1',
  capturedAt: 1000,
  discarded: false,
  ...DEFAULT_SHOT_TAGS,
  intent: 'stock',
  warmup: false,
  measured: {
    shotGuid: 'guid-1',
    handedness: 'right',
    impactTimestamp: 0,
    ball: {
      speedMs: 55,
      launchAngleDeg: 18,
      launchDirectionDeg: -1,
      backspinRpm: 6000,
      sidespinRpm: 200,
      rollspinRpm: 6003,
      spinAssurance: 90,
    },
    club: {
      speedMs: 40,
      pathDeg: 1,
      faceAngleDeg: null,
      attackAngleDeg: -4,
      loftDeg: null,
      lieDeg: null,
      faceImpactHMm: null,
      faceImpactVMm: null,
    },
    assurance: {
      spin: 90,
      clubSpeed: 80,
      clubPath: 80,
      faceAngle: 0,
      attackAngle: 80,
      loftAngle: 0,
      lieAngle: 0,
      faceImpactLateral: 0,
      faceImpactVertical: 0,
      clubCalcMethod: null,
    },
    smashFactor: 1.375,
    shotImgPath: null,
  },
  flight: null,
  ...(wrist ? { wrist } : {}),
});

describe('toInsightShot', () => {
  it('stamps the local practice day the shot was hit on', () => {
    const late = new Date(2026, 11, 17, 23, 50).getTime();
    const early = new Date(2026, 11, 18, 0, 10).getTime();
    expect(
      toInsightShot({ ...shot(), capturedAt: late }, 'iron').practiceDay,
    ).toBe('2026-12-17');
    expect(
      toInsightShot({ ...shot(), capturedAt: early }, 'iron').practiceDay,
    ).toBe('2026-12-18');
  });

  it('leaves wrist metrics null when no swing joined', () => {
    const out = toInsightShot(shot(), 'iron');
    expect(out.wristExtTop).toBeNull();
    expect(out.wristExtImpact).toBeNull();
    expect(out.wristExtPeakDown).toBeNull();
    expect(out.flipFlag).toBeNull();
  });

  it('falls back to raw keyframe angles when the swing has no coach block', () => {
    const out = toInsightShot(shot(wristShot()), 'iron');
    expect(out.wristExtTop).toBe(20);
    expect(out.wristExtImpact).toBe(-2);
    // peak-down only exists in the coach block — no flip verdict without it
    expect(out.wristExtPeakDown).toBeNull();
    expect(out.flipFlag).toBeNull();
  });

  it('prefers the calibrated coach keyframes and flags a cast', () => {
    const out = toInsightShot(
      shot(
        wristShot({
          coach: {
            status: 'ok',
            keyframes: {
              setup: coachAngles(5),
              top: coachAngles(24),
              impact: coachAngles(-1),
              peakDownExtensionDeg: 30,
            },
          },
        }),
      ),
      'iron',
    );
    expect(out.wristExtTop).toBe(24); // coach block wins over the raw 20
    expect(out.wristExtImpact).toBe(-1);
    expect(out.wristExtPeakDown).toBe(30);
    expect(out.flipFlag).toBe(true); // 30 − 24 ≥ 3° margin
  });

  it('clears the flip flag when peak-down stays at the top extension', () => {
    const out = toInsightShot(
      shot(
        wristShot({
          coach: {
            status: 'ok',
            keyframes: {
              setup: coachAngles(5),
              top: coachAngles(24),
              impact: coachAngles(-1),
              peakDownExtensionDeg: 25,
            },
          },
        }),
      ),
      'iron',
    );
    expect(out.flipFlag).toBe(false); // 25 − 24 < 3° margin
  });

  it('keeps a dropped coach block from masquerading as data', () => {
    const out = toInsightShot(
      shot(wristShot({ coach: { status: 'dropped', reason: 'uncalibrated' } })),
      'iron',
    );
    expect(out.wristExtTop).toBe(20); // raw fallback
    expect(out.wristExtPeakDown).toBeNull();
    expect(out.flipFlag).toBeNull();
  });

  it('carries path and attack angle from a bare club, and leaves sticker channels null', () => {
    const out = toInsightShot(shot(), 'iron');
    expect(out.clubPathDeg).toBe(1);
    expect(out.attackAngleDeg).toBe(-4);
    // No stickers: face and loft were assurance-0, so neither derived channel
    // may appear — a 0 here would read as "perfectly square".
    expect(out.faceAngleDeg).toBeNull();
    expect(out.faceToPathDeg).toBeNull();
    expect(out.dynamicLoftDeg).toBeNull();
    expect(out.spinLoftDeg).toBeNull();
  });

  it('derives face-to-path and spin loft once stickers light up face and loft', () => {
    const base = shot();
    const stickered: ShotRecord = {
      ...base,
      measured: {
        ...base.measured,
        club: { ...base.measured.club, faceAngleDeg: 3, loftDeg: 24 },
      },
    };
    const out = toInsightShot(stickered, 'iron');
    expect(out.faceAngleDeg).toBe(3);
    expect(out.faceToPathDeg).toBe(2); // face 3 − path 1: open to path, fades
    expect(out.dynamicLoftDeg).toBe(24);
    expect(out.spinLoftDeg).toBe(28); // loft 24 − attack (−4)
  });
});
