import { median } from '@golf/insights';
import { MIN_PRESSURE_RATING, PressureKind, PressureRating } from './automatic';
import { Rng } from './random';

/**
 * Running the weekly tests (section 6, section 12 "Weekly tests"): the
 * prompt to change the kind of pressure, when a switch takes effect, the
 * streak, the counting start numbers and which work visits the tests use.
 * The verdicts are in automatic.ts.
 */

/** A pressure week as the switch prompt sees it. */
export interface PressureWeekRecord {
  rating: PressureRating;
  kind: PressureKind;
}

const UNDER_FIVE_RUN = 4;

/**
 * After 4 weeks in a row rated under 5, all with the kind in use now, the
 * hub asks him to pick another kind of pressure (section 12). A week with
 * no rating taken before its first ball wasn't rated under 5, so it breaks
 * the run.
 */
export function shouldPromptPressureSwitch(
  weeks: readonly PressureWeekRecord[],
): boolean {
  if (weeks.length < UNDER_FIVE_RUN) return false;
  const kind = weeks[weeks.length - 1].kind;
  return weeks
    .slice(-UNDER_FIVE_RUN)
    .every(
      (w) =>
        w.kind === kind && w.rating !== null && w.rating < MIN_PRESSURE_RATING,
    );
}

/**
 * The kind of pressure for the next test week. A switch, by him or by the
 * prompt, takes effect from the next test week, but waits while a re-test
 * is running (section 12).
 */
export const nextPressureKind = (
  current: PressureKind,
  requested: PressureKind | null,
  retestRunning: boolean,
): PressureKind => (requested === null || retestRunning ? current : requested);

/**
 * The streak's make threshold: the median distance from the call of the
 * club's check balls in the 10 practice days before the weekly tests began
 * (section 12).
 */
export function streakMakeThreshold(
  checkBallDistances: readonly number[],
): number {
  if (checkBallDistances.length === 0) {
    throw new Error('the streak needs the club’s check balls');
  }
  return median(checkBallDistances);
}

/**
 * The streak after each ball: a make (nearer the call than the threshold)
 * adds one, any other ball sets it back to zero. Call once per week, and
 * once per shot's 5 balls in a re-test, since each starts at zero.
 */
export function streakSequence(
  distances: readonly number[],
  threshold: number,
): readonly number[] {
  let streak = 0;
  return distances.map((d) => {
    streak = d < threshold ? streak + 1 : 0;
    return streak;
  });
}

/**
 * Counting back in sevens: a new three-digit starting number for each ball
 * (section 12), never one already used this week. `usedThisWeek` carries
 * the week's earlier numbers when the 10 balls are split over two days.
 */
export function countingStartNumbers(
  rng: Rng,
  balls: number,
  usedThisWeek: readonly number[] = [],
): readonly number[] {
  const used = new Set(usedThisWeek);
  if (used.size + balls > 900) {
    throw new Error('not enough three-digit numbers left this week');
  }
  const numbers: number[] = [];
  while (numbers.length < balls) {
    const n = 100 + Math.floor(rng() * 900);
    if (used.has(n)) continue;
    used.add(n);
    numbers.push(n);
  }
  return numbers;
}

/** What the weekly tests still need this week. */
export interface WeeklyTestsOwed {
  /** the second task's 5 changed-shot balls */
  secondTaskChanged: boolean;
  /** the second task's 5 owned-shot balls */
  secondTaskOwned: boolean;
  pressure: boolean;
}

/** One day's facts that decide which work visits the tests take. */
export interface WeeklyTestDay {
  workVisits: 2 | 3;
  otherClubDay: boolean;
  owed: WeeklyTestsOwed;
  /** a pressure re-test week: the pressure test is both shots */
  pressureRetest: boolean;
  /** the week's coin flip: the changed shot's re-test balls go first */
  changedFirst: boolean;
}

export type WeeklyTest = 'second-task' | 'pressure';
export type TestShot = 'changed' | 'owned';

/** 5 balls of one shot for one test. */
export interface TestBalls {
  test: WeeklyTest;
  shot: TestShot;
  balls: 5;
}

/** A work visit (2 or 3, counted from 1) given over to test balls. */
export interface TestVisit {
  workVisit: 2 | 3;
  balls: readonly TestBalls[];
}

const five = (test: WeeklyTest, shot: TestShot): TestBalls => ({
  test,
  shot,
  balls: 5,
});

/**
 * Which work visits the weekly tests replace today (section 12 "Which
 * visits they use"). Never the first work visit, never an other-club day,
 * and one test a day. With three work visits the 10-ball test takes visits
 * 2 and 3 (changed shot, then owned) and pressure takes visit 3. With two,
 * the 10-ball test is split over two days in visit 2 (changed shot first)
 * and pressure takes visit 2 on a third day. A re-test week's pressure
 * takes visits 2 and 3, one shot's 5 balls in each, or both sets in visit 2
 * on a two-visit day, in the week's coin-flip order.
 */
export function weeklyTestVisits(day: WeeklyTestDay): readonly TestVisit[] {
  if (day.otherClubDay) return [];
  const { owed } = day;
  if (owed.secondTaskChanged || owed.secondTaskOwned) {
    if (
      day.workVisits === 3 &&
      owed.secondTaskChanged &&
      owed.secondTaskOwned
    ) {
      return [
        { workVisit: 2, balls: [five('second-task', 'changed')] },
        { workVisit: 3, balls: [five('second-task', 'owned')] },
      ];
    }
    const shot: TestShot = owed.secondTaskChanged ? 'changed' : 'owned';
    return [{ workVisit: 2, balls: [five('second-task', shot)] }];
  }
  if (!owed.pressure) return [];
  if (!day.pressureRetest) {
    return [
      {
        workVisit: day.workVisits,
        balls: [five('pressure', 'changed')],
      },
    ];
  }
  const order: readonly TestShot[] = day.changedFirst
    ? ['changed', 'owned']
    : ['owned', 'changed'];
  const [first, second] = order.map((shot) => five('pressure', shot));
  return day.workVisits === 3
    ? [
        { workVisit: 2, balls: [first] },
        { workVisit: 3, balls: [second] },
      ]
    : [{ workVisit: 2, balls: [first, second] }];
}
