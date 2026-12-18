/**
 * The learning model of the training design, appendix A.1 (ported from
 * training-design-sims/model.py).
 *
 * One number on one club, one reading per practice day:
 *
 *   reading(day) = start − gain × (1 − 0.5^(days of work ÷ halfway)) + noise
 *
 * Readings are ORIENTED so that lower is better: an average is read as its
 * distance from the target side in the golfer's own spreads (a gain makes it
 * fall), a spread as the log of the morning's mean miss (tighter = lower).
 *
 * There is no best fit. Halfway time, total gain and wobble sit on a grid,
 * the start level is integrated out, and every grid point carries a chance
 * given the starting guess and the data. Everything Fairway says about
 * learning speed is a sum over that grid.
 */

/** The two kinds of skill (section 2): where shots centre, or how they scatter. */
export type SkillKind = 'average' | 'spread';

/** Halfway times on the grid, in practice days. */
export const HALFWAY_DAYS: readonly number[] = [
  1, 2, 3, 5, 8, 12, 18, 27, 40, 60, 100,
];

interface Axis {
  values: readonly number[];
  weights: readonly number[];
}

interface KindPrior {
  gain: Axis;
  wobble: Axis;
  /** centre and spread of the halfway-time guess, natural-log units */
  halfwayMedian: number;
  halfwayLogSd: number;
}

/** Starting guesses (A.1). Spreads: gains in log units, 0 to 55% tighter. */
export const PRIORS: Readonly<Record<SkillKind, KindPrior>> = {
  average: {
    gain: {
      values: [-0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3],
      weights: [0.05, 0.2, 0.15, 0.17, 0.15, 0.14, 0.09, 0.05],
    },
    wobble: {
      values: [0.2, 0.4, 0.6, 0.8, 1.1],
      weights: [0.2, 0.3, 0.25, 0.15, 0.1],
    },
    halfwayMedian: 5,
    halfwayLogSd: 1.0,
  },
  spread: {
    gain: {
      values: [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8],
      weights: [0.22, 0.15, 0.17, 0.17, 0.14, 0.1, 0.05],
    },
    wobble: {
      values: [0.1, 0.15, 0.2, 0.3],
      weights: [0.25, 0.35, 0.25, 0.15],
    },
    halfwayMedian: 22,
    halfwayLogSd: 0.95,
  },
};

/**
 * Where a spread reading's misses are measured from. The golfer's readings
 * are measured from the morning's own average (section 12); the A.1/A.2
 * simulations measured them from the true centre, so their figures are
 * reproduced with 'true-centre'.
 */
export type SpreadMeasuredFrom = 'own-average' | 'true-centre';

/**
 * Ball-to-ball noise variance of one reading from n balls (A.1): 1/n for an
 * average; for a spread 0.571/(n − 1.6) from the morning's own average, or
 * the simulations' 0.571/n from the true centre.
 */
export function ballNoiseVariance(
  kind: SkillKind,
  balls: number,
  from: SpreadMeasuredFrom = 'own-average',
): number {
  if (kind === 'average') return 1 / balls;
  return from === 'own-average' ? 0.571 / (balls - 1.6) : 0.571 / balls;
}

/** One grid point: a halfway time, a total gain, a wobble, and its chance. */
export interface GridPoint {
  halfway: number;
  gain: number;
  wobble: number;
  chance: number;
}

/** The grid with its starting chances (they sum to 1). */
export function priorGrid(kind: SkillKind): GridPoint[] {
  const prior = PRIORS[kind];
  const raw = HALFWAY_DAYS.map((h) =>
    Math.exp(
      -0.5 *
        ((Math.log(h) - Math.log(prior.halfwayMedian)) / prior.halfwayLogSd) **
          2,
    ),
  );
  const total = raw.reduce((a, b) => a + b, 0);
  const points: GridPoint[] = [];
  HALFWAY_DAYS.forEach((halfway, hi) => {
    prior.gain.values.forEach((gain, gi) => {
      prior.wobble.values.forEach((wobble, wi) => {
        points.push({
          halfway,
          gain,
          wobble,
          chance:
            (raw[hi] / total) *
            prior.gain.weights[gi] *
            prior.wobble.weights[wi],
        });
      });
    });
  });
  return points;
}

/**
 * One practice day's reading. `dose` is days of work on the focus so far
 * (0 for baseline days); `balls` is how many readings made it, the real n
 * that sets its noise (section 12, `ballNoiseVariance`).
 */
export interface DayReading {
  dose: number;
  value: number;
  balls: number;
}

/** The fraction of the total gain present after `dose` days of work. */
export const learnedFraction = (dose: number, halfway: number): number =>
  1 - 0.5 ** (dose / halfway);

/**
 * The grid given the data, after each reading listed in `after` (indices
 * into `readings`, ascending). One pass with running sums, as model.py's
 * `posterior`: the start level is integrated out under a flat guess.
 */
