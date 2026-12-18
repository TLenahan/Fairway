import { useEffect, useRef, useState } from 'react';

import {
  Clip,
  ClipSchema,
  ImpactFrames,
  ImpactFramesSchema,
  ShowAfterSchema,
} from '@golf/types';
import { z } from 'zod';

import { HubSnapshot } from '../shared/protocol';
import { isLive } from './use-hub';

const CAPTURE_POLL_MS = 4000;

/**
 * A per-session capture list (clips, impact frames), polled.
 *
 * Polled rather than pushed, and the reason is the shape of capture itself: a
 * capture lands seconds AFTER its shot — the camera has to finish encoding, the
 * hub has to pull it over USB or off the Mini — and none of that touches the
 * store, so no snapshot goes out when one arrives. The poll runs only while a
 * session is live; once it has ended, what is there is all there will be.
 */
function useSessionCaptures<T extends { shotId: string }>(
  snapshot: HubSnapshot | null,
  url: (sessionId: string) => string,
  pick: (body: unknown) => T[] | null,
): Map<string, T[]> {
  const [items, setItems] = useState<T[]>([]);
  const sessionId = snapshot?.session?.id ?? null;
  const live = isLive(snapshot);
  // The callers pass inline functions; the effect keys on what they produce.
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const target = sessionId ? url(sessionId) : null;

  useEffect(() => {
    if (!target) {
      setItems([]);
      return;
    }
    let disposed = false;
    const load = (): Promise<void> =>
      fetch(target)
        .then((response) => (response.ok ? response.json() : null))
        .then((body: unknown) => {
          const next = body === null ? null : pickRef.current(body);
          if (!disposed && next) setItems(next);
        })
        .catch(() => undefined);
    void load();
    if (!live) {
      return () => {
        disposed = true;
      };
    }
    const timer = window.setInterval(() => void load(), CAPTURE_POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [target, live]);

  const byShot = new Map<string, T[]>();
  for (const item of items) {
    byShot.set(item.shotId, [...(byShot.get(item.shotId) ?? []), item]);
  }
  return byShot;
}

/** A shot's video, without its row: enough for the Wall's panels. */
export interface CapturedShot {
  clips: Clip[];
  sets: ImpactFrames[];
}

const LastShotSchema = z.object({
  shot: z
    .object({
      shotId: z.string(),
      capturedAt: z.number(),
      showAfter: ShowAfterSchema,
      clips: z.array(ClipSchema),
      sets: z.array(ImpactFramesSchema),
    })
    .nullable(),
});
export type LastShot = NonNullable<z.infer<typeof LastShotSchema>['shot']>;

/**
 * The newest shot with video from any session, polled while `wanted`: the
 * Wall shows it until a new session's first ball (Tim, 2026-12-18), so a hub
 * restart doesn't leave the screen blank. Polled because the last ball's
 * video can land seconds after the session that hit it has ended.
 */
export function useLastShot(wanted: boolean): LastShot | null {
  const [shot, setShot] = useState<LastShot | null>(null);

  useEffect(() => {
    if (!wanted) {
      setShot(null);
      return;
    }
    let disposed = false;
    const load = (): Promise<void> =>
      fetch('/api/clips/last-shot')
        .then((response) => (response.ok ? response.json() : null))
        .then((body: unknown) => {
          const parsed = LastShotSchema.safeParse(body);
          if (!disposed && parsed.success) setShot(parsed.data.shot);
        })
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(() => void load(), CAPTURE_POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [wanted]);

  return shot;
}

export const useClips = (snapshot: HubSnapshot | null): Map<string, Clip[]> =>
  useSessionCaptures(
    snapshot,
    (sessionId) => `/api/clips?sessionId=${sessionId}`,
    (body) => (body as { clips?: Clip[] }).clips ?? null,
  );

export const useImpactFrames = (
  snapshot: HubSnapshot | null,
): Map<string, ImpactFrames[]> =>
  useSessionCaptures(
    snapshot,
    (sessionId) => `/api/impact-frames?sessionId=${sessionId}`,
    (body) => (body as { sets?: ImpactFrames[] }).sets ?? null,
  );
