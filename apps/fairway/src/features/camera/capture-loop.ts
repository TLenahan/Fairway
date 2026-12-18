import { CaptureRequest, CaptureRequestSchema, ClipView, ClipViewSchema } from '@golf/types';
import { z } from 'zod';

/**
 * The phone's half of the hub's capture seam (apps/hub/src/capture): poll for
 * requests addressed to this phone and view, cut the window around the shot
 * out of the pre-roll, upload it quoting the request id.
 *
 * A clip filed against the wrong swing is worse than none, so a request too
 * old for the buffer to reach back to is refused, and so is a clip with too
 * little run-up.
 *
 * Times: the hub stamps `requestedAt` on its own clock. Each poll measures
 * the hub-minus-phone offset from the `now` it returns, and the trigger is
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

export interface ClipMeta {
  durationMs: number;
  fps: number;
  width: number;
  height: number;
  impactOffsetMs: number;
}

/** A clip the hub filed. Its file now belongs to whoever takes it from here. */
export interface UploadedClip {
  clipId: string;
  uri: string;
  /** milliseconds from the clip's first frame to the trigger */
  triggerMs: number;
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
  /** Sends the clip; resolves with the id the hub filed it under. */
  upload(request: CaptureRequest, uri: string, meta: ClipMeta): Promise<string>;
  discard(uri: string): void;
  /** Takes the clip's file after a good upload, and must discard it when done. */
  onUploaded(clip: UploadedClip): void;
  onEvent(event: CaptureEvent): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  /** how much video the buffer holds */
  keepMs: number;
  /** run-up wanted before the trigger */
  preRollMs?: number;
  /** follow-through kept after the trigger */
  postRollMs?: number;
  /** below this much run-up the clip is not a swing clip */
  minPreRollMs?: number;
}

// The trigger lands about half a second after impact, so 2 s before it
// reaches back past takeaway and 0.5 s after it holds the finish. Every
// extra second is about 10 MB of 240 fps video per camera.
const DEFAULTS = {
  preRollMs: 2_000,
  postRollMs: 500,
  minPreRollMs: 1_500,
  /** buffer length is approximate, and the segment holding the end must also finish */
  staleMarginMs: 2_000,
} as const;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export interface CaptureLoop {
  /** One pass over the pending queue; a pass already running makes this a no-op. */
  poll(): Promise<void>;
}

export function createCaptureLoop(deps: CaptureLoopDeps): CaptureLoop {
  const now = deps.now ?? Date.now;
  const warned = new Set<string>();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const preRollMs = deps.preRollMs ?? DEFAULTS.preRollMs;
  const postRollMs = deps.postRollMs ?? DEFAULTS.postRollMs;
  const minPreRollMs = deps.minPreRollMs ?? DEFAULTS.minPreRollMs;
  /** The buffer ends now, so the trigger may be at most this old. */
  const maxTriggerAgeMs = deps.keepMs - preRollMs - DEFAULTS.staleMarginMs;

  /** Requests answered or given up on, so neither is retried. */
  const handled = new Set<string>();
  let busy = false;

  const capture = async (request: CaptureRequest, offsetMs: number): Promise<void> => {
    const trigger = request.requestedAt - offsetMs;
    const age = now() - trigger;
    if (age > maxTriggerAgeMs) {
      deps.onEvent({
        kind: 'refused',
        shotId: request.shotId,
        reason: `request is ${Math.round(age / 100) / 10}s old; the buffer cannot reach back to the swing`,
      });
      return;
    }
    const wait = trigger + postRollMs - now();
    if (wait > 0) await sleep(wait);

    const clip = await deps.saveWindow(trigger - preRollMs, trigger + postRollMs);
    const runUpMs = trigger - clip.startMs;
    if (runUpMs < minPreRollMs) {
      deps.discard(clip.uri);
      deps.onEvent({
        kind: 'refused',
        shotId: request.shotId,
        reason: `only ${Math.round(runUpMs)} ms of run-up recorded`,
      });
      return;
    }
    let clipId: string;
    try {
      clipId = await deps.upload(request, clip.uri, {
        durationMs: Math.round(clip.durationMs),
        fps: deps.format.fps,
        width: clip.width,
        height: clip.height,
        // the trigger, not the strike: the hub files it as coarse sync
        impactOffsetMs: Math.round(runUpMs),
      });
    } catch (err) {
      deps.discard(clip.uri);
      throw err;
    }
    deps.onEvent({ kind: 'uploaded', shotId: request.shotId, durationMs: clip.durationMs });
    // Handed on rather than deleted: the body is tracked from this same file
    // after the upload, so the next shot is never kept waiting on tracking.
    deps.onUploaded({ clipId, uri: clip.uri, triggerMs: runUpMs, durationMs: clip.durationMs });
  };

  return {
    async poll() {
      if (busy) return;
      busy = true;
      try {
        const { requests, offsetMs } = await deps.pending();
        const phone = requests.filter((r) => r.source === 'phone' && !handled.has(r.id));
        const mine = phone.filter((r) => r.view === deps.view);
        // A request for the other view is normal for a moment (a second phone
        // uploading). Still unclaimed after a while, nobody films that view:
        // most likely this phone is set wrong. Say so once per request.
        const hubNow = now() + offsetMs;
        for (const r of phone) {
          const view = ClipViewSchema.safeParse(r.view);
          if (!view.success || view.data === deps.view || warned.has(r.id)) continue;
          if (hubNow - r.requestedAt < UNCLAIMED_MS) continue;
          warned.add(r.id);
          deps.onEvent({ kind: 'other-view', view: view.data });
        }
        for (const request of mine) {
          handled.add(request.id);
          try {
            await capture(request, offsetMs);
          } catch (err) {
            deps.onEvent({ kind: 'failed', shotId: request.shotId, reason: message(err) });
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
export function uploadUrl(hubUrl: string, requestId: string, meta: ClipMeta): string {
  const params = new URLSearchParams({
    request: requestId,
    durationMs: String(meta.durationMs),
    fps: String(meta.fps),
    width: String(meta.width),
    height: String(meta.height),
    impactOffsetMs: String(meta.impactOffsetMs),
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
    res = await fetcher(`${hubUrl.replace(/\/+$/, '')}/api/clips/pending`, { signal: abort.signal });
  } finally {
    clearTimeout(timeout);
  }
  const received = now();
  if (!res.ok) throw new Error(`hub answered ${res.status}`);
  const body = PendingResponseSchema.parse(await res.json());
  return { requests: body.requests, offsetMs: body.now - (sent + received) / 2 };
}

/**
 * Turns what was typed into a hub address: `192.168.1.20` or
 * `192.168.1.20:4271` gain `http://` and the hub's default port 4271.
 * Returns null for anything that is not an address.
 */
export function normalizeHubUrl(typed: string): string | null {
  const trimmed = typed.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return null;
    if (!url.port) url.port = '4271';
    return url.origin;
  } catch {
    return null;
  }
}
