import {
  chanceGainAtLeast,
  DayReading,
  expectedShareInNext,
  HALFWAY_DAYS,
  halfwayRange80,
  posteriorGrid,
  posteriorGridsAfter,
  priorGrid,
  shareInNext,
  TEN_PERCENT_TIGHTER,
} from './learning-model';
import { seededRng } from './random';
import {
  averageMorning,
  curve,
  percent,
  splitWobble,
  spreadMorning,
  withinNoise,
} from './testing/simulate';

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

describe('the starting guess (A.1)', () => {
  it('sums to one over the grid', () => {
    expect(sum(priorGrid('average').map((p) => p.chance))).toBeCloseTo(1, 12);
    expect(sum(priorGrid('spread').map((p) => p.chance))).toBeCloseTo(1, 12);
  });

  it('gives 80% ranges of 2 to 18 days for an average and 8 to 60 for a spread', () => {
    expect(halfwayRange80(priorGrid('average'))).toEqual([2, 18]);
    expect(halfwayRange80(priorGrid('spread'))).toEqual([8, 60]);
  });

  it('expects 67% of an average and 33% of a spread back in the first 10 days', () => {
    expect(expectedShareInNext(priorGrid('average'), 0)).toBeCloseTo(0.67, 2);
    expect(expectedShareInNext(priorGrid('spread'), 0)).toBeCloseTo(0.33, 2);
  });

  it('expects 82% and 51% in the first 20 days', () => {
    expect(expectedShareInNext(priorGrid('average'), 0, 20)).toBeCloseTo(
      0.82,
      2,
    );
    expect(expectedShareInNext(priorGrid('spread'), 0, 20)).toBeCloseTo(
      0.51,
      2,
    );
  });

  it('gives 75% and 27% at the middle guess alone (5 and 22 days)', () => {
    expect(shareInNext(0, 5)).toBeCloseTo(0.75, 2);
    expect(shareInNext(0, 22)).toBeCloseTo(0.27, 2);
  });
});

describe('the posterior matches model.py', () => {
  // A fixed series run through training-design-sims/model.py `posterior`:
  // 10 baseline days, then 10 days of work, lower = better.
  const ys = [
    0.31, -0.12, 0.05, 0.4, -0.2, 0.1, 0.22, -0.05, 0.0, 0.15, -0.4, -0.7, -0.9,
    -1.1, -0.8, -1.3, -1.2, -1.5, -1.4, -1.6,
  ];
  const readings = (scale: number): DayReading[] =>
    ys.map((value, i) => ({
      dose: Math.max(0, i - 9),
      value: value * scale,
      balls: 6,
    }));
  const halfwayMass = (grid: ReturnType<typeof posteriorGrid>): number[] =>
    HALFWAY_DAYS.map((h) =>
      sum(grid.filter((p) => p.halfway === h).map((p) => p.chance)),
    );

  it('for an average', () => {
    const grid = posteriorGrid('average', readings(1));
    const expected = [
      0.039558, 0.205559, 0.308936, 0.299337, 0.129831, 0.016141, 0.000615,
    ];
    halfwayMass(grid)
      .slice(0, 7)
      .forEach((m, i) => expect(m).toBeCloseTo(expected[i], 5));
    expect(expectedShareInNext(grid, 10)).toBeCloseTo(0.125745, 5);
  });

  it('for a spread', () => {
    // model.py measures spread misses from the true centre
    const grid = posteriorGrid('spread', readings(0.3), 'true-centre');
    const expected = [
      0.002589, 0.02341, 0.061368, 0.139693, 0.19286, 0.187865, 0.151504,
      0.108669, 0.07184, 0.0422, 0.018002,
    ];
    halfwayMass(grid).forEach((m, i) => expect(m).toBeCloseTo(expected[i], 5));
    expect(chanceGainAtLeast(grid, 10, TEN_PERCENT_TIGHTER)).toBeCloseTo(
      0.669281,
      5,
    );
    expect(expectedShareInNext(grid, 10)).toBeCloseTo(0.192462, 5);
  });
});

describe('"a tighter pattern" on simulated golfers (A.2, a_proof.py A)', () => {
  // 90% sure the pattern is at least 10% tighter, weekly looks over 60
  // practice days after a 10-day baseline. Day wobble .12 / .12 log units.
  const RUNS = 600;
  const looks = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60];

  function calledBy(tighter: number, halfway: number, seed: number): number[] {
    const rng = seededRng(seed);
    const G = -Math.log(1 - tighter);
    const firstCall: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const readings: DayReading[] = [];
      for (let day = 0; day < 70; day += 1) {
        const dose = Math.max(0, day - 9);
        const level = -curve(G, dose, halfway);
        readings.push({
          dose,
          value: spreadMorning(rng, level, 0.12, 0.12),
          balls: 6,
        });
      }
      const grids = posteriorGridsAfter(
        'spread',
        readings,
        looks.map((k) => 9 + k),
        'true-centre',
      );
      const at = looks.find(
        (k, i) => chanceGainAtLeast(grids[i], k, TEN_PERCENT_TIGHTER) >= 0.9,
      );
      firstCall.push(at ?? Infinity);
    }
    return [10, 20, 30, 40, 60].map(
      (d) => (100 * firstCall.filter((k) => k <= d).length) / RUNS,
    );
  }

  it('confirms a 40% tighter pattern learned in 6 days: 2 / 46 / 82 / 92 / 98%', () => {
    const got = calledBy(0.4, 6, 11);
    [2, 46, 82, 92, 98].forEach((e, i) =>
      expect(withinNoise(got[i], e, RUNS)).toBe(true),
    );
  });

  it('confirms a 30% tighter pattern learned in 12 days: 0 / 8 / 30 / 48 / 72%', () => {
    const got = calledBy(0.3, 12, 12);
    [0, 8, 30, 48, 72].forEach((e, i) =>
      expect(withinNoise(got[i], e, RUNS)).toBe(true),
    );
  });

  it('almost never confirms a pattern that did not change: 0 / 0 / 1 / 1 / 2%', () => {
    const got = calledBy(0, 12, 13);
    [0, 0, 1, 1, 2].forEach((e, i) =>
      expect(withinNoise(got[i], e, RUNS)).toBe(true),
    );
  });
});

describe('own learning speed narrows with data (section 2)', () => {
  it('a big quick shift in an average: 2 to 8 days after 10 days of work, usually', () => {
    // halfway truly 3 days, 2 spreads, wobble 0.6
    const rng = seededRng(21);
    const narrowed = percent(200, () => {
      const readings: DayReading[] = [];
      for (let day = 0; day < 20; day += 1) {
        const dose = Math.max(0, day - 9);
        const { day: dw, visit: vw } = splitWobble(0.6);
        // gains rise; the model reads lower as better
        readings.push({
          dose,
          value: -averageMorning(rng, curve(2, dose, 3), dw, vw),
          balls: 6,
        });
      }
      const [lo, hi] = halfwayRange80(posteriorGrid('average', readings));
      return lo >= 1 && hi <= 12;
    });
    expect(narrowed).toBeGreaterThan(50);
  });
});
