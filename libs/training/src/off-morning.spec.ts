import { judgeOffMorning, CheckSpeeds } from './off-morning';

const check = (
  club: (number | null)[],
  ball?: (number | null)[],
): CheckSpeeds => ({
  club,
  ball: ball ?? club.map((c) => (c === null ? null : c * 1.4)),
});

// ten earlier checks around 40 m/s, ball-to-ball spread about 0.5 m/s, each
// check's average moving a little from day to day
const previous = Array.from({ length: 10 }, (_, d) =>
  check(
    Array.from(
      { length: 10 },
      (_, b) => 40 + ((d % 3) - 1) * 0.15 + (b % 2 ? 0.5 : -0.5),
    ),
  ),
);

describe('off mornings (§12, 18 December)', () => {
  it('a usual morning is not off', () => {
    const today = check(
      Array.from({ length: 10 }, (_, b) => 40 + (b % 2 ? 0.5 : -0.5)),
    );
    expect(judgeOffMorning(today, previous)?.off).toBe(false);
  });

  it('marks a morning off when club speed sits well below the last 10 checks, and says by how much', () => {
    const today = check(
      Array.from({ length: 10 }, (_, b) => 38.5 + (b % 2 ? 0.5 : -0.5)),
    );
    const read = judgeOffMorning(today, previous);
    expect(read?.off).toBe(true);
    expect(read?.measure).toBe('club');
    // the earlier checks average 39.985
    expect(read?.dropMs).toBeCloseTo(1.485, 5);
  });

  it('a small drop inside the wobble is not off', () => {
    const today = check(
      Array.from({ length: 10 }, (_, b) => 39.7 + (b % 2 ? 0.5 : -0.5)),
    );
    expect(judgeOffMorning(today, previous)?.off).toBe(false);
  });

  it('a faster morning is never off', () => {
    const today = check(
      Array.from({ length: 10 }, (_, b) => 43 + (b % 2 ? 0.5 : -0.5)),
    );
    expect(judgeOffMorning(today, previous)?.off).toBe(false);
  });

  it('ball speed stands in when the stickers read fewer than 7 balls', () => {
    const club = [38, 38, null, null, null, null, null, null, 38, 38];
    const ball = Array.from(
      { length: 10 },
      (_, b) => 40 * 1.4 + (b % 2 ? 0.7 : -0.7),
    );
    const read = judgeOffMorning(check(club, ball), previous);
    expect(read?.measure).toBe('ball');
    expect(read?.off).toBe(false);
  });

  it('only the last 10 checks count, and too little history says nothing', () => {
    const slow = Array.from({ length: 5 }, () =>
      check(Array.from({ length: 10 }, (_, b) => 30 + (b % 2 ? 0.5 : -0.5))),
    );
    const today = check(
      Array.from({ length: 10 }, (_, b) => 38.5 + (b % 2 ? 0.5 : -0.5)),
    );
    // the five slow checks are older than the last 10, so they don't count
    expect(judgeOffMorning(today, [...slow, ...previous])?.off).toBe(true);
    expect(judgeOffMorning(today, previous.slice(0, 1))).toBeNull();
    expect(judgeOffMorning(check([]), previous)).toBeNull();
  });
});
