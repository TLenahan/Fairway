import { ballNoiseVariance } from './learning-model';
import {
  advanceSlipWatch,
  agreedChange,
  gainOf,
  isStep4Look,
  isWeeklyLook,
  judgeCuePick,
  judgeStep1,
  judgeStep2,
  judgeStep3,
  judgeStep4,
  morningScore,
  spreadReading,
  NEW_SLIP_WATCH,
  SlipWatch,
  slipLookHits,
  step3Confidence,
  step3Window,
} from './proof';
import { normal, Rng, seededRng } from './random';
import {
  averageMorning,
  curve,
  percent,
  splitWobble,
  spreadMorning,
  withinNoise,
} from './testing/simulate';

/**
 * The design's step-3 and slip figures assume the wobble is known. The code
 * estimates it from the 10 reference mornings, as the hub must, which A.2
 * says lifts pass rates a little. Those tests allow 5 points instead of 3.
 */
const ESTIMATED_WOBBLE_FLOOR = 5;

const expectRates = (
  got: number[],
  expected: number[],
  runs: number,
  floor = 3,
): void => {
  got.forEach((g, i) => {
    if (!withinNoise(g, expected[i], runs, floor)) {
      throw new Error(
        `rate ${i}: got ${g.toFixed(1)}%, design says ${expected[i]}%`,
      );
    }
  });
};

describe('units: gain in spreads toward the target', () => {
  const scale = { baseline: 6, target: 2, spread: 2 }; // path 6° right → 2°
  it('measures progress toward the target, whichever side it lies', () => {
    expect(gainOf(scale, 6)).toBe(0);
    expect(gainOf(scale, 2)).toBe(2);
    expect(gainOf(scale, 7)).toBe(-0.5);
    expect(gainOf({ baseline: -1, target: 3, spread: 1 }, 1)).toBe(2);
  });
  it('states the agreed change in spreads', () => {
    expect(agreedChange(scale)).toBe(2);
  });
});

describe('counting (section 12)', () => {
  it('a morning score needs readings from two-thirds of its balls: 7 of 11, 7 of 10', () => {
    const six = [1, 2, 3, 4, 5, 6];
    expect(morningScore('average', six, 11)).toBeNull();
    expect(morningScore('average', [...six, 7], 11)).toEqual({
      value: 4,
      balls: 7,
    });
    expect(morningScore('average', six, 10)).toBeNull();
    expect(morningScore('average', [...six, 7], 10)).toEqual({
      value: 4,
      balls: 7,
    });
  });

  it('a spread morning is the log mean distance from its own average × √(n/(n−1))', () => {
    // mean 4, distances 3,2,1,0,1,2,3 → 12/7
    const values = [1, 2, 3, 4, 5, 6, 7];
    expect(morningScore('spread', values, 11)?.value).toBeCloseTo(
      Math.log((12 / 7) * Math.sqrt(7 / 6)),
      12,
    );
    expect(spreadReading(values)).toBeCloseTo(
      Math.log((12 / 7) * Math.sqrt(7 / 6)),
      12,
    );
  });

  it('leaves out a spread morning whose readings are all alike', () => {
    expect(morningScore('spread', Array(8).fill(3), 10)).toBeNull();
  });
  it('refuses a spread from fewer than 2 balls, or from balls that all match', () => {
    expect(() => spreadReading([1])).toThrow();
    expect(() => spreadReading([2, 2, 2])).toThrow();
  });

  it('its noise is 0.571/(n − 1.6), as r_small.py measured: .130 at 6 balls, .068 at 10, .060 at 11', () => {
    const rng = seededRng(505);
    for (const [n, expected] of [
      [6, 0.13],
      [10, 0.068],
      [11, 0.06],
    ]) {
      const xs = Array.from({ length: 40000 }, () =>
        spreadReading(Array.from({ length: n }, () => normal(rng))),
      );
      const m = xs.reduce((a, b) => a + b, 0) / xs.length;
      const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
      // 40,000 draws: SE of the variance about 1%
      expect(Math.abs(v - expected) / expected).toBeLessThan(0.05);
      expect(
        Math.abs(ballNoiseVariance('spread', n) - expected) / expected,
      ).toBeLessThan(0.05);
    }
  });
  it('weekly looks fall on practice days 5, 10, 15 …', () => {
    expect([4, 5, 9, 10, 15].map(isWeeklyLook)).toEqual([
      false,
      true,
      false,
      true,
      true,
    ]);
  });
  it('step 4 looks come 20 practice days after work stops, then every 20', () => {
    expect([10, 19, 20, 30, 40, 60].map(isStep4Look)).toEqual([
      false,
      false,
      true,
      false,
      true,
      true,
    ]);
  });
});

