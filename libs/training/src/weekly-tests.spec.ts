import { PressureKind, PressureRating } from './automatic';
import { seededRng } from './random';
import {
  countingStartNumbers,
  nextPressureKind,
  PressureWeekRecord,
  shouldPromptPressureSwitch,
  streakMakeThreshold,
  streakSequence,
  TestBalls,
  TestShot,
  weeklyTestVisits,
  WeeklyTestDay,
  WeeklyTestsOwed,
} from './weekly-tests';

const rated = (
  rating: PressureRating,
  kind: PressureKind = 'streak',
): PressureWeekRecord => ({ rating, kind });

describe('the prompt to pick another kind of pressure', () => {
  it('asks after 4 weeks in a row rated under 5', () => {
    expect(shouldPromptPressureSwitch([3, 4, 2].map((r) => rated(r)))).toBe(
      false,
    );
    expect(shouldPromptPressureSwitch([3, 4, 2, 4].map((r) => rated(r)))).toBe(
      true,
    );
    expect(
      shouldPromptPressureSwitch([6, 3, 4, 2, 4].map((r) => rated(r))),
    ).toBe(true);
  });
  it('a week rated 5 or more, or not rated, breaks the run', () => {
    expect(shouldPromptPressureSwitch([3, 5, 2, 4].map((r) => rated(r)))).toBe(
      false,
    );
    expect(
      shouldPromptPressureSwitch([rated(3), rated(null), rated(2), rated(4)]),
    ).toBe(false);
  });
  it('counts only weeks of the kind in use now', () => {
    expect(
      shouldPromptPressureSwitch([
        rated(3),
        rated(4, 'forfeit'),
        rated(2, 'forfeit'),
        rated(4, 'forfeit'),
      ]),
    ).toBe(false);
  });
});

describe('switching the kind of pressure', () => {
  it('takes effect from the next test week', () => {
    expect(nextPressureKind('streak', 'score-posted', false)).toBe(
      'score-posted',
    );
    expect(nextPressureKind('streak', null, false)).toBe('streak');
  });
  it('waits while a re-test runs', () => {
    expect(nextPressureKind('streak', 'score-posted', true)).toBe('streak');
  });
});

describe('the streak', () => {
  it('a make is nearer the call than the median of the check balls', () => {
    expect(streakMakeThreshold([4, 1, 3, 2, 9])).toBe(3);
    expect(streakMakeThreshold([4, 1, 3, 2])).toBe(2.5);
    expect(() => streakMakeThreshold([])).toThrow();
  });
  it('each make adds one and any other ball sets it back to zero', () => {
    expect(streakSequence([1, 2, 3, 0.5, 2.9], 3)).toEqual([1, 2, 0, 1, 2]);
  });
  it('starts at zero for each list of balls', () => {
    expect(streakSequence([], 3)).toEqual([]);
    expect(streakSequence([5, 1], 3)).toEqual([0, 1]);
  });
});

describe('counting back in sevens', () => {
  it('gives a three-digit start number for each ball, none repeated', () => {
    const numbers = countingStartNumbers(seededRng(1), 10);
    expect(numbers).toHaveLength(10);
    expect(new Set(numbers).size).toBe(10);
    numbers.forEach((n) => {
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(100);
      expect(n).toBeLessThanOrEqual(999);
    });
  });
  it('avoids the numbers already used that week', () => {
    const first = countingStartNumbers(seededRng(2), 5);
    const second = countingStartNumbers(seededRng(2), 5, first);
    expect(second.some((n) => first.includes(n))).toBe(false);
  });
  it('repeats nothing even when the random source does', () => {
    let calls = 0;
    const sticky = (): number => (calls++ < 3 ? 0 : 0.5);
    expect(countingStartNumbers(sticky, 2)).toEqual([100, 550]);
  });
  it('is the same for the same seed', () => {
    expect(countingStartNumbers(seededRng(3), 5)).toEqual(
      countingStartNumbers(seededRng(3), 5),
    );
  });
});

