import type { WedgeTarget } from '@golf/types';

import { targetScore } from './experiment';
import {
  scoredPairs,
  TargetBalls,
  targetsToTest,
  wedgeVisitSteps,
} from './wedge-game';

const target = (
  id: string,
  day: string,
  slot: number,
  option: 'A' | 'B' | null,
  carryM = 50,
  experimentId: string | null = 'e1',
): WedgeTarget => ({
  id,
  experimentId,
  day,
  clubId: `club-${id}`,
  carryM,
  option,
  slot,
  drawnAt: 0,
});

const hit = (practice: number, ...testCarriesM: number[]): TargetBalls => ({
  practice,
  testCarriesM,
});

describe('the wedge game, day to day (§5, §12)', () => {
  const day1 = [
    target('a1', '2026-12-18', 1, 'B'),
    target('b1', '2026-12-18', 2, 'A'),
  ];

  it('tests the last practice day’s two targets in their own slots, even after a missed day', () => {
    const balls = new Map([
      ['a1', hit(4)],
      ['b1', hit(4)],
    ]);
    const tests = targetsToTest('2026-12-21', day1, balls);
    expect(tests.get(1)?.id).toBe('a1');
    expect(tests.get(2)?.id).toBe('b1');
    expect(targetsToTest('2026-12-18', day1, balls).size).toBe(0);
  });

  it('drops a pair with a target unpractised: nothing to test', () => {
    const balls = new Map([['a1', hit(4)]]);
    expect(targetsToTest('2026-12-19', day1, balls).size).toBe(0);
  });

  it('scores a pair only once both are practised and both tested: A’s score less B’s', () => {
    const balls = new Map([
      ['a1', hit(4, 45, 55)],
      ['b1', hit(4, 48, 52)],
    ]);
    expect(scoredPairs('e1', day1, balls)).toEqual([
      {
        day: '2026-12-18',
        diff: targetScore([48, 52], 50) - targetScore([45, 55], 50),
      },
    ]);
    const oneTest = new Map([
      ['a1', hit(4, 45)],
      ['b1', hit(4, 48, 52)],
    ]);
    expect(scoredPairs('e1', day1, oneTest)).toEqual([]);
    const shortPractice = new Map([
      ['a1', hit(2, 45, 55)],
      ['b1', hit(4, 48, 52)],
    ]);
    expect(scoredPairs('e1', day1, shortPractice)).toEqual([]);
    expect(scoredPairs('other', day1, balls)).toEqual([]);
  });

  it('a visit: 2 cold test balls at yesterday’s target, then 4 at today’s, shown as its option says', () => {
    const today = target('c', '2026-12-19', 1, 'A', 60);
    const plan = wedgeVisitSteps(day1[0], today, 1);
    expect(plan.balls).toBe(6);
    expect(plan.testBalls).toEqual([1, 2]);
    expect(plan.steps).toEqual([
      {
        fromBall: 1,
        clubId: 'club-a1',
        targetM: 50,
        showAfter: 'visit',
        wedgeTargetId: 'a1',
      },
      {
        fromBall: 3,
        clubId: 'club-c',
        targetM: 60,
        showAfter: 'ball',
        wedgeTargetId: 'c',
      },
    ]);
    // the first day has nothing to test yet; option B waits for the visit
    const first = wedgeVisitSteps(null, { ...today, option: 'B' }, 1);
    expect(first.balls).toBe(4);
    expect(first.testBalls).toEqual([]);
    expect(first.steps[0]).toMatchObject({ fromBall: 1, showAfter: 'visit' });
  });
});
