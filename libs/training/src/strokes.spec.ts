import { normal, seededRng } from './random';
import { approachLost, patternLoss, teeLost } from './strokes';

/* s_value.py: shots drawn around the flag, distance spread a share of the
   distance and direction spread in degrees, on the made-up hole, aim 0. */
function cost(holeYd: number, distPct: number, dirDeg: number): number {
  const rng = seededRng(8);
  const n = 60000;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const carry = holeYd * (1 + (distPct / 100) * normal(rng));
    const ang = (dirDeg * normal(rng) * Math.PI) / 180;
    total += approachLost(
      { downYd: carry * Math.cos(ang), offlineYd: carry * Math.sin(ang) },
      holeYd,
    );
  }
  return total / n;
}

describe('strokes lost on the made-up hole (§3, s_value.out)', () => {
  it.each([
    [100, 6, 4, 0.117],
    [150, 8, 6, 0.385],
    [150, 12, 8, 0.568],
    [180, 10, 6, 0.404],
  ])(
    '%i yd, distance spread %i%%, direction %i°: about %f a shot',
    (hole, dist, dir, expected) => {
      expect(cost(hole, dist, dir)).toBeCloseTo(expected, 2);
    },
  );

  it('one degree less direction spread at 150 yd saves about 0.055 a shot', () => {
    expect(cost(150, 8, 6) - cost(150, 8, 5)).toBeCloseTo(0.055, 2);
  });

  it('a ball on the flag loses less than tour; one 40 yards offline more', () => {
    expect(
      approachLost({ downYd: 150 / 1.03, offlineYd: 0 }, 150),
    ).toBeLessThan(0);
    expect(
      approachLost({ downYd: 150 / 1.03, offlineYd: 40 }, 150),
    ).toBeGreaterThan(0.5);
  });

  it('a drive in the fairway at 280 loses less than one in the rough', () => {
    expect(teeLost({ downYd: 280, offlineYd: 5 })).toBeLessThan(
      teeLost({ downYd: 280, offlineYd: 25 }),
    );
    expect(teeLost({ downYd: 280, offlineYd: 5 })).toBeLessThan(0);
  });

  it('a pattern that misses right is aimed left', () => {
    const balls = Array.from({ length: 30 }, (_, i) => ({
      downYd: 150,
      offlineYd: 10 + (i % 5) - 2,
    }));
    expect(patternLoss(balls, 'approach').aimYd).toBeLessThan(0);
  });
});
