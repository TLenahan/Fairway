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
    const { warmedBy } = warmUpCurve(vs, { better: 'higher' });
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
    const result = warmUpCurve(visits, { better: 'higher' });
    // spread of balls 6-10 per visit: sd of [-1, 1, -1, 1, 0] = 1
    expect(result.balls[0].gap).toBeCloseTo(2, 6);
    expect(result.balls[1].gap).toBeCloseTo(0, 6);
    expect(result.warmedBy).toBe(2);
    // a number where lower is better flips the sign
    const strike = warmUpCurve(visits, { better: 'lower' });
    expect(strike.balls[0].gap).toBeCloseTo(-2, 6);
    expect(strike.warmedBy).toBe(1);
  });

  it('gives no answer before 10 visits', () => {
    const rng = seededRng(1);
    const visits = Array.from({ length: 9 }, () => visit(rng, () => 0, IRON));
    expect(warmUpCurve(visits, { better: 'higher' })).toEqual({
      balls: [],
      fit: null,
      warmedBy: null,
      enough: false,
    });
  });

  it('says "not by ball 5" when ball 5 is still clearly short', () => {
    const visits = Array.from({ length: 10 }, (): WarmUpVisit => ({
      clubId: '7i',
      readings: [...[96, 96, 96, 96, 96], ...[99, 101, 99, 101, 100]],
    }));
    expect(warmUpCurve(visits, { better: 'higher' }).warmedBy).toBeNull();
  });

  it('skips balls without a reading', () => {
    const visits = Array.from({ length: 10 }, (): WarmUpVisit => ({
      clubId: '7i',
      readings: [null, 98, ...[100, 100, 100], ...[99, 101, 99, 101, 100]],
    }));
    const result = warmUpCurve(visits, { better: 'higher' });
    expect(result.balls.map((b) => b.ball)).toEqual([2, 3, 4, 5]);
    expect(result.warmedBy).toBe(3);
  });

  // Simulated: 20 cold visits (7-iron and driver checks over 10 days), ball
  // noise 1 spread, day wobble 0.5 spread.
  // Simulated runs gave ball 4 in 46% and balls 3 to 5 in 90%; with no
  // warm-up, ball 1 in 81%.
  it('finds a warm-up that halves each ball (1.5 spreads at ball 1): ball 4 most often, within a ball nearly always', () => {
    const r = rates(halving(1.5, 1), 20, 7);
    // true answer: gaps 1.5, .75, .38, .19 → warmed by ball 4
    expect(r.get(4) ?? 0).toBeGreaterThanOrEqual(40);
    expect(
      (r.get(3) ?? 0) + (r.get(4) ?? 0) + (r.get(5) ?? 0),
    ).toBeGreaterThanOrEqual(85);
  });

  it('with no warm-up at all, mostly says ball 1', () => {
    const r = rates(() => 0, 20, 8);
    expect(r.get(1) ?? 0).toBeGreaterThanOrEqual(75);
    expect((r.get(1) ?? 0) + (r.get(2) ?? 0)).toBeGreaterThanOrEqual(90);
  });
});
