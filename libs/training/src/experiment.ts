import type { ExperimentOption } from '@golf/types';

import { mean } from '@golf/insights';

import { coinFlip, Rng } from './random';

/**
 * Experiments on you (training design §5, A.5): each day two fresh wedge
 * targets, a coin flip for which gets option A and which is hit first, two
 * cold test balls at each the next practice day, and after 20 pairs one
 * verdict. Running results are never shown.
 */

const YARD_M = 0.9144;

export interface ExperimentSettings {
  /** pairs per question; one look, at the end */
  pairs: number;
  /** cold test balls per target, the next practice day */
  testBalls: number;
  /** practice balls per target */
  practiceBalls: number;
  /** a target counts as practised with at least this many practice balls */
  practisedMin: number;
  /** the day's two targets are at least this far apart */
  apartM: number;
  /** a target is no nearer than this to anything used on that wedge lately */
  freshM: number;
  /** "lately": this many practice days back */
  freshDays: number;
  /** the shortest carry: the wedge ladder's floor, 20 yd */
  floorM: number;
  /** a wedge's full carry needs this many full swings to be known */
  fullSwingsMin: number;
  /** the wedges the game draws from, by name */
  wedges: readonly string[];
}

export const EXPERIMENT_DEFAULTS: ExperimentSettings = {
  pairs: 20,
  testBalls: 2,
  practiceBalls: 4,
  practisedMin: 3,
  apartM: 15 * YARD_M,
  freshM: 5 * YARD_M,
  freshDays: 5,
  floorM: 20 * YARD_M,
  fullSwingsMin: 3,
  wedges: ['52° Wedge', '56° Wedge', '60° Wedge'],
};

export interface ExperimentQuestion {
  number: number;
  ask: string;
  a: string;
  b: string;
  /** the hub can run it; the rest wait for their parts (camera, ladder) */
  built: boolean;
}

/** The questions, in order (§5). */
export const QUESTIONS: readonly ExperimentQuestion[] = [
  {
    number: 1,
    ask: 'When should you see numbers?',
    a: 'After every ball',
    b: 'After the last ball',
    built: true,
  },
  {
    number: 2,
    ask: 'One go or split?',
    a: 'All four balls in one visit',
    b: 'Two balls in each of two visits',
    built: false,
  },
  {
    number: 3,
    ask: 'Same distance or around it?',
    a: 'Four balls at the target',
    b: 'Four balls a few yards short and long of it',
    built: false,
  },
  {
    number: 4,
    ask: 'What should you see?',
    a: 'The carry number',
    b: 'A drawn ball flight with the landing spot',
    built: false,
  },
  {
    number: 5,
    ask: 'Does watching yourself first help?',
    a: 'Watch your own best swing with that wedge, then hit',
    b: 'Just hit',
    built: false,
  },
  {
    number: 6,
    ask: 'Which kind of cue?',
    a: 'A hummed rhythm for the distance',
    b: 'A picture of the landing spot',
    built: false,
  },
];

/** When a practice ball's numbers show under a question's option. Question
    1 is that very choice; test balls always wait for the visit. */
export function practiceShowAfter(
  question: number | null,
  option: ExperimentOption | null,
): 'ball' | 'visit' {
  if (question === 1 && option === 'A') return 'ball';
  return 'visit';
}

/* ── Drawing the day's targets ───────────────────────────────────────── */

export interface DrawWedge {
  clubId: string;
  /** your own full carry with it */
  fullCarryM: number;
}

export interface UsedCarry {
  clubId: string;
  carryM: number;
}

export interface DrawnTarget {
  clubId: string;
  carryM: number;
  option: ExperimentOption;
  /** 1: the first wedge-game visit practises it; 2: the second */
  slot: 1 | 2;
}

/** Whole yards from the floor to the wedge's full carry, in metres, that
    keep clear of what was used on that wedge lately. */
function freshCarries(
  wedge: DrawWedge,
  used: readonly UsedCarry[],
  settings: ExperimentSettings,
): number[] {
  const near = used
    .filter((u) => u.clubId === wedge.clubId)
    .map((u) => u.carryM);
  const out: number[] = [];
  const first = Math.ceil(settings.floorM / YARD_M);
  const last = Math.floor(wedge.fullCarryM / YARD_M);
  for (let yd = first; yd <= last; yd += 1) {
    const m = yd * YARD_M;
    if (near.every((u) => Math.abs(u - m) >= settings.freshM)) out.push(m);
  }
  return out;
}

/**
 * The day's two targets: different wedges, at least 15 yd apart, each at
 * least 5 yd from anything used on that wedge in the last 5 practice days.
 * Every allowed pair is equally likely; then the coin gives one option A and
 * picks which is hit first. Null when no pair fits.
 */
