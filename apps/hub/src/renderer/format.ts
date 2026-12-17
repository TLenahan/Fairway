import type { StrikeGuess } from '@golf/analytics';

/**
 * Display formatting. Everything on the wire is SI; conversion to the
 * garage's units (mph, yards) happens here and nowhere else.
 */

export const MS_TO_MPH = 2.23694;
export const M_TO_YD = 1.09361;

export const fmt = (value: number | null, scale = 1, digits = 1): string =>
  value === null ? '—' : (value * scale).toFixed(digits);

/** Signed degrees for club delivery — the sign IS the reading (out-to-in vs
    in-to-out, closed vs open), so it is always shown. */
export const deg = (value: number | null): string =>
  value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`;

/** Strike as heel/toe, low/high in mm; both channels or nothing. */
export const strike = (h: number | null, v: number | null): string =>
  h === null || v === null ? '—' : `${deg(h)} / ${deg(v)}`;

export const pct = (value: number | null): string =>
  value === null ? '—' : `${Math.round(value * 100)}%`;

export const rpm = (value: number | null): string =>
  value === null ? '—' : Math.round(value).toString();

export const smash = (value: number | null): string =>
  value === null ? '—' : value.toFixed(2);

/** The ball-flight strike guess: only a clear disagreement says anything. */
export const STRIKE_GUESS_LABEL: Record<StrikeGuess, string> = {
  centred: '',
  heel: 'heel?',
  toe: 'toe?',
};

/** Which side of the target line a signed lateral value sits (+ = right). */
export const side = (value: number | null): string =>
  value === null || Math.abs(value) < 0.05 ? '' : value > 0 ? 'right' : 'left';

export const clock = (ms: number): string =>
  new Date(ms).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });

/** Elapsed wall time as m:ss or h:mm:ss. */
export function elapsed(fromMs: number, toMs: number): string {
  const total = Math.max(0, Math.floor((toMs - fromMs) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s.toString().padStart(2, '0');
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