describe('step 1: can you do it with the cue?', () => {
  it('waits for 24 cued balls with a reading', () => {
    expect(judgeStep1(Array(23).fill(2), 2)).toEqual({
      status: 'running',
      counted: 23,
    });
  });
  it('passes when at least 12 of the 24 are past halfway', () => {
    const balls = [...Array(12).fill(1.1), ...Array(12).fill(0)];
    expect(judgeStep1(balls, 2)).toMatchObject({
      status: 'passed',
      pastHalfway: 12,
    });
    const short = [...Array(11).fill(1.1), ...Array(13).fill(0)];
    expect(judgeStep1(short, 2)).toMatchObject({
      status: 'failed',
      fellShort: true,
    });
  });
  it('tones the cue down when the 24 average more than one spread past the target', () => {
    expect(judgeStep1(Array(24).fill(3.1), 2)).toMatchObject({ tooFar: true });
    expect(judgeStep1(Array(24).fill(2.9), 2)).toMatchObject({ tooFar: false });
  });
  it('judges only the first 24 balls of a block', () => {
    const balls = [...Array(24).fill(0), ...Array(24).fill(2)];
    expect(judgeStep1(balls, 2).status).toBe('failed');
  });

  // r_fix.py 1): 2 days × 3 visits × 4 balls
  function passRate(
    agreed: number,
    there: number,
    wobble: number,
    seed: number,
  ): number {
    const rng = seededRng(seed);
    const { day, visit } = splitWobble(wobble);
    return percent(4000, () => {
      const balls: number[] = [];
      for (let d = 0; d < 2; d += 1) {
        const dayPart = day * normal(rng);
        for (let v = 0; v < 3; v += 1) {
          const visitPart = visit * normal(rng);
          for (let b = 0; b < 4; b += 1)
            balls.push(there * agreed + dayPart + visitPart + normal(rng));
        }
      }
      return judgeStep1(balls, agreed).status === 'passed';
    });
  }
  const shares = [1, 0.75, 0.5, 0.25, 0];
  it('reproduces A.2 for a change of 2 spreads, wobble 0.6: 99 / 90 / 55 / 16 / 2%', () => {
    expectRates(
      shares.map((t, i) => passRate(2, t, 0.6, 100 + i)),
      [99, 90, 55, 16, 2],
      4000,
    );
  });
  it('reproduces A.2 for a change of 1 spread, wobble 0.6: 90 / 76 / 55 / 33 / 15%', () => {
    expectRates(
      shares.map((t, i) => passRate(1, t, 0.6, 110 + i)),
      [90, 76, 55, 33, 15],
      4000,
    );
  });
  it('reproduces A.2 for a change of 2 spreads, wobble 1.0: 95 / 81 / 55 / 25 / 7%', () => {
    expectRates(
      shares.map((t, i) => passRate(2, t, 1.0, 120 + i)),
      [95, 81, 55, 25, 7],
      4000,
    );
  });
});