export function drawTargets(
  rng: Rng,
  wedges: readonly DrawWedge[],
  used: readonly UsedCarry[],
  settings: ExperimentSettings = EXPERIMENT_DEFAULTS,
): [DrawnTarget, DrawnTarget] | null {
  const fresh = wedges.map((w) => freshCarries(w, used, settings));
  const pairs: [number, number, number, number][] = [];
  for (let i = 0; i < wedges.length; i += 1) {
    for (let j = i + 1; j < wedges.length; j += 1) {
      for (const a of fresh[i]) {
        for (const b of fresh[j]) {
          if (Math.abs(a - b) >= settings.apartM - 1e-9)
            pairs.push([i, a, j, b]);
        }
      }
    }
  }
  if (pairs.length === 0) return null;
  const [i, a, j, b] = pairs[Math.floor(rng() * pairs.length)];
  const aGetsA = coinFlip(rng);
  const aFirst = coinFlip(rng);
  const one: DrawnTarget = {
    clubId: wedges[i].clubId,
    carryM: a,
    option: aGetsA ? 'A' : 'B',
    slot: aFirst ? 1 : 2,
  };
  const two: DrawnTarget = {
    clubId: wedges[j].clubId,
    carryM: b,
    option: aGetsA ? 'B' : 'A',
    slot: aFirst ? 2 : 1,
  };
  return one.slot === 1 ? [one, two] : [two, one];
}

/* ── Scoring ──────────────────────────────────────────────────────────── */

/**
 * A target's next-day score: the log of its test balls' mean carry error as
 * a share of the target (A.5). Lower is better. The error is floored at half
 * a percent of the target, so a ball dead on can't score minus infinity.
 */
export function targetScore(
  testCarriesM: readonly number[],
  targetM: number,
): number {
  const error = mean(testCarriesM.map((c) => Math.abs(c - targetM)));
  return Math.log(Math.max(error, 0.005 * targetM) / targetM);
}

/** One day's pair, scored: option A's score less option B's. Positive: B
    left the smaller error. */
export interface ScoredPair {
  day: string;
  diff: number;
}

/* ── The verdict ──────────────────────────────────────────────────────── */

const normalCdf = (x: number): number => {
  // standard normal CDF (Abramowitz–Stegun 7.1.26 via erf)
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
};

/**
 * Two-sided sign-flip randomisation test on the pair differences: how often
 * flipping each pair's sign at random gives a mean at least as far from zero.
 * Exact for up to 20 pairs; with `draws`, a seeded random sample of flips.
 */
export function signFlipP(
  diffs: readonly number[],
  draws?: { rng: Rng; count: number },
): number {
  const n = diffs.length;
  if (n === 0) return 1;
  const observed = Math.abs(diffs.reduce((a, b) => a + b, 0)) - 1e-12 * n;
  if (!draws && n <= 20) {
    // walk every sign pattern in Gray-code order: one sign changes a step
    const total = 2 ** n;
    let sum = diffs.reduce((a, b) => a + b, 0);
    const signs = Array<number>(n).fill(1);
    let hits = Math.abs(sum) >= observed ? 1 : 0;
    for (let k = 1; k < total; k += 1) {
      let bit = 0;
      while (((k >> bit) & 1) === 0) bit += 1;
      sum -= 2 * signs[bit] * diffs[bit];
      signs[bit] = -signs[bit];
      if (Math.abs(sum) >= observed) hits += 1;
    }
    return hits / total;
  }
  const count = draws?.count ?? 20000;
  const rng = draws?.rng ?? Math.random;
  let hits = 0;
  for (let d = 0; d < count; d += 1) {
    let sum = 0;
    for (const x of diffs) sum += coinFlip(rng) ? x : -x;
    if (Math.abs(sum) >= observed) hits += 1;
  }
  return hits / count;
}

export interface Verdict {
  /** better: the test says unlikely to be chance (1 in 20); leaning: at
      least 75% likely the better one; none: no clear difference */
  kind: 'better' | 'leaning' | 'none';
  /** the option it favours; null for no clear difference */
  option: ExperimentOption | null;
  /** chance option B is the better one */
  chanceB: number;
  p: number;
  pairs: number;
  /** B's error against A's, as a share: -0.2 = B 20% smaller */
  differenceB: number;
}

/**
 * The verdict after the question's pairs (A.5, sims h4_verdict.py). "Better"
 * is the pre-set sign-flip test, two-sided 5%, in the direction of the mean.
 * Otherwise "leaning" when the chance one option is better is at least 75%,
 * from a sceptical start (the true difference centred on zero, sd 0.15 log
 * units) and a spread pulled toward its expected size (8 pairs' weight).
 */
export function experimentVerdict(
  diffs: readonly number[],
  testBalls = EXPERIMENT_DEFAULTS.testBalls,
  draws?: { rng: Rng; count: number },
): Verdict {
  const n = diffs.length;
  const m = mean(diffs);
  const raw =
    n > 1 ? diffs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (n - 1) : 0;
  // expected pair variance: ball noise of a k-ball mean, target difficulty
  // 0.15 and visit 0.12, for each of the pair's two targets
  const expected = 2 * (0.75 / testBalls + 0.15 ** 2 + 0.12 ** 2);
  const s2 = (raw * (n - 1) + 8 * expected) / (n + 7);
  const startSd = 0.15;
  const postVar = 1 / (1 / startSd ** 2 + n / s2);
  const postMean = (postVar * n * m) / s2;
  const chanceB = normalCdf(postMean / Math.sqrt(postVar));
  const p = signFlipP(diffs, draws);
  const differenceB = Math.exp(-m) - 1;
  const base = { chanceB, p, pairs: n, differenceB };
  if (p < 0.05) return { ...base, kind: 'better', option: m > 0 ? 'B' : 'A' };
  if (chanceB >= 0.75) return { ...base, kind: 'leaning', option: 'B' };
  if (chanceB <= 0.25) return { ...base, kind: 'leaning', option: 'A' };
  return { ...base, kind: 'none', option: null };
}
