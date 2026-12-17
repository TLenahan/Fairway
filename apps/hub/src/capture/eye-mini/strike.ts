import { decode } from 'jpeg-js';

/**
 * Heel/toe strike read off the EYE MINI's impact frames.
 *
 * AN ESTIMATE, AND NOT YET CALIBRATED. What it measures, per camera: in the
 * first frame where the ball has moved — ball and face still in contact; the
 * cameras run at roughly 1,800 fps and contact lasts about one frame — the
 * ball centre's perpendicular distance from the shaft line, toward the toe
 * side, in mm. A toe strike moves the ball along the face away from the
 * shaft, so the number moves with heel/toe. It is not distance from face
 * centre: the cameras look at the face at an angle, so 0 is wherever the
 * shaft line happens to project, the same for every shot with one club and
 * one Mini placement. Strikes marked on the face (foot powder) set where face
 * centre sits on this scale.
 *
 * Scale comes from the ball itself: 42.67 mm across, measured in the same
 * frame, so it follows the ball's distance from the camera.
 *
 * Geometry, as the real frames show it (2026-12-17):
 *  - frames are saved turned 180°; everything here works on them upright
 *    (shaft down from the top edge, club in from the left, toe lower left);
 *  - the 240×180 window is a crop the Mini moves to follow the ball, so
 *    positions compare only within one frame, never across frames;
 *  - a frame can come back corrupt (striped); a camera whose contact frame
 *    does not read cleanly is dropped rather than guessed at.
 */

const BALL_DIAMETER_MM = 42.67;

/** Brighter than this is ball, shaft highlight or powdered face. */
const BRIGHT = 140;
/** A shaft highlight row is a bright run at most this wide (px). */
const MAX_SHAFT_RUN_PX = 8;
const SHAFT_RUN_LEVEL = 120;

export interface CameraStrike {
  camera: string;
  /** the frame the reading was taken from: the first with the ball moving */
  frame: string;
  /** + = toward the toe, relative to the shaft line (see above) */
  toeMm: number;
  ballRadiusPx: number;
}

export interface StrikeReading {
  /** mean over the cameras that read cleanly */
  toeMm: number;
  cameras: CameraStrike[];
}

interface Gray {
  width: number;
  height: number;
  /** upright: the device's 180° turn already undone */
  px: Uint8Array;
}

interface Ball {
  x: number;
  y: number;
  r: number;
}

/** Decode, keep one channel (the frames are monochrome), turn upright. */
export function decodeUpright(bytes: Buffer): Gray {
  const { width, height, data } = decode(bytes, { useTArray: true });
  const n = width * height;
  const px = new Uint8Array(n);
  for (let i = 0; i < n; i++) px[n - 1 - i] = data[i * 4];
  return { width, height, px };
}

/** The ball: the largest bright blob that is round and solidly filled. */
export function findBall(img: Gray): Ball | null {
  const { width: w, height: h, px } = img;
  const seen = new Uint8Array(w * h);
  let best: { n: number; sx: number; sy: number; box: number[] } | null = null;
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || px[start] < BRIGHT) continue;
    const stack = [start];
    seen[start] = 1;
    let n = 0;
    let sx = 0;
    let sy = 0;
    let x0 = w;
    let x1 = 0;
    let y0 = h;
    let y1 = 0;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const x = p % w;
      const y = (p - x) / w;
      n += 1;
      sx += x;
      sy += y;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      const next = [
        x > 0 ? p - 1 : -1,
        x < w - 1 ? p + 1 : -1,
        y > 0 ? p - w : -1,
        y < h - 1 ? p + w : -1,
      ];
      for (const q of next) {
        if (q >= 0 && !seen[q] && px[q] >= BRIGHT) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (!best || n > best.n) best = { n, sx, sy, box: [x0, x1, y0, y1] };
  }
  if (!best || best.n < 600) return null;
  const [x0, x1, y0, y1] = best.box;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const aspect = bw / bh;
  const fill = best.n / ((Math.PI * bw * bh) / 4);
  // Merged with a powdered face or clipped by the frame edge: not a reading.
  if (aspect < 0.85 || aspect > 1.18 || fill < 0.85 || fill > 1.1) return null;
  if (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) return null;
  return { x: best.sx / best.n, y: best.sy / best.n, r: Math.sqrt(best.n / Math.PI) };
}

