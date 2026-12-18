import { normal, Rng } from '../random';

/**
 * Simulated golfers for the tests: a port of `readings` in the design's
 * training-design-sims/model.py, so the ported rules can be checked against
 * the pass rates in appendix A.
 *
 * Layout: 6 uncued morning balls a day, 5 in the check visit and ball 1 of
 * the first work visit. Day wobble = a whole-day part + a per-visit part.
 */

/** Wobble split as the sims split it: whole-day and per-visit parts equal. */
export const splitWobble = (total: number): { day: number; visit: number } => ({
  day: total / Math.SQRT2,
  visit: total / Math.SQRT2,
});

/**
 * One morning reading of an AVERAGE in spreads, as GAIN (higher = toward the
 * target): level + day and visit wobble + the mean of the balls.
 */
export function averageMorning(
  rng: Rng,
  level: number,
  dayWobble: number,
  visitWobble: number,
  checkBalls = 5,
  firstBalls = 1,
): number {
  const d = dayWobble * normal(rng);
  const v1 = visitWobble * normal(rng);
  const v2 = visitWobble * normal(rng);
  const n = checkBalls + firstBalls;
  let balls = 0;
  for (let i = 0; i < n; i += 1) balls += normal(rng);
  return level + d + (checkBalls * v1 + firstBalls * v2) / n + balls / n;
}

/**
 * One morning reading of a SPREAD: log of the mean absolute miss (scaled to
 * estimate log σ). `level` is negative when the pattern is tighter.
 */
export function spreadMorning(
  rng: Rng,
  level: number,
  dayWobble: number,
  visitWobble: number,
  checkBalls = 5,
  firstBalls = 1,
): number {
  const d = dayWobble * normal(rng);
  const v1 = visitWobble * normal(rng);
  const v2 = visitWobble * normal(rng);
  let total = 0;
  for (let i = 0; i < checkBalls; i += 1)
    total += Math.exp(d + v1) * Math.abs(normal(rng));
  for (let i = 0; i < firstBalls; i += 1)
    total += Math.exp(d + v2) * Math.abs(normal(rng));
  return (
    Math.log((total / (checkBalls + firstBalls)) * Math.sqrt(Math.PI / 2)) +
    level
  );
}

/** The learning curve's level after `dose` days: total × (1 − 0.5^(dose/h)). */
export const curve = (total: number, dose: number, halfway: number): number =>
  total * (1 - 0.5 ** (dose / halfway));

/** Share of N runs (as a percentage) for which `trial` returns true. */
export function percent(runs: number, trial: (i: number) => boolean): number {
  let hits = 0;
  for (let i = 0; i < runs; i += 1) if (trial(i)) hits += 1;
  return (100 * hits) / runs;
}

/** True when a simulated percentage matches the design's within noise:
    three standard errors of N runs, and never tighter than `floor` points. */
export function withinNoise(
  got: number,
  expected: number,
  runs: number,
  floor = 3,
): boolean {
  const p = Math.min(Math.max(expected / 100, 0.01), 0.99);
  const se = 100 * Math.sqrt((p * (1 - p)) / runs);
  return Math.abs(got - expected) <= Math.max(floor, 3 * se);
}
