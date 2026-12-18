/**
 * How the EYE MINI names the stills of one strike: `image{camera}_{frame}.jpg`
 * for the two high-speed sequences, `ball{camera}_{n}.jpg` for its ball crops,
 * and `ballimpact.jpg` for the composite.
 */
export const COMPOSITE_FRAME = 'ballimpact.jpg';

const SEQUENCE_FRAME = /^image(\d)_(\d+)\.jpg$/;
const BALL_CROP = /^ball(\d)_(\d+)\.jpg$/;

export interface CameraSequence {
  camera: string;
  frames: string[];
}

export interface FrameLayout {
  composite: string | null;
  cameras: CameraSequence[];
  ballCrops: string[];
  /** frames on the shared scrubber: the longest camera's count */
  length: number;
}

const byNumber =
  (pattern: RegExp) =>
  (a: string, b: string): number =>
    Number(pattern.exec(a)?.[2] ?? 0) - Number(pattern.exec(b)?.[2] ?? 0);

export function frameLayout(names: string[]): FrameLayout {
  const cameras = new Map<string, string[]>();
  const ballCrops: string[] = [];
  for (const name of names) {
    const sequence = SEQUENCE_FRAME.exec(name);
    if (sequence) {
      cameras.set(sequence[1], [...(cameras.get(sequence[1]) ?? []), name]);
    } else if (BALL_CROP.test(name)) {
      ballCrops.push(name);
    }
  }
  const sequences = [...cameras.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([camera, frames]) => ({
      camera,
      frames: [...frames].sort(byNumber(SEQUENCE_FRAME)),
    }));
  return {
    composite: names.includes(COMPOSITE_FRAME) ? COMPOSITE_FRAME : null,
    cameras: sequences,
    ballCrops: [...ballCrops].sort(
      (a, b) =>
        (BALL_CROP.exec(a)?.[1] ?? '').localeCompare(
          BALL_CROP.exec(b)?.[1] ?? '',
        ) || byNumber(BALL_CROP)(a, b),
    ),
    length: Math.max(0, ...sequences.map((s) => s.frames.length)),
  };
}

/**
 * The frame where the club meets the ball: the one before the EYE MINI's
 * first ball crop (it crops the ball once it is moving), else the middle.
 */
export function contactFrame(layout: FrameLayout): number {
  const first = Math.min(
    ...layout.ballCrops.map((name) => Number(BALL_CROP.exec(name)?.[2] ?? NaN)),
  );
  if (!Number.isFinite(first)) return Math.floor(layout.length / 2);
  return Math.max(0, Math.min(Math.max(0, layout.length - 1), first - 1));
}

/** The frame a camera shows at a scrubber position, clamped to its own run. */
export const frameAt = (sequence: CameraSequence, index: number): string =>
  sequence.frames[Math.max(0, Math.min(index, sequence.frames.length - 1))];
