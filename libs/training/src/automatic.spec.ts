import {
  judgePressure,
  judgePressureRetest,
  judgeSecondTask,
  PlainVisits,
  PressureWeek,
  SecondTaskWeek,
} from './automatic';
import { normal, Rng, seededRng } from './random';
import { splitWobble, withinNoise } from './testing/simulate';

/** A visit's balls around `centre`, with day and visit wobble. */
function visitBalls(
  rng: Rng,
  centre: number,
  n: number,
  wobble: number,
): number[] {
  const { day, visit } = splitWobble(wobble);
  const shift = day * normal(rng) + visit * normal(rng);
  return Array.from({ length: n }, () => centre + shift + normal(rng));
}
const plain = (
  rng: Rng,
  centre: number,
  visits: number,
  n: number,
  w: number,
): PlainVisits =>
  Array.from({ length: visits }, () => visitBalls(rng, centre, n, w));

describe('mind elsewhere (second task)', () => {
  const week = (changedLoss: number, ownedLoss: number): SecondTaskWeek => ({
    changedTask: Array(5).fill(2 - changedLoss),
    changedPlain: [Array(6).fill(2), Array(6).fill(2)],
    ownedTask: Array(5).fill(-ownedLoss),
    ownedPlain: [Array(5).fill(0), Array(5).fill(0)],
  });

  it('judges only at weeks 4, 8 and 12', () => {
    expect(judgeSecondTask(Array(3).fill(week(0, 0)), 2, 0.6)).toBe('running');
    expect(judgeSecondTask(Array(4).fill(week(0, 0)), 2, 0.6)).toBe('passed');
  });
  it('compares the drop with the owned shot: a drop on both says nothing about the change', () => {
    expect(judgeSecondTask(Array(4).fill(week(1, 1)), 2, 0.6)).toBe('passed');
    expect(judgeSecondTask(Array(4).fill(week(2, 0)), 2, 0.6)).toBe('flagged');
  });
  it('a pressure flag is re-tested for 4 weeks by the same rule, then stops', () => {
    expect(judgePressureRetest(Array(3).fill(week(2, 0)), 2, 0.6)).toBe(
      'running',
    );
    expect(judgePressureRetest(Array(4).fill(week(2, 0)), 2, 0.6)).toBe(
      'flagged',
    );
    expect(judgePressureRetest(Array(4).fill(week(1, 1)), 2, 0.6)).toBe(
      'passed',
    );
    expect(judgePressureRetest(Array(4).fill(week(0.5, 0)), 2, 3)).toBe(
      'cant-tell',
    );
  });
  it('stops as "can\'t tell" with no verdict at week 12', () => {
    expect(judgeSecondTask(Array(12).fill(week(0.5, 0)), 2, 3)).toBe(
      'cant-tell',
    );
  });

  // r_steps.py C): 5 task balls each, changed plain = 5 mornings of 6, owned = two 5-ball checks
  function rates(agreed: number, lost: number, seed: number): number[] {
    const rng = seededRng(seed);
    const runs = 3000;
    const firstAt = { passed: [0, 0, 0], flagged: [0, 0, 0] };
    for (let r = 0; r < runs; r += 1) {
      const weeks: SecondTaskWeek[] = [];
      for (let w = 1; w <= 12; w += 1) {
        weeks.push({
          changedTask: visitBalls(rng, agreed - lost * agreed, 5, 0.6),
          changedPlain: plain(rng, agreed, 5, 6, 0.6),
          ownedTask: visitBalls(rng, 0, 5, 0.6),
          ownedPlain: plain(rng, 0, 2, 5, 0.6),
        });
        if (w % 4 !== 0) continue;
        const v = judgeSecondTask(weeks, agreed, 0.6);
        if (v === 'passed' || v === 'flagged') {
          for (let k = w / 4 - 1; k < 3; k += 1) firstAt[v][k] += 1;
          break;
        }
      }
    }
    return [0, 1, 2].flatMap((k) => [
      (100 * firstAt.passed[k]) / runs,
      (100 * firstAt.flagged[k]) / runs,
    ]);
  }
  const cases: [number, number, number[]][] = [
    [0, 2, [64, 5, 86, 7, 91, 8]],
    [0.5, 2, [10, 50, 15, 76, 17, 83]],
    [1, 2, [0, 95, 0, 100, 0, 100]],
    [0, 1, [32, 5, 51, 8, 64, 10]],
  ];
  cases.forEach(([lost, agreed, expected], i) => {
    it(`reproduces A.3, change of ${agreed} spreads losing ${lost * 100}%: passed/flagged by weeks 4, 8, 12 = ${expected.join(' ')}`, () => {
      const got = rates(agreed, lost, 700 + i);
      got.forEach((g, k) =>
        expect([k, g, withinNoise(g, expected[k], 3000, 4)]).toEqual([
          k,
          g,
          true,
        ]),
      );
    });
  });
});

describe('pressure', () => {
  it('leaves out weeks rated under 5 out of 10, so the test runs a week longer', () => {
    const week = (rating: number): PressureWeek => ({
      rating,
      pressured: Array(5).fill(2),
      plain: [Array(6).fill(2), Array(6).fill(2)],
    });
    expect(judgePressure([week(4), week(6), week(6), week(6)], 2, 0.6)).toBe(
      'running',
    );
    expect(
      judgePressure([week(4), week(6), week(6), week(6), week(7)], 2, 0.6),
    ).toBe('passed');
  });

  function rates(lost: number, seed: number): number[] {
    const rng = seededRng(seed);
    const runs = 3000;
    const at = { passed: [0, 0], flagged: [0, 0] };
    for (let r = 0; r < runs; r += 1) {
      const weeks: PressureWeek[] = [];
      for (let w = 1; w <= 8; w += 1) {
        weeks.push({
          rating: 7,
          pressured: visitBalls(rng, 2 - 2 * lost, 5, 0.6),
          plain: plain(rng, 2, 5, 6, 0.6),
        });
        if (w % 4 !== 0) continue;
        const v = judgePressure(weeks, 2, 0.6);
        if (v === 'passed' || v === 'flagged') {
          for (let k = w / 4 - 1; k < 2; k += 1) at[v][k] += 1;
          break;
        }
      }
    }
    return [
      (100 * at.passed[0]) / runs,
      (100 * at.flagged[0]) / runs,
      (100 * at.passed[1]) / runs,
      (100 * at.flagged[1]) / runs,
    ];
  }
  it('reproduces A.3, nothing lost: 88 / 5 at week 4, 95 / 5 by week 8', () => {
    rates(0, 801).forEach((g, k) =>
      expect([k, g, withinNoise(g, [88, 5, 95, 5][k], 3000, 4)]).toEqual([
        k,
        g,
        true,
      ]),
    );
  });
  it('reproduces A.3, half lost: 10 / 80 at week 4, 12 / 88 by week 8', () => {
    rates(0.5, 802).forEach((g, k) =>
      expect([k, g, withinNoise(g, [10, 80, 12, 88][k], 3000, 4)]).toEqual([
        k,
        g,
        true,
      ]),
    );
  });
});
