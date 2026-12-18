import { Club, MeasuredShot } from '@golf/types';

type ClubCategory = Club['category'];

/**
 * Face angle estimated from ball flight, for when the stickers are not read.
 *
 * DISPLAY ONLY. Nothing here feeds the insights engine: an estimate built from
 * start line and path is not a face measurement, and the engine's rule is
 * that a channel it never measured is null. This exists so the shot log has a
 * face reading to look at while the Mini is not reading the stickers, and so
 * the estimate can be checked against the measured face once it is.
 *
 * Start line: the ball starts mostly where the face points, partly along the
 * path, so HLA ≈ k·face + (1 − k)·path and face ≈ (HLA − (1 − k)·path) / k.
 * k rises as loft falls. The shares are the measured ones (training design,
 * section 10 row 14): 0.76 for the driver and woods, 0.69 for hybrids and
 * irons, 0.61 for wedges. Only a driver, a 7-iron and a wedge were measured,
 * so the result is good to a degree or two on a centred strike and no better.
 *
 * Strike: the spin axis is a second, independent read of face − path — the
 * ball curves away from the path toward the face. When it curves clearly the
 * other way from what the estimate says, the likeliest cause is an
 * off-centre strike: gear effect adds spin the face did not cause, and the
 * face twisting moves the start line, so the estimate is wrong for that
 * shot. Gear effect spins a toe strike toward a draw and a heel strike toward
 * a fade, which gives a side, never a distance.
 */

/** Share of the start line set by the face, by club category. */
const FACE_SHARE: Record<ClubCategory, number | null> = {
  driver: 0.76,
  wood: 0.76,
  hybrid: 0.69,
  iron: 0.69,
  wedge: 0.61,
  putter: null,
};

/** Spin axis must clearly lean before its direction counts as a reading. */
export const STRIKE_AXIS_MIN_DEG = 4;
/** An estimated face − path this close to 0 predicts no curve either way. */
export const STRIKE_F2P_MIN_DEG = 1;

export type StrikeGuess = 'centred' | 'heel' | 'toe';

export interface FaceEstimate {
  /** device sign convention, as faceAngleDeg */
  faceDeg: number;
  /** estimated face − path; + curves away from a right-hander (fade) */
  faceToPathDeg: number;
  /** atan(sidespin / backspin); + = rightward spin */
  spinAxisDeg: number;
  /**
   * 'centred' means the spin agrees with the estimate (or is too small to
   * disagree), not that the strike was measured centred. 'heel' / 'toe'
   * means it clearly disagrees, with the side gear effect points to.
   */
  strike: StrikeGuess;
}

const RAD_TO_DEG = 180 / Math.PI;

export function estimateFace(
  shot: MeasuredShot,
  category: ClubCategory,
): FaceEstimate | null {
  const share = FACE_SHARE[category];
  const path = shot.club.pathDeg;
  if (share === null || path === null) return null;
  // Right-handed only: the device's left-handed sign conventions for path and
  // spin are unverified (TRAINING_PROGRAM.md), and the heel/toe call below
  // depends on them agreeing.
  if (shot.handedness !== 'right') return null;
  const { launchDirectionDeg: hla, sidespinRpm, backspinRpm } = shot.ball;
  // A ball driven into the ground has no start line worth solving for.
  if (shot.ball.launchAngleDeg <= 0 || backspinRpm <= 0) return null;

  const faceDeg = (hla - (1 - share) * path) / share;
  const faceToPathDeg = faceDeg - path;
  const spinAxisDeg = Math.atan2(sidespinRpm, backspinRpm) * RAD_TO_DEG;

  const disagrees =
    Math.abs(spinAxisDeg) >= STRIKE_AXIS_MIN_DEG &&
    Math.abs(faceToPathDeg) >= STRIKE_F2P_MIN_DEG &&
    Math.sign(spinAxisDeg) !== Math.sign(faceToPathDeg);

  let strike: StrikeGuess = 'centred';
  if (disagrees) {
    // Rightward spin the face did not explain is a heel strike's gear
    // effect; leftward is a toe strike's.
    strike = spinAxisDeg > 0 ? 'heel' : 'toe';
  }

  return { faceDeg, faceToPathDeg, spinAxisDeg, strike };
}
