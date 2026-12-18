/**
 * Finds the strike in a clip's sound (training design §12): the sharp click
 * of club on ball, not just the loudest moment. The hub's cue sounds are soft
 * sine tones under 1.4 kHz with a 10 ms fade-in, and one of them lands on
 * impact by design, so a candidate must be
 *   - sudden: far above the sound just before it,
 *   - bright: broadband, not a tone. The highs are measured by the second
 *     difference of the samples, which keeps ~6× a white noise's energy and
 *     under 0.1% of a 1.3 kHz tone's, so a crack shows through a cue
 *     sounding over it,
 *   - short: gone again within a few tens of milliseconds.
 * Of those, the strike is the first strong one just before the strongest:
 * the ball hitting the screen or net comes after it and can be louder.
 */

/** A clip's sound, in short frames. */
export interface AudioEnvelope {
  /** length of one frame, ms */
  frameMs: number;
  /** mean square of the samples, per frame */
  energy: number[];
  /** mean square of the samples' second differences, per frame: the highs */
  sharp: number[];
}

export interface ImpactSettings {
  /** how far above the sound before it the click must jump */
  minRise: number;
  /** highs over energy at the click; a 2.4 kHz sine has ~0.01, white noise 6 */
  minBrightness: number;
  /** how much sound before a frame counts as "before it", ms */
  backgroundMs: number;
  /** when the click must have died away by, ms after its peak */
  decayMs: number;
  /** how far it must have fallen by then */
  minDecay: number;
  /** an earlier click counts as the strike if its rise is this share of the strongest's */
  firstShare: number;
  /** ...and it comes at most this long before it, ms: the ball reaches the
      screen 60–100 ms after the strike, while a club soled at address is
      seconds earlier */
  firstWithinMs: number;
}

export const IMPACT_DEFAULTS: ImpactSettings = {
  minRise: 20,
  minBrightness: 0.01,
  backgroundMs: 200,
  decayMs: 40,
  minDecay: 4,
  firstShare: 0.05,
  firstWithinMs: 150,
};

/** The floor under a silent background, so the rise stays finite. */
const SILENCE = 1e-9;

function median(values: number[]): number {
  if (values.length === 0) return SILENCE;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * The strike's time in the clip, in ms from its start, if one starts in
 * [fromMs, toMs). Null when nothing there is a strike: a clip of another
 * swing is worse than none.
 */
export function findImpact(
  env: AudioEnvelope,
  fromMs: number,
  toMs: number,
  settings: ImpactSettings = IMPACT_DEFAULTS,
): number | null {
  const { frameMs, energy, sharp } = env;
  const frames = (ms: number): number => Math.max(1, Math.round(ms / frameMs));
  const background = frames(settings.backgroundMs);
  const decay = frames(settings.decayMs);
  const first = Math.max(1, Math.floor(fromMs / frameMs));
  const last = Math.min(sharp.length - 1, Math.ceil(toMs / frameMs) - 1);

  const found: { onset: number; rise: number }[] = [];
  for (let i = first; i <= last; i += 1) {
    const before = Math.max(
      SILENCE,
      median(sharp.slice(Math.max(0, i - background), i)),
    );
    const rise = sharp[i] / before;
    if (rise < settings.minRise) continue;
    // its peak, a frame or two in
    let peak = i;
    for (let j = i + 1; j <= Math.min(i + 2, sharp.length - 1); j += 1) {
      if (sharp[j] > sharp[peak]) peak = j;
    }
    const brightness = sharp[peak] / Math.max(SILENCE, energy[peak]);
    if (brightness < settings.minBrightness) continue;
    const after = sharp.slice(peak + decay, peak + decay + 3);
    if (after.length === 0) continue;
    const tail = Math.max(SILENCE, Math.max(...after));
    if (sharp[peak] / tail < settings.minDecay) continue;
    found.push({ onset: i, rise });
    // the frames after an onset are the same click: skip past its peak
    i = peak;
  }
  if (found.length === 0) return null;
  const strongest = found.reduce((a, b) => (b.rise > a.rise ? b : a));
  const reach = frames(settings.firstWithinMs);
  const strike = found.find(
    (f) =>
      f.onset >= strongest.onset - reach &&
      f.rise >= strongest.rise * settings.firstShare,
  );
  return strike ? strike.onset * frameMs : null;
}
