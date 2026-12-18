import { spawn } from 'node:child_process';

/**
 * Finds the moment of impact in a swing video by watching the ball: the
 * frame where the ball stops being on its spot. At 240 fps that is within
 * about 4 ms, where the camera's sound can be tens of milliseconds out (the
 * iPad's was 35–60 ms late, Tim's garage, 2026-12-18) and not by a fixed
 * amount. Sound stays the guide: only the frames near it are searched.
 */

/** Frames in grey, one byte a pixel, with their times on the clip's timeline. */
export interface GreyFrames {
  width: number;
  height: number;
  frames: { t: number; pixels: Uint8Array }[];
}

/** decoded width: a ball is then about 6 px across */
const DECODE_WIDTH = 360;
/** searched around where the sound put impact */
const BEFORE_MS = 250;
const AFTER_MS = 200;
/** a ball's radius and the ring around it that shows the mat */
const BALL_R = 3;
const RING_R = 7;
/** how much brighter than the mat around it a ball is, at least */
const MIN_CONTRAST = 35;
/** a ball whose contrast falls below this share of its start has left */
const GONE = 0.4;
/** the ball lies on the floor: below this share of the picture's height */
const FLOOR = 0.6;
/** the sound is out by tens of milliseconds, not more */
const SOUND_SLACK_MS = 100;
/** gone for this many frames running, so a shadow passing over is not a strike */
const STAYS_GONE = 3;
/** a decode that takes longer than this is stuck */
const DECODE_TIMEOUT_MS = 20_000;

interface Spot {
  x: number;
  y: number;
  contrast: number;
}

/** How much brighter the disc at (x, y) is than the ring around it. */
function contrastAt(
  pixels: Uint8Array,
  width: number,
  x: number,
  y: number,
): number {
  let disc = 0;
  let discN = 0;
  let ring = 0;
  let ringN = 0;
  for (let dy = -RING_R; dy <= RING_R; dy++) {
    for (let dx = -RING_R; dx <= RING_R; dx++) {
      const d2 = dx * dx + dy * dy;
      const v = pixels[(y + dy) * width + x + dx];
      if (d2 <= BALL_R * BALL_R) {
        disc += v;
        discN++;
      } else if (d2 > (BALL_R + 2) ** 2 && d2 <= RING_R * RING_R) {
        ring += v;
        ringN++;
      }
    }
  }
  return disc / discN - ring / ringN;
}

/** Small bright spots on a darker surround: the balls (and other bits) in a frame. */
function spots(pixels: Uint8Array, width: number, height: number): Spot[] {
  const found: Spot[] = [];
  for (let y = RING_R; y < height - RING_R; y += 2) {
    for (let x = RING_R; x < width - RING_R; x += 2) {
      const contrast = contrastAt(pixels, width, x, y);
      if (contrast < MIN_CONTRAST) continue;
      const near = found.find(
        (s) => Math.abs(s.x - x) <= RING_R && Math.abs(s.y - y) <= RING_R,
      );
      if (!near) found.push({ x, y, contrast });
      else if (contrast > near.contrast)
        Object.assign(near, { x, y, contrast });
    }
  }
  return found;
}

/**
 * The time the struck ball left its spot, or null when no ball clearly does.
 * Of the spots in the first frame, the struck ball is gone by the last frame
 * while others (balls lying about, marks) stay. It leaves at the first frame
 * it is no longer clearly there: the club covers it at contact, then it is
 * gone.
 */
