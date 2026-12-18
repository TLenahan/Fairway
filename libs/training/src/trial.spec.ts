import { normal, seededRng } from './random';
import { withinNoise } from './testing/simulate';
import { judgeTrial, TrialData } from './trial';

const flat = (n: number, v: number): number[] => Array(n).fill(v);
const noisy = (n: number, v: number): number[] =>
  Array.from({ length: n }, (_, i) => v + (i % 2 === 0 ? 0.1 : -0.1));

describe('big-change trial gates', () => {
  const base = {
    agreed: 2,
    baselineMoveGains: noisy(10, 0),
    baselineMissReadings: noisy(10, 0),
  };

  it('judges nothing before day 10', () => {
    const data: TrialData = {
      ...base,
      moveGains: flat(9, 0),
      missReadings: flat(9, 5),
    };
    expect(judgeTrial(data)).toEqual({ status: 'running', day: 9 });
  });
  it('stops at day 10 when 80% sure less than 40% of the move is there', () => {
    const data: TrialData = {
      ...base,
      moveGains: noisy(10, 0.1),
      missReadings: noisy(10, 0),
    };
    expect(judgeTrial(data)).toMatchObject({ status: 'stopped', day: 10 });
  });
  it('judges no results before day 20, even when the shots are much worse', () => {
    const data: TrialData = {
      ...base,
      moveGains: noisy(15, 2),
      missReadings: noisy(15, 3),
    };
    expect(judgeTrial(data)).toEqual({ status: 'running', day: 15 });
  });
  it('extends 10 days at day 20 when 80% sure the shots are worse, then sends it back if still worse', () => {
    const worse: TrialData = {
      ...base,
      moveGains: noisy(20, 2),
      missReadings: noisy(20, 1),
    };
    expect(judgeTrial(worse).status).toBe('extended');
    const still: TrialData = {
      ...base,
      moveGains: noisy(30, 2),
      missReadings: noisy(30, 1),
    };
    expect(judgeTrial(still).status).toBe('sent-back');
    const recovered: TrialData = {
      ...base,
      moveGains: noisy(30, 2),
      missReadings: [...noisy(20, 1), ...noisy(10, 0)],
    };
    expect(judgeTrial(recovered).status).toBe('kept');
  });
  it('a day with no reading delays a gate a day; it never judges on fewer mornings', () => {
    // day 7 without the sensor: mornings 6 and 8-10 are only 4 readings
    const short: TrialData = {
      ...base,
      moveGains: [...noisy(6, 0), null, ...noisy(3, 0.1)],
      missReadings: noisy(10, 0),
    };
    expect(judgeTrial(short)).toEqual({ status: 'running', day: 10 });
    // day 11 brings the fifth: the gate is judged then
    const next: TrialData = {
      ...short,
      moveGains: [...short.moveGains, 0.1],
      missReadings: noisy(11, 0),
    };
    expect(judgeTrial(next)).toMatchObject({ status: 'stopped', day: 10 });
  });
  it('a trial with no readings on days 16 to 20 is never kept on them', () => {
    const data: TrialData = {
      ...base,
      moveGains: [...noisy(15, 2), null, null, null, null, null],
      missReadings: [...noisy(15, 0), null, null, null, null, null],
    };
    expect(judgeTrial(data)).toEqual({ status: 'running', day: 20 });
  });
  it('a delayed gate never shares a morning with the next one', () => {
    // no miss reading on day 18: gate 2 uses days 16, 17, 19, 20, 21, so the
    // extension starts at day 22 and needs 10 readings: running until day 31
    const miss: (number | null)[] = [...noisy(17, 1), null, ...noisy(12, 1)];
    const data: TrialData = {
      ...base,
      moveGains: noisy(30, 2),
      missReadings: miss,
    };
    expect(judgeTrial(data).status).toBe('extended');
    expect(
      judgeTrial({
        ...data,
        moveGains: noisy(31, 2),
        missReadings: [...miss, 1],
      }).status,
    ).toBe('sent-back');
  });
  it('the day-20 move stop does not wait for the miss readings', () => {
    const data: TrialData = {
      ...base,
      moveGains: [...noisy(10, 2), ...noisy(10, 0.3)],
      missReadings: [...noisy(15, 0), null, null, null, null, null],
    };
    expect(judgeTrial(data)).toMatchObject({ status: 'stopped', day: 20 });
  });
  it('needs one slot per practice day for the move and the miss', () => {
    expect(() =>
      judgeTrial({
        ...base,
        moveGains: noisy(10, 2),
        missReadings: noisy(9, 0),
      }),
    ).toThrow();
  });
  it('keeps the change at day 20 when the shots are not clearly worse', () => {
    const data: TrialData = {
      ...base,
      moveGains: noisy(20, 2),
      missReadings: noisy(20, 0),
    };
    expect(judgeTrial(data)).toEqual({ status: 'kept' });
  });

  // r_steps.py D), first column: move halfway in 3 days, shots back halfway in 6
  function simulate(
    moves: number,
    end: number,
    seed: number,
  ): Record<string, number> {
    const rng = seededRng(seed);
    const runs = 3000;
    const counts: Record<string, number> = {
      stop10: 0,
      stop20: 0,
      back: 0,
      kept: 0,
    };
    const vp = 0.6 ** 2 + 1 / 6;
    const vo = 0.17 ** 2 + 0.571 / 6;
    const dip = 0.35;
    for (let r = 0; r < runs; r += 1) {
      const moveGains: number[] = [];
      const missReadings: number[] = [];
      for (let d = 1; d <= 30; d += 1) {
        const proc = moves * (1 - 0.5 ** (d / 3));
        const out = moves ? end + (dip - end) * 0.5 ** (d / 6) : dip * 0.6;
        moveGains.push(proc + Math.sqrt(vp) * normal(rng));
        missReadings.push(out + Math.sqrt(vo) * normal(rng));
      }
      const data: TrialData = {
        agreed: 2,
        baselineMoveGains: Array.from(
          { length: 10 },
          () => Math.sqrt(vp) * normal(rng),
        ),
        baselineMissReadings: Array.from(
          { length: 10 },
          () => Math.sqrt(vo) * normal(rng),
        ),
        moveGains: [],
        missReadings: [],
      };
      let verdict = judgeTrial(data);
      for (let d = 10; d <= 30; d += 10) {
        verdict = judgeTrial({
          ...data,
          moveGains: moveGains.slice(0, d),
          missReadings: missReadings.slice(0, d),
        });
        if (verdict.status !== 'running' && verdict.status !== 'extended')
          break;
      }
      if (verdict.status === 'stopped')
        counts[verdict.day === 10 ? 'stop10' : 'stop20'] += 1;
      if (verdict.status === 'sent-back') counts.back += 1;
      if (verdict.status === 'kept') counts.kept += 1;
    }
    for (const k of Object.keys(counts)) counts[k] = (100 * counts[k]) / runs;
    return counts;
  }
  const rows: [string, number, number, number[]][] = [
    ['shots end 25% tighter', 2, -0.29, [0, 0, 0, 100]],
    ['shots end the same', 2, 0, [0, 0, 11, 89]],
    ['shots end 20% wider', 2, 0.18, [0, 0, 43, 57]],
    ['shots end 35% wider', 2, 0.3, [0, 0, 70, 30]],
    ['the move does not happen', 0, 0, [88, 12, 0, 0]],
    ['a third of the move happens', 0.7, 0, [39, 33, 3, 26]],
  ];
  rows.forEach(([name, moves, end, expected], i) => {
    it(`reproduces A.3 when ${name}: ${expected.join(' / ')}%`, () => {
      const got = simulate(moves, end, 600 + i);
      // the design knows the wobble; the code estimates it from 10 baseline mornings
      [got.stop10, got.stop20, got.back, got.kept].forEach((g, k) =>
        expect([g, withinNoise(g, expected[k], 3000, 5)]).toEqual([g, true]),
      );
    });
  });
});
