import type { DrillOutcome, DrillRung } from '@golf/types';

import type { HumWire } from '../shared/protocol';

/**
 * The hum (training design §12, Tim 18 December): a short phrase per swing
 * length, sung or said in your head over the ball like Nelly Korda's
 * "co-ca-co-la". One syllable on each backswing beat and the last on
 * impact, paced to your own measured swing. The words are yours to change.
 */
export type HumPhrases = Record<DrillRung, string>;

export const DEFAULT_PHRASES: HumPhrases = {
  full: 'co-ca-co-la',
  mid: 'pep-si-max',
  low: 'tic-tac',
};

const STORE_KEY = 'fairway.humPhrases';

/** A phrase's syllables: split on hyphens and spaces. */
export const syllables = (phrase: string): string[] =>
  phrase
    .split(/[-\s]+/)
    .map((s) => s.trim())
    .filter((s) => s !== '');

/** A rung's phrase needs a syllable per backswing beat, and one for impact. */
export const syllablesFor = (rung: DrillRung): number =>
  ({ low: 1, mid: 2, full: 3 })[rung] + 1;

export const phraseFits = (phrase: string, rung: DrillRung): boolean =>
  syllables(phrase).length === syllablesFor(rung);

/**
 * When each syllable lands, in ms from the takeaway: the backswing beats
 * evenly over your backswing, the last at impact.
 */
export function humTimes(hum: HumWire): number[] {
  const back = Array.from(
    { length: hum.beats },
    (_, i) => (i * hum.backswingMs) / hum.beats,
  );
  return [...back, hum.backswingMs + hum.downswingMs];
}

export function loadPhrases(): HumPhrases {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '');
    if (typeof saved !== 'object' || saved === null) return DEFAULT_PHRASES;
    const out = { ...DEFAULT_PHRASES };
    for (const rung of ['full', 'mid', 'low'] as const) {
      const value: unknown = Reflect.get(saved, rung);
      if (typeof value === 'string' && phraseFits(value, rung))
        out[rung] = value;
    }
    return out;
  } catch {
    return DEFAULT_PHRASES;
  }
}

export function savePhrases(phrases: HumPhrases): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(phrases));
}

/* ── sound ─────────────────────────────────────────────────────────────── */

let audio: AudioContext | null = null;
const context = (): AudioContext => {
  audio ??= new AudioContext();
  if (audio.state === 'suspended') void audio.resume();
  return audio;
};

/** One soft tone: a sine with a quick fade in and out. */
function tone(at: number, hz: number, seconds: number, gain = 0.25): void {
  const ctx = context();
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.frequency.value = hz;
  amp.gain.setValueAtTime(0, at);
  amp.gain.linearRampToValueAtTime(gain, at + 0.01);
  amp.gain.linearRampToValueAtTime(0, at + seconds);
  osc.connect(amp).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + seconds + 0.02);
}

const TICK_HZ = 880; // A5, as the phone's ladder
const ACCENT_HZ = 1318.5; // E6

/**
 * Plays the hum: a tick on each backswing beat, an accent on impact, and
 * `onSyllable` with each syllable's index as it lands. Returns a stop.
 */
export function playHum(
  hum: HumWire,
  onSyllable: (index: number | null) => void,
): () => void {
  const ctx = context();
  const start = ctx.currentTime + 0.05;
  const times = humTimes(hum);
  const timers = times.map((ms, i) => {
    const last = i === times.length - 1;
    tone(start + ms / 1000, last ? ACCENT_HZ : TICK_HZ, last ? 0.14 : 0.06);
    return window.setTimeout(() => onSyllable(i), 50 + ms);
  });
  const done = window.setTimeout(
    () => onSyllable(null),
    50 + (times.at(-1) ?? 0) + 400,
  );
  return () => {
    for (const t of [...timers, done]) window.clearTimeout(t);
    onSyllable(null);
  };
}

/** How a swing matched: a rising chord, a two-note slide, or a blip. */
export function playOutcome(outcome: DrillOutcome): void {
  const at = context().currentTime + 0.02;
  if (outcome === 'match') {
    [523.25, 659.25, 783.99].forEach((hz, i) => tone(at + i * 0.09, hz, 0.18));
  } else if (outcome === 'over') {
    tone(at, 587.33, 0.12);
    tone(at + 0.12, 392, 0.18);
  } else if (outcome === 'under') {
    tone(at, 392, 0.12);
    tone(at + 0.12, 587.33, 0.18);
  } else {
    tone(at, 523.25, 0.08, 0.15);
  }
}
