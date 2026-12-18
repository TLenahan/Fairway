import { BODY_JOINTS } from '@golf/types';
import type { BodyJoint, SwingPose } from '@golf/types';

/**
 * Swing numbers from the body alone, read off the face-on clip's tracking:
 * tempo, how far the hips and shoulders turn, and how the head moves. The
 * moment of impact comes from the clip (the strike's sound), the rest from
 * the joints. Lengths are in the golfer's own shoulder widths at address,
 * which face the camera square (a torso bent over the ball looks shorter),
 * so they compare swing to swing without a ruler. Nothing is measured when
 * the swing had already started as the tracking began: there is no address
 * to measure from.
 */
export interface BodyMetrics {
  tempo: { backswingS: number; downswingS: number; ratio: number };
  /** hip turn at the top, degrees from address */
  hipTurnDeg: number | null;
  /** the most the shoulders turn in the backswing, degrees from address */
  shoulderTurnDeg: number | null;
  /**
   * The shoulders reached side-on to the camera: from one flat picture a
   * turn past about 75° cannot be told from 90° or more.
   */
  shoulderTurnAtLeast: boolean;
  /** head (nose) movement from address, in shoulder widths */
  head: {
    /** at the top: + toward the target, − away */
    swayAtTop: number;
    /** at impact: + toward the target, − away */
    swayAtImpact: number;
    /** at impact: + lower than at address, − higher */
    dropAtImpact: number;
  } | null;
}

const MIN_CONFIDENCE = 0.3;
/** the stance before takeaway, measured from the window's start */
const ADDRESS_MS = 150;
/** hands within this much of their address spot (in shoulder widths) have not started back */
const STILL = 0.05;
/** readings are the median over this much either side, against one-frame slips */
const SMOOTH_MS = 20;
/** hands that went back less than this (shoulder widths) leave the target side unknown */
const MIN_BACK = 0.1;
/** the top is looked for no closer to impact than this */
const TOP_BEFORE_IMPACT_MS = 100;
/** below this share of the address width, the shoulders are side-on */
const SIDE_ON = 0.25;

interface Point {
  x: number;
  y: number;
}

const INDEX = Object.fromEntries(BODY_JOINTS.map((joint, i) => [joint, i])) as Record<
  BodyJoint,
  number
>;

interface Frame {
  t: number;
  joint(name: BodyJoint): Point | null;
}

/** Frames in pixels of the upright picture, so x and y share one scale. */
function framesOf(pose: SwingPose): Frame[] {
  const out: Frame[] = [];
  for (const frame of pose.frames) {
    const points = frame.points;
    if (!points) continue;
    out.push({
      t: frame.t,
      joint: (name) => {
        const i = INDEX[name] * 3;
        if (points[i + 2] < MIN_CONFIDENCE) return null;
        return { x: points[i] * pose.width, y: points[i + 1] * pose.height };
      },
    });
  }
  return out;
}

const mid = (a: Point | null, b: Point | null): Point | null =>
  a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : (a ?? b);

const distance = (a: Point | null, b: Point | null): number | null =>
  a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

const hands = (f: Frame): Point | null => mid(f.joint('leftWrist'), f.joint('rightWrist'));
/** The nose only: switching to eyes or ears between frames would jump the point. */
const head = (f: Frame): Point | null => f.joint('nose');

function width(f: Frame, left: BodyJoint, right: BodyJoint): number | null {
  const a = f.joint(left);
  const b = f.joint(right);
  return a && b ? Math.abs(a.x - b.x) : null;
}

/** Degrees turned from square, from how much narrower a width looks. */
const turnFrom = (now: number, square: number): number =>
  (Math.acos(Math.min(1, Math.max(0, now / square))) * 180) / Math.PI;

/** The median of `read` over the frames within `spanMs` of `t`. */
function around(frames: Frame[], t: number, spanMs: number, read: (f: Frame) => number | null) {
  return median(
    frames
      .filter((f) => Math.abs(f.t - t) <= spanMs)
      .map(read)
      .filter((v): v is number => v !== null),
  );
}

const present = (values: (number | null)[]): number[] =>
  values.filter((v): v is number => v !== null);

