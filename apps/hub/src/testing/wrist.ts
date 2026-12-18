import { WristShot } from '@golf/types';

/** A wrist swing for hub specs: its lead-wrist rotation at the top, from address. */
export function wristSwing(topDeg: number, tImpactMs = 1): WristShot {
  const kf = {
    tMs: tImpactMs,
    tDevS: tImpactMs / 1000,
    angularSpeedDegS: 100,
    angles: { extensionDeg: null, deviationDeg: null, rotationDeg: null },
    rotVecDeg: [0, 0, 0] as [number, number, number],
    rotVecFromAddressDeg: [0, 0, 0] as [number, number, number],
  };
  return {
    tImpactMs,
    durationMs: 1300,
    peakAngularSpeedDegS: 480,
    calibrated: false,
    addressHeldMs: 1800,
    backswingMs: 720,
    topPauseMs: 0,
    downswingMs: 240,
    address: kf,
    top: { ...kf, rotVecFromAddressDeg: [topDeg, 0, 0] },
    impact: kf,
    shock: { tMs: tImpactMs, offsetFromImpactMs: 0, peakAbsLsb: 4000 },
  };
}
