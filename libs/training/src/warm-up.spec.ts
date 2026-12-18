import { normal, Rng, seededRng } from './random';
import { warmUpCurve, WarmUpVisit } from './warm-up';

/** A 10-ball cold visit: ball k is `gap(k)` spreads short, on a day's own level. */
function visit(
  rng: Rng,
  gap: (ball: number) => number,
  club: { id: string; level: number; spread: number },
): WarmUpVisit {
  const day = 0.5 * normal(rng);
  return {
    clubId: club.id,
    readings: Array.from(
      { length: 10 },
      (_, i) => club.level + club.spread * (day - gap(i + 1) + normal(rng)),
    ),
  };
}

const IRON = { id: '7i', level: 75, spread: 1.2 };
const DRIVER = { id: 'dr', level: 98, spread: 2.5 };

const halving =
  (first: number, halfway: number) =>
  (ball: number): number =>
    first * 0.5 ** ((ball - 1) / halfway);

function rates(
  gap: (ball: number) => number,
  visits: number,
  seed: number,
): Map<number | null, number> {
  const rng = seededRng(seed);
  const counts = new Map<number | null, number>();
  const runs = 2000;
  for (let r = 0; r < runs; r += 1) {
    // the day's 7-iron and driver checks, in their own units
    const vs = Array.from({ length: visits }, (_, i) =>
      visit(rng, gap, i % 2 === 0 ? IRON : DRIVER),
    );
    const { warmedBy } = warmUpCurve(vs, { kind: { level: 'higher' } });
    counts.set(warmedBy, (counts.get(warmedBy) ?? 0) + 1);
  }
  for (const [k, n] of counts) counts.set(k, Math.round((100 * n) / runs));
  return counts;
}