export function bodyMetrics(pose: SwingPose, impactMs: number): BodyMetrics | null {
  const frames = framesOf(pose);
  if (frames.length < 10) return null;
  const start = frames[0].t;
  const address = frames.filter((f) => f.t <= start + ADDRESS_MS);
  const smoothed = (t: number, read: (f: Frame) => number | null) =>
    around(frames, t, SMOOTH_MS, read);

  const shoulders = median(
    present(address.map((f) => distance(f.joint('leftShoulder'), f.joint('rightShoulder')))),
  );
  const addressX = median(present(address.map((f) => hands(f)?.x ?? null)));
  const addressY = median(present(address.map((f) => hands(f)?.y ?? null)));
  if (!shoulders || addressX === null || addressY === null) return null;
  const addressHands = { x: addressX, y: addressY };

  // The top: the hands at their highest before impact, smoothed.
  let top: { t: number; x: number; y: number } | null = null;
  for (const f of frames) {
    if (f.t >= impactMs - TOP_BEFORE_IMPACT_MS) break;
    const y = smoothed(f.t, (g) => hands(g)?.y ?? null);
    const x = smoothed(f.t, (g) => hands(g)?.x ?? null);
    if (x !== null && y !== null && (!top || y < top.y)) top = { t: f.t, x, y };
  }
  if (!top) return null;

  // The target is the side the hands did not go back to.
  if (Math.abs(top.x - addressHands.x) < MIN_BACK * shoulders) return null;
  const toTarget = top.x < addressHands.x ? 1 : -1;

  // Takeaway: the last moment before the top the hands were still at address.
  let takeaway: number | null = null;
  for (const f of frames) {
    if (f.t >= top.t) break;
    const moved = distance(hands(f), addressHands);
    if (moved !== null && moved <= STILL * shoulders) takeaway = f.t;
  }
  // Already moving as tracking began: the "address" frames are mid-swing.
  if (takeaway === null || takeaway <= start + ADDRESS_MS) return null;

  const backswingS = (top.t - takeaway) / 1000;
  const downswingS = (impactMs - top.t) / 1000;
  const tempo = { backswingS, downswingS, ratio: backswingS / downswingS };

  const hipWidth = (f: Frame) => width(f, 'leftHip', 'rightHip');
  const shoulderWidth = (f: Frame) => width(f, 'leftShoulder', 'rightShoulder');
  const hipSquare = median(present(address.map(hipWidth)));
  const shoulderSquare = median(present(address.map(shoulderWidth)));
  const hipAtTop = smoothed(top.t, hipWidth);
  const hipTurnDeg = hipSquare && hipAtTop !== null ? turnFrom(hipAtTop, hipSquare) : null;

  // The narrowest the shoulders look on the way back is their fullest turn.
  const shoulderWidths = present(
    frames
      .filter((f) => f.t > takeaway && f.t <= top.t)
      .map((f) => smoothed(f.t, shoulderWidth)),
  );
  const narrowest = shoulderWidths.length > 0 ? Math.min(...shoulderWidths) : null;
  const shoulderTurnAtLeast =
    shoulderSquare !== null && narrowest !== null && narrowest < SIDE_ON * shoulderSquare;
  const shoulderTurnDeg =
    shoulderSquare && narrowest !== null
      ? shoulderTurnAtLeast
        ? 75
        : turnFrom(narrowest, shoulderSquare)
      : null;

  const headStartX = median(present(address.map((f) => head(f)?.x ?? null)));
  const headStartY = median(present(address.map((f) => head(f)?.y ?? null)));
  const topX = smoothed(top.t, (f) => head(f)?.x ?? null);
  const impactX = smoothed(impactMs, (f) => head(f)?.x ?? null);
  const impactY = smoothed(impactMs, (f) => head(f)?.y ?? null);
  const headMoves =
    headStartX !== null &&
    headStartY !== null &&
    topX !== null &&
    impactX !== null &&
    impactY !== null
      ? {
          swayAtTop: ((topX - headStartX) * toTarget) / shoulders,
          swayAtImpact: ((impactX - headStartX) * toTarget) / shoulders,
          dropAtImpact: (impactY - headStartY) / shoulders,
        }
      : null;

  return { tempo, hipTurnDeg, shoulderTurnDeg, shoulderTurnAtLeast, head: headMoves };
}
