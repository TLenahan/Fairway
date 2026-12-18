import { mean, normalCdf } from '@golf/insights';

import { SkillKind } from './learning-model';

/**
 * The four proof steps and the cue pick (training design, sections 2, 5 and
 * 12; appendix A.2). Pure judgments on numbers already put in the golfer's
 * own units:
 *
 * - A move's number is read as GAIN in spreads: how far a ball moved from the
 *   focus's stored baseline average toward the target, divided by the
 *   golfer's own ball-to-ball spread. 0 = old normal, `agreed` = the target.
 * - `agreed` is the agreed change in spreads: |target − baseline| ÷ spread.
 * - Halfway is agreed ÷ 2.
 *
 * Steps 1 to 3 always judge the move's number as an average. The miss is
 * judged at reviews, never by these steps.
 */

/** The orientation and scale that turn a raw number into gain in spreads. */
export interface MoveScale {
  /** the focus's stored baseline average, raw units */
  baseline: number;
  /** the target: the move's average on the golfer's own good balls */
  target: number;
  /** the golfer's ball-to-ball spread for this number, raw units */
  spread: number;
}

/** Gain in spreads toward the target (negative = moved the wrong way). */
export function gainOf(scale: MoveScale, value: number): number {
  const direction = Math.sign(scale.target - scale.baseline) || 1;
  return ((value - scale.baseline) * direction) / scale.spread + 0; // no −0
}

/** The agreed change in spreads (section 12). */
export const agreedChange = (scale: MoveScale): number =>
  Math.abs(scale.target - scale.baseline) / scale.spread;

/** A big change is a shift of two spreads or more (section 4). */
export const isBigChange = (agreed: number): boolean => agreed >= 2;

/* ── step 1: can you do it with the cue? ─────────────────────────────────── */

export const STEP1_BALLS = 24;
export const STEP1_PASS_COUNT = 12;

export type Step1Verdict =
  | { status: 'running'; counted: number }
  | {
      status: 'passed' | 'failed';
      pastHalfway: number;
      /** the 24 averaged more than one spread past the target: tone the cue down */
      tooFar: boolean;
      /** they fell short of halfway on average: the next cue asks for more */
      fellShort: boolean;
    };

/**
 * Step 1 (section 12, order 2): the next 24 cued balls with the chosen cue.
 * Pass: at least 12 are past halfway. Balls without a reading never reach
 * this function — they don't count and don't fail.
 */
export function judgeStep1(
  cuedGains: readonly number[],
  agreed: number,
): Step1Verdict {
  if (cuedGains.length < STEP1_BALLS)
    return { status: 'running', counted: cuedGains.length };
  const block = cuedGains.slice(0, STEP1_BALLS);
  const pastHalfway = block.filter((g) => g > agreed / 2).length;
  const average = mean(block);
  return {
    status: pastHalfway >= STEP1_PASS_COUNT ? 'passed' : 'failed',
    pastHalfway,
    tooFar: average > agreed + 1,
    fellShort: average < agreed / 2,
  };
}

/* ── step 2: does it turn up without the cue, the same day? ──────────────── */

export const STEP2_BALLS = 10;

export type Step2Verdict =
  | { status: 'running'; counted: number }
  | { status: 'passed' | 'failed'; average: number };

/** Step 2: the next 10 uncued first balls of work visits 2 and 3; pass when
    their average is at least halfway. */
export function judgeStep2(
  firstBallGains: readonly number[],
  agreed: number,
): Step2Verdict {
  if (firstBallGains.length < STEP2_BALLS) {
    return { status: 'running', counted: firstBallGains.length };
  }
  const average = mean(firstBallGains.slice(0, STEP2_BALLS));
  return { status: average >= agreed / 2 ? 'passed' : 'failed', average };
}

/* ── morning windows ─────────────────────────────────────────────────────── */

/** One morning score: the mean of that morning's readings and how many. */
export interface MorningScore {
  value: number;
  balls: number;
}

/**
 * Readings a morning needs: two-thirds of the balls hit, to the nearest ball
 * (section 12: 7 of 11, or 7 of 10 in the baseline).
 */
export const minMorningReadings = (ballsHit: number): number =>
  Math.round((2 * ballsHit) / 3);