describe('which work visits the weekly tests use', () => {
  const allOwed: WeeklyTestsOwed = {
    secondTaskChanged: true,
    secondTaskOwned: true,
    pressure: true,
  };
  const day = (over: Partial<WeeklyTestDay>): WeeklyTestDay => ({
    workVisits: 3,
    otherClubDay: false,
    owed: allOwed,
    pressureRetest: false,
    changedFirst: true,
    ...over,
  });
  const st = (shot: TestShot): TestBalls => ({
    test: 'second-task',
    shot,
    balls: 5,
  });
  const pr = (shot: TestShot): TestBalls => ({
    test: 'pressure',
    shot,
    balls: 5,
  });

  it('never an other-club day', () => {
    expect(weeklyTestVisits(day({ otherClubDay: true }))).toEqual([]);
  });
  it('three work visits: the 10-ball test takes visits 2 and 3', () => {
    expect(weeklyTestVisits(day({}))).toEqual([
      { workVisit: 2, balls: [st('changed')] },
      { workVisit: 3, balls: [st('owned')] },
    ]);
  });
  it('three work visits: pressure takes visit 3 on another day', () => {
    const owed = {
      ...allOwed,
      secondTaskChanged: false,
      secondTaskOwned: false,
    };
    expect(weeklyTestVisits(day({ owed }))).toEqual([
      { workVisit: 3, balls: [pr('changed')] },
    ]);
  });
  it('two work visits: changed-shot balls, owned-shot balls, then pressure, each in visit 2 on its own day', () => {
    expect(weeklyTestVisits(day({ workVisits: 2 }))).toEqual([
      { workVisit: 2, balls: [st('changed')] },
    ]);
    const owned = { ...allOwed, secondTaskChanged: false };
    expect(weeklyTestVisits(day({ workVisits: 2, owed: owned }))).toEqual([
      { workVisit: 2, balls: [st('owned')] },
    ]);
    const pressure = { ...owned, secondTaskOwned: false };
    expect(weeklyTestVisits(day({ workVisits: 2, owed: pressure }))).toEqual([
      { workVisit: 2, balls: [pr('changed')] },
    ]);
  });
  it('a half-done 10-ball test finishes in visit 2 on a three-visit day', () => {
    const owed = { ...allOwed, secondTaskChanged: false };
    expect(weeklyTestVisits(day({ owed }))).toEqual([
      { workVisit: 2, balls: [st('owned')] },
    ]);
  });
  it('nothing once the week is done', () => {
    const owed = {
      secondTaskChanged: false,
      secondTaskOwned: false,
      pressure: false,
    };
    expect(weeklyTestVisits(day({ owed }))).toEqual([]);
  });
  it('a re-test week: pressure takes visits 2 and 3, one shot each, in coin-flip order', () => {
    const owed = {
      ...allOwed,
      secondTaskChanged: false,
      secondTaskOwned: false,
    };
    expect(weeklyTestVisits(day({ owed, pressureRetest: true }))).toEqual([
      { workVisit: 2, balls: [pr('changed')] },
      { workVisit: 3, balls: [pr('owned')] },
    ]);
    expect(
      weeklyTestVisits(
        day({ owed, pressureRetest: true, changedFirst: false }),
      ),
    ).toEqual([
      { workVisit: 2, balls: [pr('owned')] },
      { workVisit: 3, balls: [pr('changed')] },
    ]);
  });
  it('a re-test week with two work visits: both sets in visit 2, in coin-flip order', () => {
    const owed = {
      ...allOwed,
      secondTaskChanged: false,
      secondTaskOwned: false,
    };
    expect(
      weeklyTestVisits(
        day({ owed, workVisits: 2, pressureRetest: true, changedFirst: false }),
      ),
    ).toEqual([{ workVisit: 2, balls: [pr('owned'), pr('changed')] }]);
  });
});