export function posteriorGridsAfter(
  kind: SkillKind,
  readings: readonly DayReading[],
  after: readonly number[],
  from: SpreadMeasuredFrom = 'own-average',
): GridPoint[][] {
  const grid = priorGrid(kind);
  const k = grid.length;
  const sw = new Float64Array(k);
  const swr = new Float64Array(k);
  const swrr = new Float64Array(k);
  const sumLogW = new Float64Array(k);
  const out: GridPoint[][] = [];
  let next = 0;
  for (let i = 0; i < readings.length && next < after.length; i += 1) {
    const reading = readings[i];
    const ballNoise = ballNoiseVariance(kind, reading.balls, from);
    for (let j = 0; j < k; j += 1) {
      const point = grid[j];
      const w = 1 / (point.wobble ** 2 + ballNoise);
      const r =
        reading.value +
        point.gain * learnedFraction(reading.dose, point.halfway);
      sw[j] += w;
      swr[j] += w * r;
      swrr[j] += w * r * r;
      sumLogW[j] += Math.log(w);
    }
    while (next < after.length && after[next] === i) {
      out.push(normalise(grid, sw, swr, swrr, sumLogW));
      next += 1;
    }
  }
  return out;
}

function normalise(
  grid: readonly GridPoint[],
  sw: Float64Array,
  swr: Float64Array,
  swrr: Float64Array,
  sumLogW: Float64Array,
): GridPoint[] {
  const logLik = grid.map(
    (point, j) =>
      -0.5 * (swrr[j] - (swr[j] * swr[j]) / sw[j]) +
      0.5 * sumLogW[j] -
      0.5 * Math.log(sw[j]) +
      Math.log(point.chance),
  );
  const top = Math.max(...logLik);
  const unnorm = logLik.map((ll) => Math.exp(ll - top));
  const total = unnorm.reduce((a, b) => a + b, 0);
  return grid.map((point, j) => ({ ...point, chance: unnorm[j] / total }));
}

/** The grid given all the data. With no readings, the starting guess. */
export function posteriorGrid(
  kind: SkillKind,
  readings: readonly DayReading[],
  from: SpreadMeasuredFrom = 'own-average',
): GridPoint[] {
  if (readings.length === 0) return priorGrid(kind);
  return posteriorGridsAfter(kind, readings, [readings.length - 1], from)[0];
}

/** Share of the total gain expected in the next 10 practice days after d days. */
export const shareInNext = (dose: number, halfway: number, days = 10): number =>
  0.5 ** (dose / halfway) - 0.5 ** ((dose + days) / halfway);

/**
 * Expected share of the gain in the next `days` practice days, averaged over
 * the grid (A.1). At d = 0 with no data: 67% for an average, 33% for a spread.
 */
export function expectedShareInNext(
  grid: readonly GridPoint[],
  dose: number,
  days = 10,
): number {
  return grid.reduce(
    (acc, p) => acc + p.chance * shareInNext(dose, p.halfway, days),
    0,
  );
}

/** A weighted quantile of the halfway time. */
function halfwayQuantile(grid: readonly GridPoint[], q: number): number {
  const byHalfway = new Map<number, number>();
  for (const p of grid)
    byHalfway.set(p.halfway, (byHalfway.get(p.halfway) ?? 0) + p.chance);
  let acc = 0;
  for (const h of HALFWAY_DAYS) {
    acc += byHalfway.get(h) ?? 0;
    if (acc >= q - 1e-9) return h;
  }
  return HALFWAY_DAYS[HALFWAY_DAYS.length - 1];
}

/** "80% sure you get halfway in 2 to 8 days": the 10th to 90th percentile. */
export function halfwayRange80(grid: readonly GridPoint[]): [number, number] {
  return [halfwayQuantile(grid, 0.1), halfwayQuantile(grid, 0.9)];
}

/** Chance that the gain made by `dose` days of work is at least `minGain`. */
export function chanceGainAtLeast(
  grid: readonly GridPoint[],
  dose: number,
  minGain: number,
): number {
  return grid.reduce(
    (acc, p) =>
      acc +
      (p.gain * learnedFraction(dose, p.halfway) >= minGain ? p.chance : 0),
    0,
  );
}

/** log(1 / 0.9): a pattern at least 10% tighter (section 12). */
export const TEN_PERCENT_TIGHTER = Math.log(1 / 0.9);

/**
 * The tighter-pattern rule (section 12): the curve fitted to every morning
 * since the baseline gives at least 90% that the pattern is now at least 10%
 * tighter.
 */
export function patternTighter(
  readings: readonly DayReading[],
  doseNow: number,
  from: SpreadMeasuredFrom = 'own-average',
): {
  chance: number;
  passed: boolean;
} {
  const grid = posteriorGrid('spread', readings, from);
  const chance = chanceGainAtLeast(grid, doseNow, TEN_PERCENT_TIGHTER);
  return { chance, passed: chance >= 0.9 };
}
