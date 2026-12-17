import { useEffect, useState } from 'react';

/** Flight time on screen: long enough to watch, short enough not to wait on. */
export const FLIGHT_MS = 1700;
export const ROLL_MS = 450;

const reducedMotion = (): boolean =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * 0 → 1 over `durationMs`, restarting whenever `key` changes — one run per
 * shot. Jumps straight to 1 for anyone who has asked the system for less
 * motion.
 */
export function useProgress(key: string, durationMs: number): number {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (reducedMotion()) {
      setProgress(1);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number): void => {
      const t = Math.min(1, (now - start) / durationMs);
      setProgress(t);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    setProgress(0);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key, durationMs]);
  return progress;
}

/** Fast out, gentle in: how a struck ball covers the ground. */
export const easeFlight = (t: number): number => 1 - (1 - t) ** 2.2;

/**
 * A number that runs up to its value as the ball flies, so the readout lands
 * with the ball. Null stays null — a missing reading never animates in.
 */
export function useCountUp(
  value: number | null,
  key: string,
  durationMs = FLIGHT_MS,
): number | null {
  const t = useProgress(key, durationMs);
  return value === null ? null : value * easeFlight(t);
}