describe('how many balls it takes to warm up', () => {
  it('measures each early ball against its own visit, in spreads, worse = positive', () => {
    // two visits on different days; ball 1 is 2 short of balls 6-10 both times
    const v = (level: number): WarmUpVisit => ({
      clubId: '7i',
      readings: [
        level - 2,
        level,
        level,
        level,
        level,
        level - 1,
        level + 1,
        level - 1,
        level + 1,
        level,
      ],
    });
    const visits = Array.from({ length: 10 }, (_, i) => v(90 + i * 3));
    const result = warmUpCurve(visits, { kind: { level: 'higher' } });
    // spread of balls 6-10 per visit: sd of [-1, 1, -1, 1, 0] = 1
    expect(result.balls[0].gap).toBeCloseTo(2, 6);
    expect(result.balls[1].gap).toBeCloseTo(0, 6);
    expect(result.warmedBy).toBe(2);
    // a number where lower is better flips the sign
    const strike = warmUpCurve(visits, { kind: { level: 'lower' } });
    expect(strike.balls[0].gap).toBeCloseTo(-2, 6);
    expect(strike.warmedBy).toBe(1);
  });

  it('gives no answer before 10 visits', () => {
    const rng = seededRng(1);
    const visits = Array.from({ length: 9 }, () => visit(rng, () => 0, IRON));
    expect(warmUpCurve(visits, { kind: { level: 'higher' } })).toEqual({
      balls: [],
      warmedBy: null,
      enough: false,
    });
  });

  it('says "not by ball 5" when ball 5 is still clearly short', () => {
    const visits = Array.from({ length: 10 }, (): WarmUpVisit => ({
      clubId: '7i',
      readings: [...[96, 96, 96, 96, 96], ...[99, 101, 99, 101, 100]],
    }));
    expect(
      warmUpCurve(visits, { kind: { level: 'higher' } }).warmedBy,
    ).toBeNull();
  });

  it('skips balls without a reading', () => {
    const visits = Array.from({ length: 10 }, (): WarmUpVisit => ({
      clubId: '7i',
      readings: [null, 98, ...[100, 100, 100], ...[99, 101, 99, 101, 100]],
    }));
    const result = warmUpCurve(visits, { kind: { level: 'higher' } });
    expect(result.balls.map((b) => b.ball)).toEqual([2, 3, 4, 5]);
    expect(result.warmedBy).toBe(3);
  });

  // Simulated: 20 cold visits (7-iron and driver checks over 10 days), ball
  // noise 1 spread, day wobble 0.5 spread.
  // Simulated 2000 times each (seeded). The rates seen: a sharp warm-up
  // (2 and 1 spreads short, then normal; true answer ball 3) 81% ball 3; a
  // halving one (true answer ball 4) 36% ball 4, 84% balls 3 to 5; no
  // warm-up 79% ball 1; a slow one still short at ball 5 76% "not by ball
  // 5" or ball 5.
  it('a sharp warm-up: ball 3 most of the time', () => {
    const r = rates((b) => (b === 1 ? 2 : b === 2 ? 1 : 0), 20, 9);
    expect(r.get(3) ?? 0).toBeGreaterThanOrEqual(75);
  });

  it('a warm-up that halves each ball (1.5 spreads at ball 1): within a ball of ball 4 most of the time', () => {
    const r = rates(halving(1.5, 1), 20, 7);
    expect(r.get(4) ?? 0).toBeGreaterThanOrEqual(30);
    expect(
      (r.get(3) ?? 0) + (r.get(4) ?? 0) + (r.get(5) ?? 0),
    ).toBeGreaterThanOrEqual(80);
  });

  it('no warm-up at all: mostly ball 1', () => {
    const r = rates(() => 0, 20, 8);
    expect(r.get(1) ?? 0).toBeGreaterThanOrEqual(75);
  });

  it('a slow warm-up still short at ball 5: mostly "not by ball 5" or ball 5', () => {
    const r = rates(halving(1.5, 2), 20, 10);
    expect((r.get(null) ?? 0) + (r.get(5) ?? 0)).toBeGreaterThanOrEqual(70);
  });

  describe('start line: scatter, not a level', () => {
    // each ball starts `wide(k)` times as scattered as a warmed-up ball
    function scatterRates(
      wide: (ball: number) => number,
      seed: number,
    ): Map<number | null, number> {
      const rng = seededRng(seed);
      const counts = new Map<number | null, number>();
      const runs = 2000;
      for (let r = 0; r < runs; r += 1) {
        const vs: WarmUpVisit[] = Array.from({ length: 20 }, (_, i) => {
          const aim = 0.8 * normal(rng); // the day's own line
          const spread = i % 2 === 0 ? 1.5 : 2.5;
          return {
            clubId: i % 2 === 0 ? '7i' : 'dr',
            readings: Array.from(
              { length: 10 },
              (_, b) => aim + spread * wide(b + 1) * normal(rng),
            ),
          };
        });
        const { warmedBy } = warmUpCurve(vs, { kind: 'scatter' });
        counts.set(warmedBy, (counts.get(warmedBy) ?? 0) + 1);
      }
      for (const [k, n] of counts) counts.set(k, Math.round((100 * n) / runs));
      return counts;
    }

    it('reads no warm-up as warmed up from ball 1', () => {
      // a miss measured from an average it is not part of is bigger;
      // the scale takes that out
      expect(scatterRates(() => 1, 31).get(1) ?? 0).toBeGreaterThanOrEqual(75);
    });

    it('finds two wild balls, then normal, at ball 3', () => {
      const r = scatterRates((b) => (b <= 2 ? 2 : 1), 37);
      expect(r.get(3) ?? 0).toBeGreaterThanOrEqual(75);
    });

    it('gives the gap as how much wider than normal, a quarter = 0.25', () => {
      const vs: WarmUpVisit[] = Array.from({ length: 10 }, (_, i) => ({
        clubId: '7i',
        // balls 6-10 spread 1 around 0, ball 1 always 3 off, either side
        readings: [i % 2 ? 3 : -3, 0, 0, 0, 0, -1.5, -0.75, 0, 0.75, 1.5],
      }));
      const { balls } = warmUpCurve(vs, { kind: 'scatter' });
      const spread = Math.sqrt((1.5 ** 2 * 2 + 0.75 ** 2 * 2) / 4);
      const expected = 3 / (spread * Math.sqrt(1 + 1 / 5)) - 1;
      expect(balls[0].gap).toBeCloseTo(expected, 6);
      expect(balls[1].gap).toBe(-1); // dead on the line: no miss at all
    });
  });
});
