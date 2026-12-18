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

/** Which way a left/right reading points; null when it rounds to level or is missing. */
export type Lean = 'left' | 'right' | null;

export const leanOf = (value: number | null, scale = 1, digits = 1): Lean => {
  if (value === null) return null;
  const shown = Number(Math.abs(value * scale).toFixed(digits));
  if (shown === 0) return null;
  return value < 0 ? 'left' : 'right';
};

/** The size of a left/right reading, without its sign: the arrow carries it. */
export const magnitude = (
  value: number | null,
  scale = 1,
  digits = 1,
): string => (value === null ? '—' : Math.abs(value * scale).toFixed(digits));

/**
 * Which arrows a reading leans with. Club path and face are drawn diagonal,
 * up and to the side (Tim, 2026-12-18); start line, spin and where the ball
 * finishes lean flat.
 */
export type ArrowStyle = 'flat' | 'diagonal';

export const ARROWS: Record<ArrowStyle, { left: string; right: string }> = {
  flat: { left: '←', right: '→' },
  diagonal: { left: '↖', right: '↗' },
};

/**
 * A left/right reading with its direction as an arrow on that side instead of
 * a sign (Tim, 2026-12-18): "← 1.6°" leans left, "1.8° →" leans right. Path
 * in-to-out, an open face, a push and a ball right of the line all point
 * right; out-to-in, closed and left all point left.
 */
export const lr = (
  value: number | null,
  unit = '',
  scale = 1,
  digits = 1,
  arrows: ArrowStyle = 'flat',
): string => {
  if (value === null) return '—';
  const shown = `${magnitude(value, scale, digits)}${unit}`;
  const lean = leanOf(value, scale, digits);
  if (lean === 'left') return `${ARROWS[arrows].left} ${shown}`;
  if (lean === 'right') return `${shown} ${ARROWS[arrows].right}`;
  return shown;
};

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
