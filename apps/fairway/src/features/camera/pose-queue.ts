import { SwingPose, SwingPoseSchema } from '@golf/types';

import { UploadedClip } from './capture-loop';

/**
 * Tracks the body in each uploaded clip and sends the pose to the hub, one
 * clip at a time, behind the capture loop rather than in it: tracking takes
 * seconds, and a shot hit meanwhile must still be cut out of the buffer
 * before it ages out.
 *
 * The window runs from 1.5 s before the strike to 1 s after it, the strike
 * found by its sound (capture-loop.ts): takeaway through the follow-through.
 */

export type PoseEvent =
  | { kind: 'tracked'; frames: number; analysisMs: number }
  | { kind: 'track-failed'; reason: string }
  /** a newer clip arrived while this one was still waiting */
  | { kind: 'track-skipped' };

export interface PoseQueueDeps {
  /** Runs the tracker; resolves with whatever it produced, checked here. */
  track(
    uri: string,
    fromMs: number,
    toMs: number,
    maxFps: number,
  ): Promise<unknown>;
  send(clipId: string, pose: SwingPose): Promise<void>;
  discard(uri: string): void;
  onEvent(event: PoseEvent): void;
  /** clips allowed to wait behind the one being tracked */
  maxWaiting?: number;
}

export const POSE_WINDOW = {
  beforeMs: 1_500,
  afterMs: 1_000,
  maxFps: 120,
} as const;

export interface PoseQueue {
  push(clip: UploadedClip): void;
  /** Drops what is waiting; the clip being tracked finishes and is deleted. */
  stop(): void;
}

const message = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export function createPoseQueue(deps: PoseQueueDeps): PoseQueue {
  const maxWaiting = deps.maxWaiting ?? 2;
  const waiting: UploadedClip[] = [];
  let running = false;
  let stopped = false;

  const trackOne = async (clip: UploadedClip): Promise<void> => {
    try {
      const fromMs = Math.max(0, clip.impactMs - POSE_WINDOW.beforeMs);
      const toMs = Math.min(
        clip.durationMs,
        clip.impactMs + POSE_WINDOW.afterMs,
      );
      const raw = await deps.track(clip.uri, fromMs, toMs, POSE_WINDOW.maxFps);
      const pose = SwingPoseSchema.parse(raw);
      await deps.send(clip.clipId, pose);
      deps.onEvent({
        kind: 'tracked',
        frames: pose.frames.length,
        analysisMs: pose.analysisMs,
      });
    } catch (err) {
      deps.onEvent({ kind: 'track-failed', reason: message(err) });
    } finally {
      deps.discard(clip.uri);
    }
  };

  const drain = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        await trackOne(next);
      }
    } finally {
      running = false;
    }
  };

  return {
    push(clip) {
      if (stopped) {
        deps.discard(clip.uri);
        return;
      }
      waiting.push(clip);
      // Newest first in value: the swing just hit is the one being looked at.
      while (waiting.length > maxWaiting) {
        const dropped = waiting.shift();
        if (dropped) deps.discard(dropped.uri);
        deps.onEvent({ kind: 'track-skipped' });
      }
      void drain();
    },
    stop() {
      stopped = true;
      for (const clip of waiting.splice(0)) deps.discard(clip.uri);
    },
  };
}

/** Posts a pose to the hub against the clip it was tracked from. */
export async function sendPose(
  hubUrl: string,
  clipId: string,
  pose: SwingPose,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const res = await fetcher(
    `${hubUrl.replace(/\/+$/, '')}/api/clips/${encodeURIComponent(clipId)}/pose`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pose),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`hub answered ${res.status} ${detail}`.trim());
  }
}
