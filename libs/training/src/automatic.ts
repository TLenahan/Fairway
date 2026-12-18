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

/** The kinds of pressure (section 6). The test starts with the streak. */
export type PressureKind =
  'streak' | 'filmed-and-sent' | 'score-posted' | 'forfeit';

/** The second tasks (section 12): tones to start, counting back in sevens
    from the next test week once he switches. */
export type SecondTaskKind = 'tones' | 'counting-sevens';

/** A mind-elsewhere week as the hub records it: the balls and the task
    used. The verdict maths doesn't depend on the task. */
export interface MindElsewhereWeek extends SecondTaskWeek {
  task: SecondTaskKind;
}

/** A week counts only when the pressure was rated 5 or more out of 10. */
export const MIN_PRESSURE_RATING = 5;

/**
 * The 0 to 10 rating, taken before the week's first pressure ball so
 * whether a week counts can't depend on how its balls went (section 12).
 * `null` when no rating was taken before the first ball: the week doesn't
 * count.
 */
export type PressureRating = number | null;

/** Whether a week counts toward the pressure test or its re-test. */
export const pressureWeekCounts = (rating: PressureRating): boolean =>
  rating !== null && rating >= MIN_PRESSURE_RATING;

/** One week of the pressure test. */
export interface PressureWeek {
  rating: PressureRating;
  kind: PressureKind;
  pressured: readonly number[];
  plain: PlainVisits;
}

/** A week of the pressure re-test: 5 changed-shot and 5 owned-shot balls
    under the same pressure, each against its own plain balls. `changedTask`
    and `ownedTask` are the pressured balls. */
export interface PressureRetestWeek extends SecondTaskWeek {
  rating: PressureRating;
  kind: PressureKind;
}

const PRESSURE_WEEKS_IN_ALL = 12;
const RETEST_COUNTED_WEEKS = 4;
const RETEST_WEEKS_IN_ALL = 8;

/**
 * Pressure (section 12): 5 balls a week against that week's plain balls of
 * that club, pooled over counted weeks, judged at 4 and 8 counted weeks.
 * Pass when 90% sure the change loses less than half; flag when 95% sure it
 * loses some. No verdict after 8 counted weeks, or after 12 weeks in all,
 * is "can't tell" and stops.
 */
export function judgePressure(
  weeks: readonly PressureWeek[],
  agreed: number,
  wobble: number,
): WeeklyTestVerdict {
  let counted = 0;
  let sum = 0;
  let varSum = 0;
  for (let w = 0; w < weeks.length; w += 1) {
    const week = weeks[w];
    if (pressureWeekCounts(week.rating)) {
      counted += 1;
      sum += loss(week.pressured, week.plain);
      varSum += weekVariance(week.pressured, week.plain, wobble);
      if (LOOKS_PRESSURE.includes(counted)) {
        const verdict = verdictAt(
          sum / counted,
          Math.sqrt(varSum) / counted,
          agreed,
        );
        if (verdict) return verdict;
        if (counted === LOOKS_PRESSURE[LOOKS_PRESSURE.length - 1]) {
          return 'cant-tell';
        }
      }
    }
    if (w + 1 === PRESSURE_WEEKS_IN_ALL) return 'cant-tell';
  }
  return 'running';
}

/**
 * A pressure flag is re-tested over 4 counted weeks, same rating rule and
 * same kind of pressure (section 12). When the 4 counted weeks are in, the
 * second-task rule judges changed against owned: 'passed' passes the
 * pressure test, 'flagged' puts the change back in the ranking, otherwise
 * "can't tell". 8 weeks without 4 counted ones is "can't tell". "Can't
 * tell" ends the pressure test and leaves the change where it was.
 */
export function judgePressureRetest(
  weeks: readonly PressureRetestWeek[],
  agreed: number,
  wobble: number,
): WeeklyTestVerdict {
  const counted: PressureRetestWeek[] = [];
  for (let w = 0; w < weeks.length; w += 1) {
    if (pressureWeekCounts(weeks[w].rating)) counted.push(weeks[w]);
    if (counted.length === RETEST_COUNTED_WEEKS) {
      return judgeAgainstOwned(counted, agreed, wobble, [RETEST_COUNTED_WEEKS]);
    }
    if (w + 1 === RETEST_WEEKS_IN_ALL) return 'cant-tell';
  }
  return 'running';
}
