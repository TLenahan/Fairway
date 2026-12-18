import {
  drawTargets,
  EXPERIMENT_DEFAULTS,
  experimentVerdict,
  practiceShowAfter,
  QUESTIONS,
  signFlipP,
  targetScore,
} from './experiment';
import { normal, Rng, seededRng } from './random';

const YD = 0.9144;
const WEDGES = [
  { clubId: '52', fullCarryM: 95 * YD },
  { clubId: '56', fullCarryM: 80 * YD },
  { clubId: '60', fullCarryM: 68 * YD },
];

describe('the day’s wedge targets (§5)', () => {
  it('two different wedges, at least 15 yd apart, between the 20 yd floor and each full carry', () => {
    const rng = seededRng(3);
    for (let i = 0; i < 500; i += 1) {
      const pair = drawTargets(rng, WEDGES, []);
      if (!pair) throw new Error('no pair');
      const [one, two] = pair;
      expect(one.clubId).not.toBe(two.clubId);
      expect(Math.abs(one.carryM - two.carryM)).toBeGreaterThanOrEqual(
        15 * YD - 1e-9,
      );
      for (const t of pair) {
        const full = WEDGES.find((w) => w.clubId === t.clubId)?.fullCarryM ?? 0;
        expect(t.carryM).toBeGreaterThanOrEqual(20 * YD - 1e-9);
        expect(t.carryM).toBeLessThanOrEqual(full + 1e-9);
      }
      expect([one.slot, two.slot]).toEqual([1, 2]);
      expect(new Set([one.option, two.option])).toEqual(new Set(['A', 'B']));
    }
  });

  it('keeps 5 yd clear of anything used on that wedge lately', () => {
    const used = [
      { clubId: '52', carryM: 50 * YD },
      { clubId: '56', carryM: 40 * YD },
    ];
    const rng = seededRng(5);
    for (let i = 0; i < 500; i += 1) {
      for (const t of drawTargets(rng, WEDGES, used) ?? []) {
        for (const u of used.filter((x) => x.clubId === t.clubId)) {
          expect(Math.abs(t.carryM - u.carryM)).toBeGreaterThanOrEqual(
            5 * YD - 1e-9,
          );
        }
      }
    }
  });

  it('flips a fair coin for the option and for which goes first', () => {
    const rng = seededRng(11);
    let aFirst = 0;
    let longerFirst = 0;
    const runs = 4000;
    for (let i = 0; i < runs; i += 1) {
      const pair = drawTargets(rng, WEDGES, []);
      if (!pair) throw new Error('no pair');
      if (pair[0].option === 'A') aFirst += 1;
      if (pair[0].carryM > pair[1].carryM) longerFirst += 1;
    }
    expect(aFirst / runs).toBeCloseTo(0.5, 1);
    expect(longerFirst / runs).toBeCloseTo(0.5, 1);
  });

  it('draws nothing when the wedges leave no room', () => {
    const short = [
      { clubId: '56', fullCarryM: 30 * YD },
      { clubId: '60', fullCarryM: 28 * YD },
    ];
    expect(drawTargets(seededRng(1), short, [])).toBeNull();
    expect(drawTargets(seededRng(1), [WEDGES[0]], [])).toBeNull();
  });
});

describe('scoring and the verdict (A.5)', () => {
  it('scores a target by the log of its test balls’ mean error as a share of it', () => {
    expect(targetScore([45, 55], 50)).toBeCloseTo(Math.log(0.1), 10);
    // dead on: floored at half a percent, never minus infinity
    expect(targetScore([50, 50], 50)).toBeCloseTo(Math.log(0.005), 10);
  });

  it('the sign-flip test is exact for up to 20 pairs', () => {
    expect(signFlipP([1, 1, 1])).toBeCloseTo(2 / 8, 12);
    expect(signFlipP([1, -1])).toBe(1);
    expect(signFlipP(Array(10).fill(0.3))).toBeCloseTo(2 / 1024, 12);
  });

  /** One run of a question: 20 pairs, 2 cold test balls per target. Noise
      as A.5: ball to ball, 0.12 a visit, 0.15 target difficulty, 6% of balls
      2.2 times as wild; B's error smaller by `red`. */
  function verdictRates(red: number, seed: number) {
    const rng: Rng = seededRng(seed);
    const k = 2;
    const score = (): number => {
      let sum = 0;
      for (let b = 0; b < k; b += 1) {
        sum += Math.abs(normal(rng)) * (rng() < 0.06 ? 2.2 : 1);
      }
      return Math.log(sum / k) + Math.hypot(0.12, 0.15) * normal(rng);
    };
    const d = -Math.log(1 - red);
    const counts = { right: 0, leanRight: 0, none: 0, leanWrong: 0, wrong: 0 };
    const runs = 1500;
    for (let r = 0; r < runs; r += 1) {
      const diffs = Array.from({ length: 20 }, () => score() - (score() - d));
      const v = experimentVerdict(diffs, k, { rng, count: 1000 });
      const toB = v.option === 'B';
      if (v.kind === 'better')
        counts[toB || red === 0 ? 'right' : 'wrong'] += 1;
      else if (v.kind === 'leaning')
        counts[toB || red === 0 ? 'leanRight' : 'leanWrong'] += 1;
      else counts.none += 1;
    }
    const pct = (x: number): number => (100 * x) / runs;
    return {
      right: pct(counts.right),
      leanRight: pct(counts.leanRight),
      none: pct(counts.none),
      wrong: pct(counts.wrong),
    };
  }

  // The design's table (section 5; h4_verdict.py, 20 pairs, 2 test balls)
  it('no real difference: 5% "better" either way, 74% no clear difference', () => {
    const r = verdictRates(0, 21);
    expect(Math.abs(r.right - 5)).toBeLessThan(2.5);
    expect(Math.abs(r.leanRight - 20)).toBeLessThan(4);
    expect(Math.abs(r.none - 74)).toBeLessThan(4);
  });

  it('a 20% real difference: 17% better, 29% leaning, 53% no clear difference', () => {
    const r = verdictRates(0.2, 22);
    expect(Math.abs(r.right - 17)).toBeLessThan(4);
    expect(Math.abs(r.leanRight - 29)).toBeLessThan(4.5);
    expect(Math.abs(r.none - 53)).toBeLessThan(4.5);
  });

  it('a 30% real difference: 35% better, 34% leaning, 31% no clear difference, none wrong', () => {
    const r = verdictRates(0.3, 23);
    expect(Math.abs(r.right - 35)).toBeLessThan(4.5);
    expect(Math.abs(r.leanRight - 34)).toBeLessThan(4.5);
    expect(Math.abs(r.none - 31)).toBeLessThan(4.5);
    expect(r.wrong).toBeLessThan(1);
  });
});

describe('the questions', () => {
  it('runs question 1 first: numbers after every ball (A) or after the last (B)', () => {
    expect(QUESTIONS[0]).toMatchObject({ number: 1, built: true });
    expect(practiceShowAfter(1, 'A')).toBe('ball');
    expect(practiceShowAfter(1, 'B')).toBe('visit');
    expect(practiceShowAfter(null, null)).toBe('visit');
    expect(EXPERIMENT_DEFAULTS.pairs).toBe(20);
  });
});
