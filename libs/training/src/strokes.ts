import { LaunchConditions } from '@golf/types';

/**
 * Strokes lost from a pattern of finishes (training design §3, "How the
 * strokes number is worked out"): a port of the design's sg.py with the
 * verified putting curve of s_strokes.py. The yardstick is the published
 * tour table, used only to price a miss; no target ever comes from it.
 */

const YD_PER_M = 1.0936133;

/* Broadie 2012, table B.1: strokes to hole out from these yards. */
const D = [
  10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 220, 240,
];
const ROUGH = [
  2.34, 2.59, 2.7, 2.78, 2.87, 2.91, 2.93, 2.96, 2.99, 3.02, 3.08, 3.15, 3.23,
  3.31, 3.42, 3.53, 3.64,
];
const SAND = [
  2.43, 2.53, 2.66, 2.82, 2.92, 3.15, 3.21, 3.24, 3.24, 3.23, 3.21, 3.22, 3.28,
  3.4, 3.55, 3.7, 3.84,
];
const FAIRWAY = [
  2.18, 2.4, 2.52, 2.6, 2.66, 2.7, 2.72, 2.75, 2.77, 2.8, 2.85, 2.91, 2.98,
  3.08, 3.19, 3.32, 3.45,
];
const RECOVERY = [
  3.45, 3.51, 3.57, 3.71, 3.79, 3.83, 3.84, 3.84, 3.82, 3.8, 3.78, 3.8, 3.81,
  3.82, 3.87, 3.92, 3.97,
];
/* Tour putts from these feet (Fearing, Acimovic and Graves 2011). */
const PUTT_FT = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 70, 80, 100,
];
const PUTTS = [
  1, 1.001, 1.009, 1.047, 1.125, 1.229, 1.336, 1.433, 1.514, 1.632, 1.711,
  1.791, 1.879, 1.943, 1.996, 2.081, 2.157, 2.232, 2.314, 2.4, 2.512,
];
/** Tour strokes from the tee of a 400-yard par 4 (Broadie). */
const TEE_400 = 3.99;

/** Linear interpolation, held flat beyond the ends (numpy's interp). */
function interp(
  x: number,
  xs: readonly number[],
  ys: readonly number[],
): number {
  if (x <= xs[0]) return ys[0];
  const last = xs.length - 1;
  if (x >= xs[last]) return ys[last];
  let i = 1;
  while (xs[i] < x) i += 1;
  const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return ys[i - 1] + t * (ys[i] - ys[i - 1]);
}

/** The made-up hole (sg.py's defaults). */
export interface HoleSettings {
  /** green radius, yards */
  greenYd: number;
  /** share of greenside misses in sand */
  sandShare: number;
  /** trouble starts this far offline, yards */
  wildYd: number;
  /** extra strokes in trouble */
  wildCost: number;
  /** share of shots past `wildYd` that are in trouble */
  trouble: number;
  /** fairway half-width for a tee shot, yards */
  fairwayHalfYd: number;
}

export const HOLE: HoleSettings = {
  greenYd: 15,
  sandShare: 0.15,
  wildYd: 35,
  wildCost: 0.5,
  trouble: 0.25,
  fairwayHalfYd: 15,
};

/** Where a ball finishes: yards down the line and offline (+ right). */
export interface Finish {
  downYd: number;
  offlineYd: number;
}

/** The trouble-weighted value of a miss off the green, `r` yards out. */
function offGreen(
  r: number,
  offlineYd: number,
  lie: 'rough' | 'fairway',
  hole: HoleSettings,
): number {
  const base =
    lie === 'fairway'
      ? interp(r, D, FAIRWAY)
      : (1 - hole.sandShare) * interp(r, D, ROUGH) +
        hole.sandShare * interp(r, D, SAND);
  const w =
    Math.min(Math.max((Math.abs(offlineYd) - hole.wildYd) / 10, 0), 1) *
    hole.trouble;
  return (1 - w) * base + w * (interp(r, D, RECOVERY) + hole.wildCost);
}

/**
 * Strokes one approach loses against tour, to a flag `holeYd` away, aimed
 * `aimYd` (sg.py `lost`): the ball's carry, then putts or a chip from where
 * it lands.
 */
export function approachLost(
  f: Finish,
  holeYd: number,
  aimYd = 0,
  hole: HoleSettings = HOLE,
): number {
  const x = f.offlineYd + aimYd;
  const y = f.downYd * 1.03 - holeYd;
  const r = Math.hypot(x, y);
  const after =
    r <= hole.greenYd
      ? interp(r * 3, PUTT_FT, PUTTS)
      : offGreen(r, x, 'rough', hole);
  return after + 1 - interp(holeYd, D, FAIRWAY);
}

/** Strokes one drive loses against tour on a 400-yard par 4, aimed `aimYd`. */
export function teeLost(
  f: Finish,
  aimYd = 0,
  hole: HoleSettings = HOLE,
): number {
  const x = f.offlineYd + aimYd;
  const r = Math.hypot(400 - f.downYd, x);
  const lie = Math.abs(x) <= hole.fairwayHalfYd ? 'fairway' : 'rough';
  return 1 + offGreen(r, x, lie, hole) - TEE_400;
}

export type ShotRole = 'approach' | 'tee';

const AIMS = Array.from({ length: 13 }, (_, i) => -15 + 2.5 * i);

/** How a pattern plays: its hole, its best aim, and each ball's loss. */
export interface PatternLoss {
  holeYd: number;
  aimYd: number;
  /** strokes lost per shot, on average */
  perShot: number;
  perBall: number[];
}

const mean = (xs: readonly number[]): number =>
  xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Strokes a pattern loses a shot, aimed the way a sensible golfer would
 * (s_strokes.py `aimed`). An approach plays to its own average carry × 1.03;
 * `at` fixes the hole and the aim, for a what-if on the same hole.
 */
export function patternLoss(
  finishes: readonly Finish[],
  role: ShotRole,
  at: { holeYd: number; aimYd: number } | null = null,
): PatternLoss {
  const holeYd =
    at?.holeYd ??
    (role === 'approach' ? mean(finishes.map((f) => f.downYd)) * 1.03 : 400);
  const lossAt = (aim: number): number[] =>
    finishes.map((f) =>
      role === 'approach' ? approachLost(f, holeYd, aim) : teeLost(f, aim),
    );
  if (at) {
    const perBall = lossAt(at.aimYd);
    return { holeYd, aimYd: at.aimYd, perShot: mean(perBall), perBall };
  }
  let best: PatternLoss | null = null;
  for (const aim of AIMS) {
    const perBall = lossAt(aim);
    const perShot = mean(perBall);
    if (!best || perShot < best.perShot)
      best = { holeYd, aimYd: aim, perShot, perBall };
  }
  if (!best) throw new Error('no aims');
  return best;
}

/** A flight model's finish for a launch: carry for an approach, total for a drive. */
export type Fly = (launch: LaunchConditions) => {
  carryM: number;
  totalM: number;
  offlineM: number;
};

export const finishOf = (
  flight: { carryM: number; totalM: number; offlineM: number },
  role: ShotRole,
): Finish => ({
  downYd: (role === 'approach' ? flight.carryM : flight.totalM) * YD_PER_M,
  offlineYd: flight.offlineM * YD_PER_M,
});
