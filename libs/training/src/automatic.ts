import { mean, normalCdf } from '@golf/insights';

/**
 * The weekly tests for "automatic" (section 6, section 12, appendix A.3):
 * mind elsewhere (a second task) and pressure. Both start the week after
 * step 3 passes, and only one change is under them at a time.
 *
 * Loss is how far the move's number moves back toward the old normal, in
 * that club's spreads. Each week's balls are compared with that week's own
 * plain balls of the same club.
 */

/** That week's plain balls of a club, one array per visit (a morning, or a
    5-ball check), so the visit-to-visit wobble is counted right. */
export type PlainVisits = readonly (readonly number[])[];

/** One week of the second-task test. Values are gains in spreads. */
export interface SecondTaskWeek {
  /** the changed shot: 5 balls with the task, and that week's plain balls */
  changedTask: readonly number[];
  changedPlain: PlainVisits;
  /** the owned shot (the other main club's stock shot), same number */
  ownedTask: readonly number[];
  ownedPlain: PlainVisits;
}

export type WeeklyTestVerdict = 'passed' | 'flagged' | 'cant-tell' | 'running';

/**
 * Variance of one week's comparison: ball noise on both sides plus the
 * wobble of a visit and of a day, as in A.3 (wobble split evenly between
 * day and visit).
 */
function weekVariance(
  task: readonly number[],
  plain: PlainVisits,
  wobble: number,
): number {
  const half = wobble ** 2 / 2;
  const plainBalls = plain.reduce((n, v) => n + v.length, 0);
  if (task.length === 0 || plainBalls === 0) {
    throw new Error('a test week needs test balls and plain balls');
  }
  return (
    1 / task.length + 2 * half + 1 / plainBalls + (2 * half) / plain.length
  );
}

/** Task balls minus that week's plain balls. */
const loss = (task: readonly number[], plain: PlainVisits): number =>
  mean(task) - mean(plain.flat());

const LOOKS_SECOND_TASK = [4, 8, 12];
const LOOKS_PRESSURE = [4, 8];
const LOOKS_PRESSURE_RETEST = [4];

function verdictAt(
  m: number,
  s: number,
  agreed: number,
): 'passed' | 'flagged' | null {
  if (normalCdf((m + agreed / 2) / s) >= 0.9) return 'passed';
  if (m / s < -1.645) return 'flagged';
  return null;
}

/** Changed-shot loss beyond owned-shot loss, pooled; judged at `looks`. */
function judgeAgainstOwned(
  weeks: readonly SecondTaskWeek[],
  agreed: number,
  wobble: number,
  looks: readonly number[],
): WeeklyTestVerdict {
  const last = looks[looks.length - 1];
  let sum = 0;
  let varSum = 0;
  for (let w = 0; w < weeks.length; w += 1) {
    const week = weeks[w];
    sum +=
      loss(week.changedTask, week.changedPlain) -
      loss(week.ownedTask, week.ownedPlain);
    varSum +=
      weekVariance(week.changedTask, week.changedPlain, wobble) +
      weekVariance(week.ownedTask, week.ownedPlain, wobble);
    const count = w + 1;
    if (looks.includes(count)) {
      const verdict = verdictAt(sum / count, Math.sqrt(varSum) / count, agreed);
      if (verdict) return verdict;
      if (count === last) return 'cant-tell';
    }
  }
  return 'running';
}

/**
 * Mind elsewhere: pooled over the weeks so far, judged at weeks 4, 8 and 12.
 * Pass when 90% sure the changed shot loses less than half the change beyond
 * what the owned shot loses; flag when 95% sure it loses more than the owned
 * shot. No verdict by week 12 is recorded as "can't tell" and stops.
 * `wobble` is the club's day-to-day wobble in spreads, from its baseline.
 */
export const judgeSecondTask = (
  weeks: readonly SecondTaskWeek[],
  agreed: number,
  wobble: number,
): WeeklyTestVerdict =>
  judgeAgainstOwned(weeks, agreed, wobble, LOOKS_SECOND_TASK);

/**
 * A pressure flag is re-tested for 4 weeks: the changed shot's pressured
 * balls against 5 owned-shot balls a week under the same pressure, judged by
 * the second-task rule at week 4 (section 12). A flag that holds puts the
 * change back in the ranking. Here `changedTask`/`ownedTask` are the
 * pressured balls.
 */
export const judgePressureRetest = (
  weeks: readonly SecondTaskWeek[],
  agreed: number,
  wobble: number,
): WeeklyTestVerdict =>
  judgeAgainstOwned(weeks, agreed, wobble, LOOKS_PRESSURE_RETEST);

/** One week of the pressure test. `rating` is the golfer's 0 to 10. */
export interface PressureWeek {
  rating: number;
  pressured: readonly number[];
  plain: PlainVisits;
}

/** A week counts only when the pressure was rated 5 or more out of 10. */
export const MIN_PRESSURE_RATING = 5;

/**
 * Pressure: 5 balls a week against that week's plain balls of that club,
 * pooled over counted weeks, judged at 4 and 8 counted weeks. Pass when 90%
 * sure the change loses less than half; flag when 95% sure it loses some.
 * No verdict after 8 counted weeks is "can't tell" and stops.
 */
export function judgePressure(
  weeks: readonly PressureWeek[],
  agreed: number,
  wobble: number,
): WeeklyTestVerdict {
  const counted = weeks.filter((w) => w.rating >= MIN_PRESSURE_RATING);
  let sum = 0;
  let varSum = 0;
  for (let w = 0; w < counted.length; w += 1) {
    const week = counted[w];
    sum += loss(week.pressured, week.plain);
    varSum += weekVariance(week.pressured, week.plain, wobble);
    const count = w + 1;
    if (LOOKS_PRESSURE.includes(count)) {
      const verdict = verdictAt(sum / count, Math.sqrt(varSum) / count, agreed);
      if (verdict) return verdict;
      if (count === 8) return 'cant-tell';
    }
  }
  return 'running';
}
