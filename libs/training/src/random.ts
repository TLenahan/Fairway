/**
 * A source of uniform numbers in [0, 1). Every rule that needs chance — the
 * experiment's coin flip, the cue pick's visit order — takes one, so the hub
 * can pass a real random source and the simulations a seeded one.
 */
export type Rng = () => number;

/** Seeded generator (mulberry32): same seed, same sequence. */
export function seededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draw (Box–Muller). */
export function normal(rng: Rng): number {
  let u = rng();
  while (u <= Number.EPSILON) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** A fair coin: true or false with equal chance. */
export const coinFlip = (rng: Rng): boolean => rng() < 0.5;
