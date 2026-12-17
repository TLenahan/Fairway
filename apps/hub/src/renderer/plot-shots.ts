import { ShotRowDto } from '../shared/protocol';
import { M_TO_YD } from './format';
import {
  lateralAt,
  PatternEllipse,
  patternEllipse,
  planPath,
  PlanPoint,
  Point2,
  sideProfile,
} from './geometry';

/** Two standard deviations: the ellipse holds most of a stable pattern. */
export const PATTERN_SIGMAS = 2;

export interface PlotShot {
  shot: ShotRowDto;
  color: string;
}

/** A shot the flight model ran on — the only ones with a landing to draw. */
export interface Landed {
  carryYd: number;
  totalYd: number | null;
  offlineYd: number;
}

export function landed(shot: ShotRowDto): Landed | null {
  if (shot.carryM === null || shot.offlineM === null) return null;
  return {
    carryYd: shot.carryM * M_TO_YD,
    totalYd: shot.totalM === null ? null : shot.totalM * M_TO_YD,
    offlineYd: shot.offlineM * M_TO_YD,
  };
}

/** The side-profile tracer in yards, or null when the model has not run. */
export function profileYd(shot: ShotRowDto): Point2[] | null {
  if (shot.carryM === null || shot.apexM === null || shot.descentDeg === null) {
    return null;
  }
  return sideProfile({
    carryM: shot.carryM,
    apexM: shot.apexM,
    launchAngleDeg: shot.launchAngleDeg,
    descentDeg: shot.descentDeg,
  }).map((p) => ({ x: p.x * M_TO_YD, y: p.y * M_TO_YD }));
}

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * The flight in three dimensions, in yards: the side profile's height and the
 * plan view's lateral at the same distance downrange, then the rollout on the
 * ground. Both halves come from the same flight-model numbers.
 */
export function flight3dYd(
  shot: ShotRowDto,
): { flight: Point3[]; roll: Point3[] } | null {
  const profile = profileYd(shot);
  const plan = planYd(shot);
  if (
    profile === null ||
    plan === null ||
    shot.carryM === null ||
    shot.offlineM === null
  ) {
    return null;
  }
  const z = lateralAt({
    carryM: shot.carryM,
    totalM: shot.totalM,
    offlineM: shot.offlineM,
    launchDirectionDeg: shot.launchDirectionDeg,
  });
  return {
    flight: profile.map((p) => ({
      x: p.x,
      y: p.y,
      z: z(p.x / M_TO_YD) * M_TO_YD,
    })),
    roll: plan.roll.map((p) => ({ x: p.x, y: 0, z: p.z })),
  };
}

/** The top-down tracer in yards (x downrange, z right). */
export function planYd(
  shot: ShotRowDto,
): { flight: PlanPoint[]; roll: PlanPoint[] } | null {
  if (shot.carryM === null || shot.offlineM === null) return null;
  const path = planPath({
    carryM: shot.carryM,
    totalM: shot.totalM,
    offlineM: shot.offlineM,
    launchDirectionDeg: shot.launchDirectionDeg,
  });
  const yd = (p: PlanPoint): PlanPoint => ({
    x: p.x * M_TO_YD,
    z: p.z * M_TO_YD,
  });
  return { flight: path.flight.map(yd), roll: path.roll.map(yd) };
}

/** The landing pattern of a group of shots, in yards. */
export function patternYd(shots: ShotRowDto[]): PatternEllipse | null {
  const points = shots
    .map(landed)
    .filter((l): l is Landed => l !== null)
    .map((l) => ({ x: l.carryYd, z: l.offlineYd }));
  return patternEllipse(points, PATTERN_SIGMAS);
}

/** The ellipse outline as world points, for mapping through any projection. */
export function ellipseOutline(
  ellipse: PatternEllipse,
  steps = 64,
): PlanPoint[] {
  const angle = (ellipse.angleDeg * Math.PI) / 180;
  const ux = Math.cos(angle);
  const uz = Math.sin(angle);
  const points: PlanPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const phi = (2 * Math.PI * i) / steps;
    const a = ellipse.semiMajor * Math.cos(phi);
    const b = ellipse.semiMinor * Math.sin(phi);
    points.push({
      x: ellipse.centerX + a * ux - b * uz,
      z: ellipse.centerZ + a * uz + b * ux,
    });
  }
  return points;
}

export const svgPath = (points: { sx: number; sy: number }[]): string =>
  points
    .map(
      (p, i) => `${i === 0 ? 'M' : 'L'}${p.sx.toFixed(1)},${p.sy.toFixed(1)}`,
    )
    .join('');
