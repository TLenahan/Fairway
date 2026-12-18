/**
 * Where a shot's curve sits between a hook and a slice, as a share of its
 * carry: 8 yards of bend is a fade on a 250-yard drive and a slice on a
 * 100-yard wedge. Read for a right-handed golfer: curve left is a draw or
 * hook, curve right a fade or slice.
 */

/** Share of carry at the bar's ends: a hook at the far left, a slice at the far right. */
export const CURVE_BAR_END = 0.12;
/** Below this share of carry the ball flew straight. */
export const STRAIGHT_SHARE = 0.02;
/** From this share of carry a draw is a hook and a fade a slice. */
export const BIG_CURVE_SHARE = 0.06;

export type CurveWord = 'hook' | 'draw' | 'straight' | 'fade' | 'slice';

export interface CurveReading {
  /** 0 is the far left (hook), 1 the far right (slice) */
  position: number;
  /** curve as a share of carry; negative is left */
  share: number;
  word: CurveWord;
}

export function readCurve(
  curveM: number | null,
  carryM: number | null,
): CurveReading | null {
  if (curveM === null || carryM === null || carryM <= 0) return null;
  const share = curveM / carryM;
  const size = Math.abs(share);
  const word: CurveWord =
    size < STRAIGHT_SHARE
      ? 'straight'
      : size < BIG_CURVE_SHARE
        ? share < 0
          ? 'draw'
          : 'fade'
        : share < 0
          ? 'hook'
          : 'slice';
  const clamped = Math.max(-CURVE_BAR_END, Math.min(CURVE_BAR_END, share));
  return { position: 0.5 + clamped / (2 * CURVE_BAR_END), share, word };
}
