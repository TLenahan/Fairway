import { mean } from '@golf/insights';

/**
 * How many balls it takes you to warm up (Tim, 17 December), measured on the
 * check visits of the first 10 practice days: 10 balls each, hit cold.
 *
 * Within each visit, balls 6 to 10 are taken as warmed up. For each earlier
 * ball number the gap compares that ball with its own visit's balls 6 to 10,
 * in your spreads for that club (the ball-to-ball spread of balls 6 to 10 on
 * that club's visits), so the 7-iron and driver checks pool; a positive gap
 * is worse. See `kind` for levels and scatter. Comparing within a visit takes out
 * day-to-day wobble. The range is 90% either side.
 *
 * Single balls are too noisy on 20 visits, so the gaps are fitted together
 * on the one thing known about warming up: a ball is never worse than the
 * ball before it (least squares, weighted by visits). "Warmed up by ball N"
 * is the first ball whose fitted gap is under 0.25: a quarter of a spread
 * for a level, a quarter wider than normal for scatter. It is a report only: every check ball
 * still counts (section 10, rows 2 and 3). Not simulated in the design; the
 * 0.25 line is a setting.
 */
export interface WarmUpOptions {
  /**
   * A level (club speed, ball speed, smash): the gap is how far the ball
   * sits from its visit's warmed-up average, in spreads, the worse way.
   * Scatter (start line): the gap is how much wider the ball's miss is than
   * your warmed-up scatter, as a fraction (0.25: a quarter wider). Measuring
   * a miss from an average it helped set makes it look small, so scatter is
   * scaled to what a warmed-up ball would give: no warm-up reads 0.
   */
  kind: { level: 'higher' | 'lower' } | 'scatter';
  /** first ball number taken as warmed up */
  settledFrom?: number;
  /** a gap under this counts as warmed up */
  closeEnough?: number;
}

export interface WarmUpBall {
  ball: number;
  /** how much worse than warmed up (see `kind`; negative: better) */
  gap: number;
  low: number;
  high: number;
  /** visits with a reading for this ball and enough warmed-up balls */
  visits: number;
  /** the gap the warm-up fit gives this ball (never more than the ball before) */
  fitted: number;
}

export interface WarmUpResult {
  balls: WarmUpBall[];
  /**
   * First ball from which you are warmed up; null when the fitted gap is
   * still 0.25 or more at the last ball before `settledFrom`, or
   * there are too few visits to say.
   */
  warmedBy: number | null;
  /** fewer than this many visits: no answer yet */
  enough: boolean;
}

export const WARM_UP_MIN_VISITS = 10;
const Z90 = 1.6449;

function sampleVariance(xs: readonly number[]): number {
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
}

/** One check visit: its club, and its balls' readings in the order hit (null where a ball had none). */
export interface WarmUpVisit {
  clubId: string;
  readings: readonly (number | null)[];
}

export function warmUpCurve(
  visits: readonly WarmUpVisit[],
  options: WarmUpOptions,
): WarmUpResult {
  const settledFrom = options.settledFrom ?? 6;
  const closeEnough = options.closeEnough ?? 0.25;
  const kind = options.kind;

  // each visit's warmed-up balls: their mean, and their part of the spread
  const settled = visits.map((v) =>
    v.readings.slice(settledFrom - 1).filter((x): x is number => x !== null),
  );
  const usable = settled.map((s) => s.length >= 3);
  // each club's spread, pooled over its visits' warmed-up balls
  const pooled = new Map<string, { ss: number; df: number }>();
  settled.forEach((s, i) => {
    if (!usable[i]) return;
    const p = pooled.get(visits[i].clubId) ?? { ss: 0, df: 0 };
    p.ss += sampleVariance(s) * (s.length - 1);
    p.df += s.length - 1;
    pooled.set(visits[i].clubId, p);
  });
  const spreads = new Map(
    [...pooled].map(([club, p]) => [club, Math.sqrt(p.ss / p.df)]),
  );
  const usableCount = usable.filter(Boolean).length;
  const enough =
    usableCount >= WARM_UP_MIN_VISITS &&
    [...spreads.values()].every((x) => x > 0);
  if (!enough) return { balls: [], warmedBy: null, enough: false };

  const balls: WarmUpBall[] = [];
  for (let ball = 1; ball < settledFrom; ball += 1) {
    const each: number[] = [];
    visits.forEach((v, i) => {
      const x = v.readings[ball - 1];
      const spread = spreads.get(v.clubId);
      if (!usable[i] || x === null || x === undefined || !spread) return;
      const off = mean(settled[i]) - x;
      if (kind === 'scatter') {
        // a fresh ball's squared miss from n warmed-up balls' average
        // averages spread² × (1 + 1/n) when nothing has changed
        const n = settled[i].length;
        each.push((off * off) / (spread * spread * (1 + 1 / n)));
      } else {
        each.push(((kind.level === 'higher' ? 1 : -1) * off) / spread);
      }
    });
    if (each.length < 2) continue;
    const m = mean(each);
    const seM = Math.sqrt(sampleVariance(each) / each.length);
    // scatter: the miss's typical size against normal, less one; the
    // range is worked out on the squared misses, then carried across
    const scale = (x: number): number =>
      kind === 'scatter' ? Math.sqrt(Math.max(0, x)) - 1 : x;
    const gap = scale(m);
    balls.push({
      ball,
      gap,
      low: scale(m - Z90 * seM),
      high: scale(m + Z90 * seM),
      visits: each.length,
      fitted: gap,
    });
  }

  const fit = nonIncreasingFit(balls);
  const at = fit.findIndex((gap) => gap < closeEnough);
  const warmedBy = at >= 0 ? balls[at].ball : balls.length === 0 ? 1 : null;
  return {
    balls: balls.map((b, i) => ({ ...b, fitted: fit[i] })),
    warmedBy,
    enough: true,
  };
}

/**
 * Weighted least-squares fit of a gap that never grows from one ball to the
 * next (pool adjacent violators): warming up only ever helps. Unlike a
 * smooth curve, it follows a sharp warm-up (two slow balls, then normal) as
 * well as a slow one.
 */
function nonIncreasingFit(balls: readonly WarmUpBall[]): number[] {
  const blocks: { value: number; weight: number; count: number }[] = [];
  for (const b of balls) {
    blocks.push({ value: b.gap, weight: b.visits, count: 1 });
    while (
      blocks.length > 1 &&
      blocks[blocks.length - 2].value < blocks[blocks.length - 1].value
    ) {
      const last = blocks.pop();
      const prev = blocks.pop();
      if (!last || !prev) break;
      const weight = prev.weight + last.weight;
      blocks.push({
        value: (prev.value * prev.weight + last.value * last.weight) / weight,
        weight,
        count: prev.count + last.count,
      });
    }
  }
  return blocks.flatMap((b) => Array<number>(b.count).fill(b.value));
}
