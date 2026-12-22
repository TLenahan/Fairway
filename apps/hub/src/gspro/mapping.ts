import { MeasuredShot } from '@golf/types';

import {
  BallData,
  ClubData,
  GSPRO_API_VERSION,
  OpenConnectMessage,
} from './message';

/**
 * MeasuredShot (SI, as decoded by @golf/monitor) → GSPro Open Connect v1.
 *
 * Only raw measured data crosses: GSPro runs its own flight model (and its
 * own per-course elevation), so Fairway's flight output — carry included — is
 * never sent, and nothing here is altitude-adjusted.
 */
export const DEVICE_ID = 'Fairway EYE MINI';
export const MS_TO_MPH = 2.2369362920544;

export interface Readiness {
  /** The hub holds a live connection to the MINI. */
  monitorConnected: boolean;
  /** The MINI currently sees a ball in its hitting zone. */
  ballDetected: boolean;
}

export function msToMph(ms: number): number {
  return ms * MS_TO_MPH;
}

/**
 * The MINI reports spin as components (back, side, roll); GSPro wants the
 * magnitude and the tilt of the spin axis. Roll (rifle) spin is about the
 * flight direction and GSPro has no input for it, so it is left out.
 *
 * A negative backspin (topspin — a topped shot or a putt) would put the axis
 * past ±90°, which GSPro's tilt cannot express; the tilt is taken from the
 * backspin magnitude so it stays in range, and `topspin` says so.
 *
 * BackSpin/SideSpin are NOT sent alongside: two spin representations that
 * disagree (topspin) would leave GSPro to pick one. Total + axis is the pair
 * v1 requires.
 */
export function spinFromComponents(
  backspinRpm: number,
  sidespinRpm: number,
): { totalRpm: number; axisDeg: number; topspin: boolean } {
  return {
    totalRpm: Math.hypot(backspinRpm, sidespinRpm),
    axisDeg: (Math.atan2(sidespinRpm, Math.abs(backspinRpm)) * 180) / Math.PI,
    topspin: backspinRpm < 0,
  };
}

const round = (value: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(value * f) / f;
};

export function toBallData(shot: MeasuredShot): BallData {
  const { ball } = shot;
  const spin = spinFromComponents(ball.backspinRpm, ball.sidespinRpm);
  return {
    Speed: round(msToMph(ball.speedMs), 2),
    SpinAxis: round(spin.axisDeg, 2),
    TotalSpin: round(spin.totalRpm, 1),
    HLA: round(ball.launchDirectionDeg, 2),
    VLA: round(ball.launchAngleDeg, 2),
  };
}

/**
 * Club metrics the MINI measured on this shot. Null means "not measured"
 * (assurance 0), so a null field is left out rather than sent as 0. Returns
 * null when club speed itself was not measured — the rest is not worth
 * showing without it.
 */
export function toClubData(shot: MeasuredShot): ClubData | null {
  const { club } = shot;
  if (club.speedMs === null) return null;
  const data: ClubData = { Speed: round(msToMph(club.speedMs), 2) };
  if (club.attackAngleDeg !== null) data.AngleOfAttack = round(club.attackAngleDeg, 2);
  if (club.pathDeg !== null) data.Path = round(club.pathDeg, 2);
  if (club.faceAngleDeg !== null) data.FaceToTarget = round(club.faceAngleDeg, 2);
  if (club.loftDeg !== null) data.Loft = round(club.loftDeg, 2);
  if (club.lieDeg !== null) data.Lie = round(club.lieDeg, 2);
  return data;
}

export function toShotMessage(
  shot: MeasuredShot,
  shotNumber: number,
  readiness: Readiness,
): OpenConnectMessage {
  const club = toClubData(shot);
  return {
    DeviceID: DEVICE_ID,
    Units: 'Yards',
    ShotNumber: shotNumber,
    APIversion: GSPRO_API_VERSION,
    BallData: toBallData(shot),
    ...(club ? { ClubData: club } : {}),
    ShotDataOptions: {
      ContainsBallData: true,
      ContainsClubData: club !== null,
      LaunchMonitorIsReady: readiness.monitorConnected,
      LaunchMonitorBallDetected: readiness.ballDetected,
      IsHeartBeat: false,
    },
  };
}

/** Carries no shot; keeps GSPConnect showing the monitor as connected. */
export function toHeartbeatMessage(
  shotNumber: number,
  readiness: Readiness,
): OpenConnectMessage {
  return {
    DeviceID: DEVICE_ID,
    Units: 'Yards',
    ShotNumber: shotNumber,
    APIversion: GSPRO_API_VERSION,
    ShotDataOptions: {
      ContainsBallData: false,
      ContainsClubData: false,
      LaunchMonitorIsReady: readiness.monitorConnected,
      LaunchMonitorBallDetected: readiness.ballDetected,
      IsHeartBeat: true,
    },
  };
}