describe('step 2: does it turn up without the cue, the same day?', () => {
  it('passes when the average of the next 10 first balls is at least halfway', () => {
    expect(judgeStep2(Array(9).fill(2), 2)).toEqual({
      status: 'running',
      counted: 9,
    });
    expect(judgeStep2(Array(10).fill(1), 2)).toEqual({
      status: 'passed',
      average: 1,
    });
    expect(judgeStep2(Array(10).fill(0.99), 2).status).toBe('failed');
  });

  // r_fix.py 2): 2 first balls a day, each in its own visit, over 5 days
  function passRate(
    agreed: number,
    there: number,
    wobble: number,
    seed: number,
  ): number {
    const rng = seededRng(seed);
    const { day, visit } = splitWobble(wobble);
    return percent(4000, () => {
      const balls: number[] = [];
      for (let d = 0; d < 5; d += 1) {
        const dayPart = day * normal(rng);
        for (let v = 0; v < 2; v += 1)
          balls.push(
            there * agreed + dayPart + visit * normal(rng) + normal(rng),
          );
      }
      return judgeStep2(balls, agreed).status === 'passed';
    });
  }
  const shares = [1, 0.75, 0.5, 0.25, 0];
  it('reproduces A.2 for 2 spreads, wobble 0.6: 99 / 90 / 50 / 10 / 1%', () => {
    expectRates(
      shares.map((t, i) => passRate(2, t, 0.6, 200 + i)),
      [99, 90, 50, 10, 1],
      4000,
    );
  });
  it('reproduces A.2 for 1 spread, wobble 0.6: 90 / 74 / 50 / 26 / 10%', () => {
    expectRates(
      shares.map((t, i) => passRate(1, t, 0.6, 210 + i)),
      [90, 74, 50, 26, 10],
      4000,
    );
  });
});

/** 10 baseline mornings then 60 practice days, morning gains. */
function mornings(
  rng: Rng,
  agreed: number,
  kept: number,
  halfway: number,
  wobble: number,
  checkBalls = 5,
): number[] {
  const { day, visit } = splitWobble(wobble);
  const out: number[] = [];
  for (let d = 0; d < 70; d += 1) {
    const dose = Math.max(0, d - 9);
    out.push(
      averageMorning(
        rng,
        curve(kept * agreed, dose, halfway),
        day,
        visit,
        checkBalls,
      ),
    );
  }
  return out;
}

