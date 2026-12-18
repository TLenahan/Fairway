import { ClipViewSchema } from '@golf/types';
import { z } from 'zod';

/**
 * Labelling club frames to train the club detector on Tim's own garage
 * (Tim, 2026-12-18). Per frame he taps the club head; the hands come from
 * the body tracking's wrists and he moves them only when they are wrong. The
 * shaft runs from the hands to the head, so one tap makes all three boxes.
 *
 * Points are fractions of the upright frame, origin top-left, like the pose.
 * Boxes are worked out from the points when they are drawn or exported, so
 * their sizes can change without labelling again.
 */

/** Where in each swing frames are picked, in ms from impact: address to finish. */
export const LABEL_OFFSETS_MS = [
  -1300, -900, -600, -400, -250, -120, -40, 0, 80, 300, 700,
] as const;

/**
 * The frames to label in a clip, in whole clip ms, kept inside the clip and
 * clear of its last two frames, where a seek can find no picture.
 */
export function labelTimes(
  impactMs: number,
  durationMs: number,
  fps: number,
): number[] {
  const end = durationMs - 2000 / fps;
  return LABEL_OFFSETS_MS.map((offset) => Math.round(impactMs + offset)).filter(
    (t) => t >= 0 && t < end,
  );
}

const point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
export type LabelPoint = z.infer<typeof point>;

export const FrameLabelSchema = z.object({
  /** clip ms of the frame */
  t: z.number().min(0),
  /** null when the club can't be seen in this frame: it is left out of training */
  head: point.nullable(),
  hands: point.nullable(),
});
export type FrameLabel = z.infer<typeof FrameLabelSchema>;

export const ClipLabelsSchema = z.object({
  frames: z
    .array(FrameLabelSchema)
    .max(LABEL_OFFSETS_MS.length)
    .refine(
      (frames) => new Set(frames.map((f) => f.t)).size === frames.length,
      {
        message: 'one label per frame',
      },
    ),
});

/** One frame to label, as the hub offers it. */
export const LabelFrameSchema = z.object({
  t: z.number(),
  /** the hands from the wrists, or null with no body tracked */
  handsGuess: point.nullable(),
  /** neck to hips as a fraction of the frame's height: sizes the boxes */
  torso: z.number().positive().nullable(),
});
export type LabelFrame = z.infer<typeof LabelFrameSchema>;

export const LabelClipSchema = z.object({
  clipId: z.string(),
  view: ClipViewSchema,
  capturedAt: z.number(),
  frames: z.array(LabelFrameSchema),
  labels: z.array(FrameLabelSchema),
});
export type LabelClip = z.infer<typeof LabelClipSchema>;

/** A box in pixels, centre and size, as Create ML reads it. */
export interface LabelBox {
  label: 'head' | 'shaft' | 'hands';
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Torso when no body was tracked: about a fifth of the frame's height. */
const DEFAULT_TORSO = 0.2;
/** Box sizes as shares of the torso. */
const HEAD_SIZE = 0.2;
const HANDS_SIZE = 0.3;
const SHAFT_THICKNESS = 0.06;

/** A box cut to the image's edges; null when nothing of it is left inside. */
function inside(box: LabelBox, width: number, height: number): LabelBox | null {
  const left = Math.max(0, box.x - box.width / 2);
  const right = Math.min(width, box.x + box.width / 2);
  const top = Math.max(0, box.y - box.height / 2);
  const bottom = Math.min(height, box.y + box.height / 2);
  if (right <= left || bottom <= top) return null;
  return {
    label: box.label,
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * The three boxes for a labelled frame, in pixels of a `width` × `height`
 * image, cut to its edges. Empty when the club couldn't be seen; the head
 * alone when there are no hands.
 */
export function labelBoxes(
  label: FrameLabel,
  torso: number | null,
  width: number,
  height: number,
): LabelBox[] {
  if (!label.head) return [];
  const unit = (torso ?? DEFAULT_TORSO) * height;
  const square = (
    name: LabelBox['label'],
    [x, y]: LabelPoint,
    size: number,
  ): LabelBox => ({
    label: name,
    x: x * width,
    y: y * height,
    width: size * unit,
    height: size * unit,
  });
  const boxes = [square('head', label.head, HEAD_SIZE)];
  if (label.hands) {
    boxes.push(square('hands', label.hands, HANDS_SIZE));
    const [hx, hy] = [label.hands[0] * width, label.hands[1] * height];
    const [cx, cy] = [label.head[0] * width, label.head[1] * height];
    const pad = SHAFT_THICKNESS * unit;
    boxes.push({
      label: 'shaft',
      x: (hx + cx) / 2,
      y: (hy + cy) / 2,
      width: Math.abs(cx - hx) + pad,
      height: Math.abs(cy - hy) + pad,
    });
  }
  return boxes.flatMap((box) => inside(box, width, height) ?? []);
}