/**
 * The shaft as a line x = a·y + b, fitted to the brightest narrow run in each
 * row above the ball — wide runs are the ball or a powdered face, not shaft.
 */
export function fitShaft(img: Gray, aboveY: number): { a: number; b: number } | null {
  const { width: w, px } = img;
  const points: [number, number][] = [];
  for (let y = 0; y < Math.min(aboveY, img.height); y++) {
    let best: { x: number; level: number } | null = null;
    for (let x = 0; x < w; x++) {
      if (px[y * w + x] < SHAFT_RUN_LEVEL) continue;
      let end = x;
      let sum = 0;
      while (end < w && px[y * w + end] >= SHAFT_RUN_LEVEL) {
        sum += px[y * w + end];
        end += 1;
      }
      const run = end - x;
      if (run <= MAX_SHAFT_RUN_PX) {
        const level = sum / run;
        if (!best || level > best.level) best = { x: (x + end - 1) / 2, level };
      }
      x = end;
    }
    if (best) points.push([y, best.x]);
  }
  let kept = points;
  for (let pass = 0; pass < 3; pass++) {
    if (kept.length < 15) return null;
    const line = leastSquares(kept);
    const next = kept.filter(([y, x]) => Math.abs(line.a * y + line.b - x) <= 3);
    if (next.length === kept.length) return line;
    kept = next;
  }
  return kept.length >= 15 ? leastSquares(kept) : null;
}

function leastSquares(points: [number, number][]): { a: number; b: number } {
  const n = points.length;
  let sy = 0;
  let sx = 0;
  let syy = 0;
  let syx = 0;
  for (const [y, x] of points) {
    sy += y;
    sx += x;
    syy += y * y;
    syx += y * x;
  }
  const denom = n * syy - sy * sy;
  const a = denom === 0 ? 0 : (n * syx - sy * sx) / denom;
  return { a, b: (sx - a * sy) / n };
}

/** `image0_0012.jpg` → camera "0", frame 12. */
const SEQUENCE = /^image(\d)_(\d+)\.jpg$/;

function readCamera(
  camera: string,
  frames: { name: string; bytes: Buffer }[],
): CameraStrike | null {
  const decodeSafe = (bytes: Buffer): Gray | null => {
    try {
      return decodeUpright(bytes);
    } catch {
      return null;
    }
  };
  const first = decodeSafe(frames[0].bytes);
  const rest = first ? findBall(first) : null;
  if (!rest) return null;
  for (const frame of frames.slice(1)) {
    const img = decodeSafe(frame.bytes);
    const ball = img ? findBall(img) : null;
    if (!img || !ball) return null;
    const moved = Math.hypot(ball.x - rest.x, ball.y - rest.y);
    if (moved <= Math.max(3, 0.15 * rest.r)) continue;
    // First frame with the ball moving: ball and face still in contact.
    const shaft = fitShaft(img, ball.y - ball.r - 3);
    if (!shaft) return null;
    const lineX = shaft.a * ball.y + shaft.b;
    const perpendicularPx = (lineX - ball.x) / Math.sqrt(1 + shaft.a * shaft.a);
    return {
      camera,
      frame: frame.name,
      toeMm: perpendicularPx * (BALL_DIAMETER_MM / 2 / ball.r),
      ballRadiusPx: ball.r,
    };
  }
  return null;
}

/** Read heel/toe off a set's frames, or null when no camera reads cleanly. */
export function readStrike(
  frames: { name: string; bytes: Buffer }[],
): StrikeReading | null {
  const cameras = new Map<string, { index: number; name: string; bytes: Buffer }[]>();
  for (const frame of frames) {
    const match = SEQUENCE.exec(frame.name);
    if (!match) continue;
    const list = cameras.get(match[1]) ?? [];
    list.push({ index: Number(match[2]), ...frame });
    cameras.set(match[1], list);
  }
  const readings: CameraStrike[] = [];
  for (const [camera, list] of [...cameras.entries()].sort()) {
    list.sort((a, b) => a.index - b.index);
    const reading = list.length > 1 ? readCamera(camera, list) : null;
    if (reading) readings.push(reading);
  }
  if (readings.length === 0) return null;
  return {
    toeMm: readings.reduce((sum, r) => sum + r.toeMm, 0) / readings.length,
    cameras: readings,
  };
}
