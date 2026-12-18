import { AudioEnvelope, findImpact } from './impact';

const RATE = 48_000;
const FRAME = 96; // 2 ms

/** Frames a mono signal the way the phone's native side does. */
function envelope(samples: Float32Array): AudioEnvelope {
  const energy: number[] = [];
  const sharp: number[] = [];
  for (let f = 0; f + FRAME <= samples.length; f += FRAME) {
    let e = 0;
    let d = 0;
    for (let i = f; i < f + FRAME; i += 1) {
      e += samples[i] ** 2;
      const a = i > 0 ? samples[i - 1] : 0;
      const b = i > 1 ? samples[i - 2] : 0;
      d += (samples[i] - 2 * a + b) ** 2;
    }
    energy.push(e / FRAME);
    sharp.push(d / FRAME);
  }
  return { frameMs: (FRAME / RATE) * 1000, energy, sharp };
}

/** A seeded noise source, so the tests are the same every run. */
function noise(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 1_073_741_824 - 1;
  };
}

/** 3 s of quiet room noise, with things added at given ms. */
function clip(add: (t: number, ms: number) => number): Float32Array {
  const n = RATE * 3;
  const out = new Float32Array(n);
  const room = noise(7);
  for (let i = 0; i < n; i += 1) {
    const ms = (i / RATE) * 1000;
    out[i] = 0.002 * room() + add(i / RATE, ms);
  }
  return out;
}

/** The strike: a broadband crack that dies in ~10 ms. */
const crackNoise = noise(3);
const strike =
  (at: number, gain = 0.3) =>
  (_t: number, ms: number) =>
    ms >= at ? gain * crackNoise() * Math.exp(-(ms - at) / 3) : 0;

/** A hub cue: a sine fading in over 10 ms and out over the rest, as the
    hub's tones do. */
const cue =
  (at: number, hz: number, gain: number, heldMs = 140) =>
  (t: number, ms: number) => {
    if (ms < at || ms > at + heldMs) return 0;
    const shape =
      ms - at < 10 ? (ms - at) / 10 : 1 - (ms - at - 10) / (heldMs - 10);
    return gain * shape * Math.sin(2 * Math.PI * hz * t);
  };

describe('finding the strike by its sound (§12)', () => {
  it('finds the crack to within a frame', () => {
    const env = envelope(clip(strike(1_500)));
    const at = findImpact(env, 0, 3_000);
    expect(at).not.toBeNull();
    expect(Math.abs((at ?? 0) - 1_500)).toBeLessThanOrEqual(2);
  });

  it('picks the crack under a louder impact cue sounding over it', () => {
    const s = (t: number, ms: number) =>
      strike(1_500, 0.1)(t, ms) + cue(1_495, 1_318.5, 0.6)(t, ms);
    const at = findImpact(envelope(clip(s)), 0, 3_000);
    expect(Math.abs((at ?? 0) - 1_500)).toBeLessThanOrEqual(2);
  });

  it('hears no strike in the hub’s cues alone', () => {
    const s = (t: number, ms: number) =>
      cue(500, 880, 0.5, 60)(t, ms) +
      cue(1_000, 1_318.5, 0.5)(t, ms) +
      cue(2_000, 523.25, 0.5, 180)(t, ms);
    expect(findImpact(envelope(clip(s)), 0, 3_000)).toBeNull();
  });

  it('a long noise is not a click', () => {
    const hiss = noise(11);
    const s = (_t: number, ms: number) =>
      ms > 1_000 && ms < 1_400 ? 0.3 * hiss() : 0;
    expect(findImpact(envelope(clip(s)), 0, 3_000)).toBeNull();
  });

  it('only listens in the window it is given', () => {
    const env = envelope(clip(strike(500)));
    expect(findImpact(env, 1_000, 3_000)).toBeNull();
    expect(findImpact(env, 0, 1_000)).not.toBeNull();
  });

  it('a club soled at address a second before is not the strike', () => {
    const s = (t: number, ms: number) =>
      strike(500, 0.08)(t, ms) + strike(1_500, 0.3)(t, ms);
    const at = findImpact(envelope(clip(s)), 0, 3_000);
    expect(Math.abs((at ?? 0) - 1_500)).toBeLessThanOrEqual(2);
  });

  it('the strike, not the louder ball-on-screen crack after it, nor a faint tick before', () => {
    const s = (t: number, ms: number) =>
      strike(900, 0.02)(t, ms) +
      strike(1_500, 0.1)(t, ms) +
      strike(1_580, 0.3)(t, ms);
    const at = findImpact(envelope(clip(s)), 0, 3_000);
    expect(Math.abs((at ?? 0) - 1_500)).toBeLessThanOrEqual(2);
  });
});