describe('step 3: is it there the next morning?', () => {
  it('uses the last 5 mornings for a change of two spreads or more, else the last 10', () => {
    expect(step3Window(2)).toBe(5);
    expect(step3Window(1.9)).toBe(10);
  });
  it('waits for a full window', () => {
    expect(
      judgeStep3(
        [2, 2, 2, 2],
        [0, 0.1, -0.1, 0, 0.2, -0.2, 0, 0.1, -0.1, 0],
        2,
      ),
    ).toEqual({
      status: 'waiting',
      mornings: 4,
    });
  });

  // r_steps.py A): weekly looks, % passed by practice day 10 / 15 / 20 / 30 / 40 / 60
  const RUNS = 3000;
  function passedBy(
    agreed: number,
    kept: number,
    halfway: number,
    wobble: number,
    seed: number,
    checkBalls = 5,
  ): number[] {
    const rng = seededRng(seed);
    const firstPass: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const series = mornings(rng, agreed, kept, halfway, wobble, checkBalls);
      const baseline = series.slice(0, 10);
      let at = Infinity;
      for (let k = 5; k <= 60 && at === Infinity; k += 5) {
        if (
          judgeStep3(series.slice(10, 10 + k), baseline, agreed).status ===
          'passed'
        )
          at = k;
      }
      firstPass.push(at);
    }
    return [10, 15, 20, 30, 40, 60].map(
      (d) => (100 * firstPass.filter((k) => k <= d).length) / RUNS,
    );
  }
  it('2 spreads, wobble 0.6, all kept, halfway in 3 days: 69 / 93 / 98 / 100 / 100 / 100%', () => {
    expectRates(
      passedBy(2, 1, 3, 0.6, 301),
      [69, 93, 98, 100, 100, 100],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('2 spreads, wobble 0.6, all kept, halfway in 8 days: 10 / 39 / 70 / 95 / 99 / 100%', () => {
    expectRates(
      passedBy(2, 1, 8, 0.6, 302),
      [10, 39, 70, 95, 99, 100],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('2 spreads, wobble 0.6, half kept: 4 / 11 / 18 / 28 / 37 / 48%', () => {
    expectRates(
      passedBy(2, 0.5, 3, 0.6, 303),
      [4, 11, 18, 28, 37, 48],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('2 spreads, wobble 0.6, nothing kept: 0% throughout', () => {
    expectRates(
      passedBy(2, 0, 3, 0.6, 304),
      [0, 0, 0, 0, 0, 0],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('1 spread, wobble 0.6, all kept, halfway in 3 days: 22 / 52 / 67 / 82 / 89 / 94%', () => {
    expectRates(
      passedBy(1, 1, 3, 0.6, 305),
      [22, 52, 67, 82, 89, 94],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('1 spread, wobble 0.6, nothing kept, wobble estimated: about 2.6% by day 60', () => {
    // A.2: estimating the wobble from the baseline lifts 1.8% to 2.6%
    expectRates(
      passedBy(1, 0, 3, 0.6, 306),
      [0, 0, 1, 1, 1, 2.6],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });

  // r_small.py: the small changes a target from your own good balls gives,
  // with the 10-ball check (11 morning balls). Under one spread, 95% sure.
  it('is 95% sure for a change under one spread, else 90%', () => {
    expect(step3Confidence(0.99)).toBe(0.95);
    expect(step3Confidence(1)).toBe(0.9);
  });
  it('half a spread, wobble 0.6, all kept, halfway in 3 days: 8 / 19 / 28 / 41 / 49 / 59%', () => {
    expectRates(
      passedBy(0.5, 1, 3, 0.6, 307, 10),
      [8, 19, 28, 41, 49, 59],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('half a spread, wobble 0.6, half kept: 3 / 5 / 8 / 12 / 16 / 22%', () => {
    expectRates(
      passedBy(0.5, 0.5, 3, 0.6, 308, 10),
      [3, 5, 8, 12, 16, 22],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('half a spread, wobble 0.6, nothing kept: 1 / 1 / 1 / 2 / 3 / 4%', () => {
    expectRates(
      passedBy(0.5, 0, 3, 0.6, 309, 10),
      [1, 1, 1, 2, 3, 4],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('one spread, wobble 0.6, 11 morning balls, all kept, halfway in 3 days: 23 / 54 / 71 / 85 / 91 / 95%', () => {
    expectRates(
      passedBy(1, 1, 3, 0.6, 310, 10),
      [23, 54, 71, 85, 91, 95],
      RUNS,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
});

describe('the slip rule', () => {
  it('judges a club off the morning on its last 4 checks when asked', () => {
    const atParking = [0, 0.1, -0.1, 0, 0.2, -0.2, 0, 0.1, -0.1, 0];
    // the last 4 checks slipped back 1.5 spreads, the 5th one before did not
    const recent = [0, -1.5, -1.5, -1.5, -1.5];
    expect(slipLookHits('average', recent, atParking, 4)).toBe(true);
    expect(slipLookHits('average', [0, 0, 0, 0, 0], atParking, 4)).toBe(false);
  });
  it('needs at least 2 reference mornings', () => {
    expect(() => slipLookHits('average', [0, 0, 0, 0, 0], [0])).toThrow();
  });
  it('needs a second hit at least a week (5 practice days) later, with no miss between', () => {
    let w: SlipWatch = NEW_SLIP_WATCH;
    w = advanceSlipWatch(w, 5, true);
    expect(w).toEqual({ flaggedOn: 5, slipped: false });
    w = advanceSlipWatch(w, 10, false);
    expect(w).toEqual(NEW_SLIP_WATCH);
    w = advanceSlipWatch(advanceSlipWatch(w, 15, true), 20, true);
    expect(w.slipped).toBe(true);
  });

  // c_rules.py C): looks every 5 practice days over 100 days after parking
  function calledWithin(
    kind: 'average' | 'spread',
    slipValue: number,
    tau: number,
    seed: number,
  ): number[] {
    const rng = seededRng(seed);
    const RUNS = 3000;
    const called: number[] = [];
    const sd = Math.sqrt(tau ** 2 + (kind === 'spread' ? 0.571 : 1) / 6);
    for (let run = 0; run < RUNS; run += 1) {
      const parking = Array.from({ length: 10 }, () => sd * normal(rng));
      // atParking's mean carries the right noise; the readings after carry the slip
      const after = Array.from(
        { length: 100 },
        () => sd * normal(rng) + (kind === 'spread' ? slipValue : -slipValue),
      );
      let watch = NEW_SLIP_WATCH;
      let at = Infinity;
      for (let d = 5; d <= 100 && at === Infinity; d += 5) {
        if (kind === 'average' ? d < 5 : d < 10) continue;
        watch = advanceSlipWatch(
          watch,
          d,
          slipLookHits(kind, after.slice(0, d), parking),
        );
        if (watch.slipped) at = d;
      }
      called.push(at);
    }
    const weeks = kind === 'average' ? [10, 20, 100] : [20, 40, 100];
    return weeks.map((d) => (100 * called.filter((k) => k <= d).length) / RUNS);
  }
  it('average, wobble 0.6: nothing 0 / 1 / 2%, one spread back 51 / 72 / 96% (2 / 4 / 20 weeks)', () => {
    expectRates(
      calledWithin('average', 0, 0.6, 401),
      [0, 1, 2],
      3000,
      ESTIMATED_WOBBLE_FLOOR,
    );
    expectRates(
      calledWithin('average', 1, 0.6, 402),
      [51, 72, 96],
      3000,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
  it('spread, day wobble 0.17: nothing 2 / 5 / 10%, 30% wider 37 / 58 / 77% (4 / 8 / 20 weeks)', () => {
    expectRates(
      calledWithin('spread', 0, 0.17, 403),
      [2, 5, 10],
      3000,
      ESTIMATED_WOBBLE_FLOOR,
    );
    expectRates(
      calledWithin('spread', 0.262, 0.17, 404),
      [37, 58, 77],
      3000,
      ESTIMATED_WOBBLE_FLOOR,
    );
  });
});

describe('step 4: does it last?', () => {
  const ref = [2.1, 1.9, 2.0, 2.2, 1.8, 2.0, 2.1, 1.9, 2.0, 2.0];
  it('passes when 90% sure less than half the change has been lost', () => {
    expect(judgeStep4([2.0, 1.9, 2.1, 1.8, 2.0], ref, 2, false)).toBe('passed');
  });
  it('is "can\'t tell yet" when the loss could be half or more', () => {
    expect(judgeStep4([1.0, 1.1, 0.9, 1.0, 1.2], ref, 2, false)).toBe(
      'cant-tell',
    );
  });
  it('fails when the slip rule has fired', () => {
    expect(judgeStep4([2.0, 2.0, 2.0, 2.0, 2.0], ref, 2, true)).toBe('failed');
  });
});

describe('the quick cue pick', () => {
  it('runs until each cue has 12 cued balls', () => {
    const three = [
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [1, 1, 1],
    ];
    expect(judgeCuePick([three, three], 2, 0.4).status).toBe('running');
  });

  // r_steps.py E): 3 visits × 4 balls per cue, alternate visits
  function outcome(diff: number, seed: number): [number, number, number] {
    const rng = seededRng(seed);
    const { visit } = splitWobble(0.6);
    const RUNS = 4000;
    let better = 0;
    let worse = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const visits = (centre: number): number[][] =>
        Array.from({ length: 3 }, () => {
          const v = visit * normal(rng);
          return Array.from({ length: 4 }, () => centre + v + normal(rng));
        });
      // agreed 3: both cues fall short, cue 0 by `diff` spreads less
      const verdict = judgeCuePick([visits(diff), visits(0)], 3, visit);
      if (verdict.status === 'picked' && verdict.cue === 0) better += 1;
      if (verdict.status === 'picked' && verdict.cue === 1) worse += 1;
    }
    return [
      (100 * better) / RUNS,
      (100 * worse) / RUNS,
      (100 * (RUNS - better - worse)) / RUNS,
    ];
  }
  it('no real difference: picks either 20 / 20%, leaves it to you 60%', () => {
    expectRates(outcome(0, 501), [20, 20, 60], 4000);
  });
  it('half a spread better: 54 / 4 / 43%', () => {
    expectRates(outcome(0.5, 502), [54, 4, 43], 4000);
  });
  it('one spread better: 85 / 0 / 15%', () => {
    expectRates(outcome(1, 503), [85, 0, 15], 4000);
  });
});

describe('spread readings (A.1)', () => {
  it('simulated morning log-spreads centre on the level', () => {
    const rng = seededRng(9);
    const xs = Array.from({ length: 4000 }, () =>
      spreadMorning(rng, -0.2, 0, 0),
    );
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(m).toBeGreaterThan(-0.3);
    expect(m).toBeLessThan(-0.1);
  });
});