/**
 * A spread reading for one morning (section 12): the log of the mean
 * distance of its readings from the morning's own average, times
 * √(n/(n−1)) so mornings with different ball counts compare fairly.
 */
export function spreadReading(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) throw new Error('a spread reading needs at least 2 balls');
  const centre = mean(values);
  const distance = values.reduce((acc, x) => acc + Math.abs(x - centre), 0) / n;
  // identical readings: no measurable spread, and no log of it
  if (distance === 0)
    throw new Error('a spread reading needs balls that differ');
  return Math.log(distance * Math.sqrt(n / (n - 1)));
}

/**
 * A morning's score from the readings of its uncued balls: their mean for
 * an average, `spreadReading` for a spread. Null when fewer than
 * two-thirds of the `ballsHit` balls gave a reading: that morning is left out.
 */
export function morningScore(
  kind: SkillKind,
  values: readonly number[],
  ballsHit: number,
): MorningScore | null {
  if (values.length < minMorningReadings(ballsHit)) return null;
  // all readings alike (a coarse number): no spread to read, so the morning
  // is left out like one with too few readings
  if (kind === 'spread' && values.every((x) => x === values[0])) return null;
  const value = kind === 'average' ? mean(values) : spreadReading(values);
  return { value, balls: values.length };
}

/** Sample variance; the day-to-day variance of morning scores. */
function variance(xs: readonly number[]): number {
  if (xs.length < 2) throw new Error('a reference needs at least 2 mornings');
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
}

/**
 * A window of recent mornings against a stored reference: the difference of
 * means and its standard error. The variance of one morning score comes from
 * the reference mornings themselves (A.2: wobble estimated from the baseline).
 */
export function windowDifference(
  window: readonly number[],
  reference: readonly number[],
): { difference: number; se: number } {
  const v = variance(reference);
  return {
    difference: mean(window) - mean(reference),
    se: Math.sqrt(v / window.length + v / reference.length),
  };
}

/* ── step 3: is it there the next morning? ───────────────────────────────── */

/** Window size: the last 5 mornings for a change of two spreads or more, else 10. */
export const step3Window = (agreed: number): number => (agreed >= 2 ? 5 : 10);

export type Step3Verdict =
  | { status: 'waiting'; mornings: number }
  | { status: 'passed' | 'not-yet'; chance: number };

/** How sure step 3 must be: 95% for a change under one spread, else 90%. */
export const step3Confidence = (agreed: number): number =>
  agreed < 1 ? 0.95 : 0.9;

/**
 * Step 3, at a weekly look: the mean of the last 5 (or 10) morning gains minus
 * the stored baseline's (its 10 mornings). Pass when 90% sure (95% for a
 * change under one spread) at least half the agreed change is there. Uses
 * every morning since the focus began; with fewer than a full window it waits.
 */
export function judgeStep3(
  morningGains: readonly number[],
  baselineGains: readonly number[],
  agreed: number,
): Step3Verdict {
  const w = step3Window(agreed);
  if (morningGains.length < w)
    return { status: 'waiting', mornings: morningGains.length };
  const { difference, se } = windowDifference(
    morningGains.slice(-w),
    baselineGains,
  );
  const chance = normalCdf((difference - agreed / 2) / se);
  return {
    status: chance >= step3Confidence(agreed) ? 'passed' : 'not-yet',
    chance,
  };
}

/* ── weekly looks and the slip rule ──────────────────────────────────────── */

/** Weekly looks fall on practice days 5, 10, 15 … of a focus. */
export const isWeeklyLook = (practiceDay: number): boolean =>
  practiceDay > 0 && practiceDay % 5 === 0;

/** Average slip line: moved back more than 0.3 spreads. */
export const SLIP_AVERAGE_SPREADS = 0.3;
/** Spread slip line: at least 10% wider (log units). */
export const SLIP_SPREAD_LOG = Math.log(1.1);

/**
 * One slip look (section 4). For an average: the last 5 morning gains against
 * the 10 at parking; 90% sure it moved back more than 0.3 spreads. For a
 * spread: the last 10 morning log-spreads against the 10 at parking; 90% sure
 * at least 10% wider. A club that is no longer the morning club is judged on
 * its last 4 checks against its own check reference (section 12): pass
 * `averageWindow` 4 and those checks.
 */
