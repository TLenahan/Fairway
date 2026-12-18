import { useEffect, useRef, useState } from 'react';

import {
  HubInsightsPayload,
  HubSnapshot,
  RecapsPayload,
} from '../shared/protocol';
import { isLive } from './use-hub';

const RECAP_POLL_MS = 5000;

/**
 * Findings are cross-session by construction, so the engine only has something
 * new to say once a session closes — fetch on mount, on that falling edge and
 * when the day is ended (which is what releases them), rather than polling. Returns null until the first fetch resolves, which is
 * what keeps the panel hidden instead of flashing an empty state.
 */
export function useInsights(
  snapshot: HubSnapshot | null,
): HubInsightsPayload | null {
  const [insights, setInsights] = useState<HubInsightsPayload | null>(null);
  const fetched = useRef(false);
  const live = isLive(snapshot);
  // ending the day releases them: fetch again when it happens
  const dayEndedAt = snapshot?.dayEndedAt ?? null;

  useEffect(() => {
    if (live && fetched.current) return;
    fetched.current = true;
    let disposed = false;
    fetch('/api/insights')
      .then((response) => (response.ok ? response.json() : null))
      .then((wire: HubInsightsPayload | null) => {
        if (!disposed && wire) setInsights(wire);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [live, dayEndedAt]);

  return insights;
}

/**
 * Shared by the falling-edge fetch and the poll. A failed request resolves to
 * null rather than throwing, so one bad poll leaves the panel showing the
 * recap it already had instead of blanking it.
 */
async function fetchRecaps(): Promise<RecapsPayload | null> {
  try {
    const response = await fetch('/api/recaps');
    if (!response.ok) return null;
    const wire: RecapsPayload = await response.json();
    return wire;
  } catch {
    return null;
  }
}

/**
 * The coach writes a recap once the practice day is ended, so this fetches on
 * the same edges `useInsights` uses. The difference is what happens next: a
 * coach run is a managed-agent session that takes minutes, so while the server
 * reports `running` this polls until it isn't — the recap arrives in the panel
 * on its own rather than on a manual refresh. The interval lives only for the
 * duration of that `running` window.
 */
export function useRecaps(snapshot: HubSnapshot | null): RecapsPayload | null {
  const [recaps, setRecaps] = useState<RecapsPayload | null>(null);
  const fetched = useRef(false);
  const live = isLive(snapshot);
  const running = recaps?.status === 'running';
  const dayEndedAt = snapshot?.dayEndedAt ?? null;

  useEffect(() => {
    if (live && fetched.current) return;
    fetched.current = true;
    let disposed = false;
    void fetchRecaps().then((wire) => {
      if (!disposed && wire) setRecaps(wire);
    });
    return () => {
      disposed = true;
    };
  }, [live, dayEndedAt]);

  // Leaving `running` re-runs this effect, which is what stops the poll —
  // there is no other exit, so the interval can never outlive the run (or the
  // component).
  useEffect(() => {
    if (!running) return;
    let disposed = false;
    const timer = window.setInterval(() => {
      void fetchRecaps().then((wire) => {
        if (!disposed && wire) setRecaps(wire);
      });
    }, RECAP_POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [running]);

  return recaps;
}
