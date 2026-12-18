import {
  CaptureRequest,
  CaptureRequestSchema,
  ClipView,
  ClipViewSchema,
} from '@golf/types';
import { z } from 'zod';

import { AudioEnvelope, findImpact } from './impact';

/**
 * The phone's half of the hub's capture seam (apps/hub/src/capture): poll for
 * requests addressed to this phone and view, find the strike by its sound in
 * the rolling buffer, cut 3 s before it to 1 s after, and upload it quoting
 * the request id, with impact marked as found in the sound (training design
 * §12). The filed clip is then handed on for body tracking.
 *
 * The hub opens a request 0.2–0.9 s after impact, and the phone sees it on
 * its next poll, so the strike is in the 2 s before the phone saw it. No
 * strike heard there: the shot is skipped. A clip filed against the wrong
 * swing is worse than none.
 *
 * Times: the hub stamps `requestedAt` on its own clock. Each poll measures
 * the hub-minus-phone offset from the `now` it returns, and the request is
 * placed on the phone's clock with it.
 */

/** A request for the other view unclaimed this long gets a warning. */
const UNCLAIMED_MS = 10_000;

export const PendingResponseSchema = z.object({
  requests: z.array(CaptureRequestSchema),
  now: z.number(),
});

export interface Pending {
  requests: CaptureRequest[];
  /** hub clock minus phone clock, ms */
  offsetMs: number;
}

export interface Clip {
  uri: string;
  /** phone clock (Unix ms) of the clip's first frame */
  startMs: number;
  durationMs: number;
  /** display size, the way the device was held */
  width: number;
  height: number;
}

/** A clip cut from another clip. */
export interface Trimmed {
  uri: string;
  /** where it starts in the clip it was cut from, ms */
  fromMs: number;
  durationMs: number;
}

export interface ClipMeta {
  durationMs: number;
  fps: number;
  width: number;
  height: number;
  impactOffsetMs: number;
  /** impact was found in the clip's own sound: exact to the frame */
  impactFrom: 'sound';
}

/** A clip the hub filed. Its file now belongs to whoever takes it from here. */
export interface UploadedClip {
  clipId: string;
  uri: string;
  /** milliseconds from the clip's first frame to the strike */
  impactMs: number;
  durationMs: number;
}

export type CaptureEvent =
  | { kind: 'uploaded'; shotId: string; durationMs: number }
  | { kind: 'refused'; shotId: string; reason: string }
  | { kind: 'failed'; shotId: string | null; reason: string }
  /** the hub wants a phone clip, but of the other view: this phone is set wrong */
  | { kind: 'other-view'; view: ClipView };

export interface CaptureLoopDeps {
  view: ClipView;
  format: { fps: number };
  pending(): Promise<Pending>;
  saveWindow(startMs: number, endMs: number): Promise<Clip>;
  /** the clip's sound, in short frames */
  listen(uri: string): Promise<AudioEnvelope>;
  /** cuts [fromMs, toMs) of a clip, in ms from its start, into a new file */
  trim(uri: string, fromMs: number, toMs: number): Promise<Trimmed>;
  /** Sends the clip; resolves with the id the hub filed it under. */
  upload(request: CaptureRequest, uri: string, meta: ClipMeta): Promise<string>;
  discard(uri: string): void;
  /** Takes the clip's file after a good upload, and must discard it when done. */
  onUploaded(clip: UploadedClip): void;
  onEvent(event: CaptureEvent): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  /** run-up kept before impact */
  preRollMs?: number;
  /** follow-through kept after impact */
  postRollMs?: number;
  /** below this much run-up the clip is not a swing clip */
  minPreRollMs?: number;
  /** how far before the phone saw a request the strike may be */
  listenMs?: number;
}

const DEFAULTS = {
  preRollMs: 3_000,
  postRollMs: 1_000,
  minPreRollMs: 1_500,
  listenMs: 2_000,
} as const;

const message = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export interface CaptureLoop {
  /** One pass over the pending queue; a pass already running makes this a no-op. */
  poll(): Promise<void>;
}

