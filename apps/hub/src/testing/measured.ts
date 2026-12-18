import { MeasuredShot } from '@golf/types';

/** A measured 7-iron ball for hub specs; `over` sets its speeds and start line. */
export function measuredShot(
  guid: string,
  over: {
    clubSpeedMs?: number;
    ballSpeedMs?: number;
    launchDirectionDeg?: number;
    pathDeg?: number | null;
  } = {},
): MeasuredShot {
  const clubSpeed = over.clubSpeedMs ?? 39.5;
  const ballSpeed = over.ballSpeedMs ?? 54.5;
  return {
    shotGuid: guid,
    handedness: 'right',
    impactTimestamp: 1,
    ball: {
      speedMs: ballSpeed,
      launchAngleDeg: 18.2,
      launchDirectionDeg: over.launchDirectionDeg ?? -1.1,
      backspinRpm: 6100,
      sidespinRpm: 250,
      rollspinRpm: 6105,
      spinAssurance: 90,
    },
    club: {
      speedMs: clubSpeed,
      pathDeg: over.pathDeg === undefined ? 1.1 : over.pathDeg,
      faceAngleDeg: 0.4,
      attackAngleDeg: -4.2,
      loftDeg: 33.5,
      lieDeg: 0.2,
      faceImpactHMm: null,
      faceImpactVMm: null,
    },
    assurance: {
      spin: 90,
      clubSpeed: 80,
      clubPath: 80,
      faceAngle: 80,
      attackAngle: 80,
      loftAngle: 80,
      lieAngle: 80,
      faceImpactLateral: 80,
      faceImpactVertical: 80,
      clubCalcMethod: null,
    },
    smashFactor: ballSpeed / clubSpeed,
    shotImgPath: null,
  };
}