export function slipLookHits(
  kind: 'average' | 'spread',
  recent: readonly number[],
  atParking: readonly number[],
  averageWindow = 5,
): boolean {
  if (kind === 'average') {
    const { difference, se } = windowDifference(
      recent.slice(-averageWindow),
      atParking,
    );
    return normalCdf((-difference - SLIP_AVERAGE_SPREADS) / se) >= 0.9;
  }
  const { difference, se } = windowDifference(recent.slice(-10), atParking);
  return normalCdf((difference - SLIP_SPREAD_LOG) / se) >= 0.9;
}

/** Slip watch state: the practice day of the first hit still standing. */
export interface SlipWatch {
  flaggedOn: number | null;
  slipped: boolean;
}

export const NEW_SLIP_WATCH: SlipWatch = { flaggedOn: null, slipped: false };

/**
 * The second look (section 4): a slip is called only when a look hits and a
 * look at least a week (5 practice days) after the first hit hits again, with
 * no miss between. A look that misses clears the flag.
 */
export function advanceSlipWatch(
  watch: SlipWatch,
  day: number,
  hit: boolean,
): SlipWatch {
  if (watch.slipped) return watch;
  if (!hit) return NEW_SLIP_WATCH;
  if (watch.flaggedOn === null) return { flaggedOn: day, slipped: false };
  return { flaggedOn: watch.flaggedOn, slipped: day - watch.flaggedOn >= 5 };
}

/* ── step 4: does it last? ───────────────────────────────────────────────── */

export type Step4Verdict = 'passed' | 'failed' | 'cant-tell';

/**
 * Step 4: 4 weeks after the work stops, then every 20 practice days. Pass when
 * 90% sure less than half the agreed change has been lost since the work
 * stopped. Fail when the slip rule has fired. Otherwise "can't tell yet".
 */
export function judgeStep4(
  recentGains: readonly number[],
  referenceGains: readonly number[],
  agreed: number,
  slipped: boolean,
): Step4Verdict {
  if (slipped) return 'failed';
  const { difference, se } = windowDifference(recentGains, referenceGains);
  const lost = -difference;
  return normalCdf((agreed / 2 - lost) / se) >= 0.9 ? 'passed' : 'cant-tell';
}

/** Step 4's look days: 20 practice days after the work stops, then every 20. */
export const isStep4Look = (daysSinceWorkStopped: number): boolean =>
  daysSinceWorkStopped >= 20 && daysSinceWorkStopped % 20 === 0;

/* ── the quick cue pick ──────────────────────────────────────────────────── */

export const CUE_PICK_BALLS = 12;

export type CuePickVerdict =
  | { status: 'running' }
  | { status: 'picked'; cue: 0 | 1; chance: number }
  | { status: 'your-choice'; chance: number };

/** One cue's cued balls, grouped by work visit (the per-visit wobble matters). */
export type CueVisits = readonly (readonly number[])[];

/**
 * The quick cue pick (section 5): work visits alternate two cues until each
 * has 12 cued balls. The cue whose balls average closer to the new number
 * wins when 80% sure; otherwise the golfer chooses. Closeness is the
 * distance of each cue's average from the target, so a cue that overshoots
 * by as much as the other falls short ties with it; the standard error is
 * that of the difference of the two averages (a builder's choice, section 12). `visitWobble` is the
 * per-visit wobble in spreads (half the day-to-day variance, A.3).
 */
export function judgeCuePick(
  cues: readonly [CueVisits, CueVisits],
  agreed: number,
  visitWobble: number,
): CuePickVerdict {
  const counts = cues.map((visits) => visits.reduce((n, v) => n + v.length, 0));
  if (counts.some((n) => n < CUE_PICK_BALLS)) return { status: 'running' };
  const stats = cues.map((visits) => {
    const balls = visits.flat();
    const varMean =
      visits.reduce((acc, v) => acc + visitWobble ** 2 + 1 / v.length, 0) /
      visits.length ** 2;
    return { distance: Math.abs(mean(balls) - agreed), varMean };
  });
  const se = Math.sqrt(stats[0].varMean + stats[1].varMean);
  const chance = normalCdf((stats[1].distance - stats[0].distance) / se);
  if (chance >= 0.8) return { status: 'picked', cue: 0, chance };
  if (1 - chance >= 0.8)
    return { status: 'picked', cue: 1, chance: 1 - chance };
  return { status: 'your-choice', chance };
}