export function ballStrikeTime(
  { width, height, frames }: GreyFrames,
  nearMs: number,
): number | null {
  if (frames.length < 4) return null;
  const first = frames[0].pixels;
  const last = frames[frames.length - 1].pixels;
  const left = spots(first, width, height).filter(
    (s) => contrastAt(last, width, s.x, s.y) < GONE * s.contrast,
  );
  // The ball lies on the floor, low in the picture, leaves near when the
  // sound says, and stands out from the mat more than anything else there
  // that leaves then (a shoe, a light patch the legs cross).
  let best: { index: number; contrast: number } | null = null;
  for (const spot of left) {
    if (spot.y < height * FLOOR) continue;
    const gone = frames.map(
      (f) => contrastAt(f.pixels, width, spot.x, spot.y) < GONE * spot.contrast,
    );
    const there = gone.findIndex(
      (g, i) => g && gone.slice(i, i + STAYS_GONE).every(Boolean),
    );
    if (there <= 0) continue;
    if (Math.abs(frames[there].t - nearMs) > SOUND_SLACK_MS) continue;
    if (!best || spot.contrast > best.contrast)
      best = { index: there, contrast: spot.contrast };
  }
  return best === null ? null : frames[best.index].t;
}

/**
 * Decodes `fromMs`–`toMs` of a video to grey frames with ffmpeg, timed on
 * the clip's own timeline (from its first frame).
 */
function readGreyFrames(
  path: string,
  fromMs: number,
  toMs: number,
): Promise<GreyFrames> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', [
      '-nostdin',
      '-v',
      'info',
      // jump near the window, keeping the clip's own frame times
      '-ss',
      String(Math.max(0, fromMs / 1000 - 0.5)),
      '-copyts',
      '-i',
      path,
      '-vf',
      `trim=start=${fromMs / 1000}:end=${toMs / 1000},scale=${DECODE_WIDTH}:-2,format=gray,showinfo`,
      // one output frame per picture (no padding to a constant rate), no sound
      '-fps_mode',
      'passthrough',
      '-an',
      '-f',
      'rawvideo',
      'pipe:1',
    ]);
    const timer = setTimeout(() => ffmpeg.kill('SIGKILL'), DECODE_TIMEOUT_MS);
    const chunks: Buffer[] = [];
    let log = '';
    ffmpeg.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      log += chunk.toString();
    });
    ffmpeg.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    ffmpeg.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`ffmpeg exited ${code}: ${log.slice(-1200)}`));
        return;
      }
      const size = /Stream .*Video: rawvideo.*?, (\d+)x(\d+)/.exec(log);
      // -copyts keeps the file's own times: from its start, they are the clip's.
      const start = Number(
        /Duration: .*?, start: (-?[\d.]+)/.exec(log)?.[1] ?? 0,
      );
      // Paired by showinfo's frame number, not by order of the lines.
      const times: number[] = [];
      for (const m of log.matchAll(/ n:\s*(\d+) .*?pts_time:(-?[\d.]+)/g)) {
        times[Number(m[1])] = (Number(m[2]) - start) * 1000;
      }
      if (!size) {
        reject(new Error('ffmpeg gave no frame size'));
        return;
      }
      const w = Number(size[1]);
      const h = Number(size[2]);
      const all = Buffer.concat(chunks);
      const count = Math.floor(all.length / (w * h));
      if (times.length !== count || times.some((t) => t === undefined)) {
        reject(
          new Error(`ffmpeg gave ${count} frames but ${times.length} times`),
        );
        return;
      }
      resolve({
        width: w,
        height: h,
        frames: Array.from({ length: count }, (_, i) => ({
          t: times[i],
          pixels: new Uint8Array(all.buffer, all.byteOffset + i * w * h, w * h),
        })),
      });
    });
  });
}

/** One search at a time: both cameras upload together, and a Pi decodes slowly. */
let queue: Promise<unknown> = Promise.resolve();

/** Impact in a clip by the ball, searched near `nearMs` (the sound's estimate). */
export function findBallStrike(
  path: string,
  nearMs: number,
): Promise<number | null> {
  const run = queue.then(async () => {
    const frames = await readGreyFrames(
      path,
      Math.max(0, nearMs - BEFORE_MS),
      nearMs + AFTER_MS,
    );
    return ballStrikeTime(frames, nearMs);
  });
  queue = run.catch(() => undefined);
  return run;
}
