import { BODY_BONES, BODY_JOINTS, BodyJoint, PoseFrame } from '@golf/types';

/** Joints and bones below this confidence are left out of the drawing. */
export const MIN_CONFIDENCE = 0.3;

/**
 * The pose frame to show at a video time, or null when the time is outside
 * the tracked stretch. Frames are in time order; the nearest one within one
 * sample interval wins.
 */
export function poseFrameAt(
  frames: PoseFrame[],
  ms: number,
  fps: number,
): PoseFrame | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t < ms) lo = mid + 1;
    else hi = mid;
  }
  const after = frames[lo];
  const before = lo > 0 ? frames[lo - 1] : null;
  const nearest =
    before && Math.abs(before.t - ms) <= Math.abs(after.t - ms) ? before : after;
  return Math.abs(nearest.t - ms) <= 1000 / fps ? nearest : null;
}

/**
 * Where a video's picture sits inside its element: `<video>` letterboxes to
 * keep the aspect, so a point is placed inside that box, not the element.
 */
export function pictureRect(
  element: { width: number; height: number },
  video: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  if (video.width <= 0 || video.height <= 0) {
    return { x: 0, y: 0, width: element.width, height: element.height };
  }
  const scale = Math.min(element.width / video.width, element.height / video.height);
  const width = video.width * scale;
  const height = video.height * scale;
  return {
    x: (element.width - width) / 2,
    y: (element.height - height) / 2,
    width,
    height,
  };
}

const INDEX = new Map<BodyJoint, number>(BODY_JOINTS.map((joint, i) => [joint, i]));

/** The bones to draw for one frame, in element pixels. */
export function skeletonLines(
  frame: PoseFrame,
  rect: { x: number; y: number; width: number; height: number },
): { from: [number, number]; to: [number, number] }[] {
  const { points } = frame;
  if (!points) return [];
  const at = (joint: BodyJoint): [number, number] | null => {
    const i = (INDEX.get(joint) ?? 0) * 3;
    if (points[i + 2] < MIN_CONFIDENCE) return null;
    return [rect.x + points[i] * rect.width, rect.y + points[i + 1] * rect.height];
  };
  const lines: { from: [number, number]; to: [number, number] }[] = [];
  for (const [a, b] of BODY_BONES) {
    const from = at(a);
    const to = at(b);
    if (from && to) lines.push({ from, to });
  }
  return lines;
}
