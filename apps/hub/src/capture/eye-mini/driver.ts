import { CaptureRequest } from '@golf/types';

import { ClipSeam } from '../client';
import { MiniImageServer } from './image-server';

/**
 * Pulls the EYE MINI's impact frames for each shot and files them against the
 * capture request the hub opened for it.
 *
 * The Mini keeps one shot's frames at a time, in /SCAMIMG/CURRENT/, and the
 * next shot overwrites them. So the one thing that matters is that the set
 * pulled is THIS shot's — a set filed against the wrong swing is worse than
 * none, for the same reason as a clip: anything later read off the frames
 * (strike, face) would be attributed to a swing that did not produce it.
 * Three checks, all on `ballimpact.jpg`, the first file the Mini writes:
 *
 *  - **Written around this shot.** Its write time, moved onto the host clock
 *    by the skew the Mini's own Date header shows, has to fall within a few
 *    seconds of when the shot reached the hub. Too early means the folder
 *    still holds an earlier shot (wait for this one's); too late means a
 *    later shot has already overwritten it (give up).
 *  - **Not a set already filed.** Its ETag must differ from the last set this
 *    driver uploaded, so two shots close together cannot both get one set.
 *  - **Unchanged across the pull.** Re-checked after the last frame is
 *    downloaded; if it moved, the set may be half one shot and half the next.
 *
 * Only the newest request is answered. An older one still pending is a shot
 * whose frames are already gone, so it is left to expire.
 */
export interface EyeMiniImagesConfig {
  /** The Mini's image server, or null until the Mini has been discovered. */
  server(): MiniImageServer | null;
  seam: ClipSeam;
  pollMs?: number;
  /** How long after the shot to keep waiting for its frames to appear. */
  waitMs?: number;
  /** How far the frames' write time may sit from the shot, either side. */
  windowMs?: number;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  log?(message: string): void;
}

export interface EyeMiniImages {
  start(): void;
  stop(): void;
  /** One pass over the pending queue. The poll timer calls this. */
  poll(): Promise<void>;
}

const DEFAULTS = {
  pollMs: 300,
  /** Frames have been written ~1.2 s BEFORE the shot reached the hub. */
  waitMs: 8_000,
  /** Generous against the Mini's clock, which is only read to the second. */
  windowMs: 6_000,
  retryMs: 250,
  /** Frames downloaded at once — ~65 small files on a LAN. */
  concurrency: 8,
} as const;

/** The file the Mini writes first, and the one every check is made on. */
export const ANCHOR_FRAME = 'ballimpact.jpg';

const message = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const seconds = (ms: number): string => `${Math.round(ms / 100) / 10}s`;

export function createEyeMiniImages(config: EyeMiniImagesConfig): EyeMiniImages {
  const { seam } = config;
  const pollMs = config.pollMs ?? DEFAULTS.pollMs;
  const waitMs = config.waitMs ?? DEFAULTS.waitMs;
  const windowMs = config.windowMs ?? DEFAULTS.windowMs;
  const now = config.now ?? Date.now;
  const sleep =
    config.sleep ?? ((ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)));
  const log = config.log ?? ((m: string): void => console.log(`[mini-images] ${m}`));

  const handled = new Set<string>();
  let lastEtag: string | null = null;
  let busy = false;
  let timer: NodeJS.Timeout | null = null;

  /** Wait for this shot's frames; returns the anchor's stamp, or throws why not. */
  const awaitFresh = async (
    server: MiniImageServer,
    request: CaptureRequest,
  ): Promise<{ etag: string; modifiedAt: number }> => {
    const deadline = request.requestedAt + waitMs;
    let why = 'no frames on the Mini';
    for (;;) {
      const stamp = await server.stamp(ANCHOR_FRAME);
      if (stamp) {
        const writtenAt = stamp.modifiedAt - stamp.clockSkewMs;
        const offset = writtenAt - request.requestedAt;
        if (offset > windowMs) {
          throw new Error(
            `frames are ${seconds(offset)} after the shot — a later shot has overwritten them`,
          );
        }
        if (stamp.etag === lastEtag) {
          why = 'the Mini still holds the last set filed';
        } else if (offset < -windowMs) {
          why = `newest frames are ${seconds(-offset)} older than the shot`;
        } else {
          return stamp;
        }
      }
      if (now() >= deadline) {
        throw new Error(`nothing fresh within ${seconds(waitMs)} — ${why}`);
      }
      await sleep(DEFAULTS.retryMs);
    }
  };

  const download = async (
    server: MiniImageServer,
    names: string[],
  ): Promise<{ name: string; bytes: Buffer }[]> => {
    const out: { name: string; bytes: Buffer }[] = [];
    for (let i = 0; i < names.length; i += DEFAULTS.concurrency) {
      const batch = names.slice(i, i + DEFAULTS.concurrency);
      const got = await Promise.all(
        batch.map(async (name) => ({ name, bytes: await server.get(name) })),
      );
      out.push(...got);
    }
    return out;
  };

  const fetchSet = async (
    server: MiniImageServer,
    request: CaptureRequest,
  ): Promise<void> => {
    try {
      const anchor = await awaitFresh(server, request);
      const names = await server.list();
      if (!names.includes(ANCHOR_FRAME)) {
        throw new Error(`listing has no ${ANCHOR_FRAME}`);
      }
      const frames = await download(server, names);
      const after = await server.stamp(ANCHOR_FRAME);
      if (after?.etag !== anchor.etag) {
        throw new Error('the frames changed during the pull — the next shot landed');
      }
      await seam.uploadFrames(request, anchor.modifiedAt, frames);
      lastEtag = anchor.etag;
      const kb = Math.round(frames.reduce((n, f) => n + f.bytes.length, 0) / 1024);
      log(
        `shot ${request.shotId}: ${frames.length} frames, ${kb} KB, ` +
          `${seconds(now() - request.requestedAt)} after the shot`,
      );
    } catch (err) {
      log(`shot ${request.shotId}: no frames — ${message(err)}`);
    }
  };

  const poll = async (): Promise<void> => {
    if (busy) return;
    const server = config.server();
    if (!server) return;
    let requests: CaptureRequest[];
    try {
      requests = await seam.pending();
    } catch (err) {
      log(`could not read pending requests: ${message(err)}`);
      return;
    }
    const mine = requests.filter(
      (r) => r.source === 'eye_mini' && r.view === 'impact',
    );
    const live = new Set(mine.map((r) => r.id));
    for (const id of handled) if (!live.has(id)) handled.delete(id);

    const open = mine.filter((r) => !handled.has(r.id));
    const newest = open.at(-1);
    if (!newest) return;
    for (const stale of open.slice(0, -1)) {
      handled.add(stale.id);
      log(`shot ${stale.shotId}: skipped — a later shot has replaced its frames`);
    }

    busy = true;
    handled.add(newest.id);
    try {
      await fetchSet(server, newest);
    } finally {
      busy = false;
    }
  };

  return {
    poll,
    start() {
      if (timer) return;
      timer = setInterval(() => void poll(), pollMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