export function createCaptureLoop(deps: CaptureLoopDeps): CaptureLoop {
  const now = deps.now ?? Date.now;
  const warned = new Set<string>();
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const preRollMs = deps.preRollMs ?? DEFAULTS.preRollMs;
  const postRollMs = deps.postRollMs ?? DEFAULTS.postRollMs;
  const minPreRollMs = deps.minPreRollMs ?? DEFAULTS.minPreRollMs;
  const listenMs = deps.listenMs ?? DEFAULTS.listenMs;

  /** Requests answered or given up on, so neither is retried. */
  const handled = new Set<string>();
  let busy = false;

  const refuse = (request: CaptureRequest, reason: string): void =>
    deps.onEvent({ kind: 'refused', shotId: request.shotId, reason });

  /** `seen`: phone clock when this poll saw the request. */
  const capture = async (
    request: CaptureRequest,
    offsetMs: number,
    seen: number,
  ): Promise<void> => {
    // the strike comes before the hub's request: one older than the window
    // means the strike is outside it
    const requested = request.requestedAt - offsetMs;
    if (requested < seen - listenMs) {
      refuse(
        request,
        `request is ${Math.round((seen - requested) / 100) / 10}s old; its swing is out of reach`,
      );
      return;
    }
    const wait = seen + postRollMs - now();
    if (wait > 0) await sleep(wait);

    const wide = await deps.saveWindow(
      seen - listenMs - preRollMs,
      seen + postRollMs,
    );
    const files = [wide.uri];
    /** the cut clip, once the hub has filed it: handed on, not discarded */
    let filed: UploadedClip | null = null;
    try {
      const sound = await deps.listen(wide.uri);
      const impact = findImpact(
        sound,
        Math.max(0, seen - listenMs - wide.startMs),
        seen - wide.startMs,
      );
      if (impact === null) {
        refuse(
          request,
          `no strike heard in the ${listenMs / 1000} s before the hub asked`,
        );
        return;
      }
      const clip = await deps.trim(
        wide.uri,
        impact - preRollMs,
        impact + postRollMs,
      );
      files.push(clip.uri);
      const runUpMs = impact - clip.fromMs;
      if (runUpMs < minPreRollMs) {
        refuse(request, `only ${Math.round(runUpMs)} ms of run-up recorded`);
        return;
      }
      const clipId = await deps.upload(request, clip.uri, {
        durationMs: Math.round(clip.durationMs),
        fps: deps.format.fps,
        width: wide.width,
        height: wide.height,
        impactOffsetMs: Math.round(runUpMs),
        impactFrom: 'sound',
      });
      filed = {
        clipId,
        uri: clip.uri,
        impactMs: runUpMs,
        durationMs: clip.durationMs,
      };
      deps.onEvent({
        kind: 'uploaded',
        shotId: request.shotId,
        durationMs: clip.durationMs,
      });
    } finally {
      files
        .filter((uri) => uri !== filed?.uri)
        .forEach((uri) => deps.discard(uri));
    }
    // Handed on rather than deleted: the body is tracked from this same file
    // after the upload, so the next shot is never kept waiting on tracking.
    if (filed) deps.onUploaded(filed);
  };

  return {
    async poll() {
      if (busy) return;
      busy = true;
      try {
        const { requests, offsetMs } = await deps.pending();
        const seen = now();
        const phone = requests.filter(
          (r) => r.source === 'phone' && !handled.has(r.id),
        );
        const mine = phone.filter((r) => r.view === deps.view);
        // A request for the other view is normal for a moment (a second phone
        // uploading). Still unclaimed after a while, nobody films that view:
        // most likely this phone is set wrong. Say so once per request.
        const hubNow = now() + offsetMs;
        for (const r of phone) {
          const view = ClipViewSchema.safeParse(r.view);
          if (!view.success || view.data === deps.view || warned.has(r.id))
            continue;
          if (hubNow - r.requestedAt < UNCLAIMED_MS) continue;
          warned.add(r.id);
          deps.onEvent({ kind: 'other-view', view: view.data });
        }
        for (const request of mine) {
          handled.add(request.id);
          try {
            await capture(request, offsetMs, seen);
          } catch (err) {
            deps.onEvent({
              kind: 'failed',
              shotId: request.shotId,
              reason: message(err),
            });
          }
        }
      } catch (err) {
        deps.onEvent({ kind: 'failed', shotId: null, reason: message(err) });
      } finally {
        busy = false;
      }
    },
  };
}

/** Builds the upload address for one request. */
export function uploadUrl(
  hubUrl: string,
  requestId: string,
  meta: ClipMeta,
): string {
  const params = new URLSearchParams({
    request: requestId,
    durationMs: String(meta.durationMs),
    fps: String(meta.fps),
    width: String(meta.width),
    height: String(meta.height),
    impactOffsetMs: String(meta.impactOffsetMs),
    impactFrom: meta.impactFrom,
  });
  return `${hubUrl.replace(/\/+$/, '')}/api/clips?${params.toString()}`;
}

/**
 * Fetches the pending list and measures the hub's clock against the phone's
 * at the midpoint of the round trip.
 */
export async function fetchPending(
  hubUrl: string,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
  timeoutMs = 2_000,
): Promise<Pending> {
  const sent = now();
  // A hub that stops answering must not hold the loop: every request waiting
  // behind it would age past what the buffer can reach.
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetcher(`${hubUrl.replace(/\/+$/, '')}/api/clips/pending`, {
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
  const received = now();
  if (!res.ok) throw new Error(`hub answered ${res.status}`);
  const body = PendingResponseSchema.parse(await res.json());
  return {
    requests: body.requests,
    offsetMs: body.now - (sent + received) / 2,
  };
}

/** The hub's camera port: the only one it opens to the local network. */
export const HUB_CAMERA_PORT = 4272;

/**
 * Turns a typed or found hub address into a URL: `192.168.1.20` or
 * `fairway.local` gain `http://` and the hub's camera port.
 * Returns null for anything that is not an address.
 */
export function normalizeHubUrl(typed: string): string | null {
  const trimmed = typed.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return null;
    if (!url.port) url.port = String(HUB_CAMERA_PORT);
    return url.origin;
  } catch {
    return null;
  }
}
