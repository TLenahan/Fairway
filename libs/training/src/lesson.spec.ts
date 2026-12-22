import { lessonTarget, lessonWindow, runsAsBigChange } from './lesson';

const lesson = {
  date: '2026-12-10',
  direction: 1 as const,
  amount: null,
  rebuild: false,
};

describe('the coach lesson (§12, 18 December)', () => {
  it('sets the target at the farthest of the coach amount, a rebuild’s two spreads, the good balls and half a spread', () => {
    // baseline 0, spread 2
    expect(lessonTarget(0, 2, lesson, null)).toEqual({
      target: 1,
      from: 'half-spread',
    });
    expect(lessonTarget(0, 2, { ...lesson, amount: 3 }, null)).toEqual({
      target: 3,
      from: 'coach',
    });
    expect(lessonTarget(0, 2, { ...lesson, rebuild: true }, null)).toEqual({
      target: 4,
      from: 'rebuild',
    });
    // a rebuild with an amount takes the amount, not two spreads
    expect(
      lessonTarget(0, 2, { ...lesson, rebuild: true, amount: 1.5 }, null),
    ).toEqual({
      target: 1.5,
      from: 'coach',
    });
    expect(lessonTarget(0, 2, { ...lesson, amount: 1.5 }, 2.5)).toEqual({
      target: 2.5,
      from: 'good-balls',
    });
  });

  it('ignores good balls on the other side of the coach', () => {
    expect(lessonTarget(0, 2, { ...lesson, direction: -1 }, 2.5)).toEqual({
      target: -1,
      from: 'half-spread',
    });
  });

  it('a coach amount is a size: the direction says which way', () => {
    expect(
      lessonTarget(5, 2, { ...lesson, direction: -1, amount: -3 }, null).target,
    ).toBe(2);
  });

  const days = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      day: `2026-12-${String(from + i).padStart(2, '0')}`,
    }));

  it('stores the last 10 mornings before the lesson, or 5 to 9 with their real count', () => {
    const mornings = [...days(1, 9), ...days(11, 3)];
    const w = lessonWindow(mornings, '2026-12-10', true);
    expect(w.side).toBe('before');
    expect(w.side !== 'wait' && w.mornings.length).toBe(9);
    // the lesson's own date is in neither
    const onDate = lessonWindow(
      [...days(1, 4), ...days(10, 1)],
      '2026-12-10',
      true,
    );
    expect(onDate).toEqual({ side: 'wait', needed: 10 });
  });

  it('with fewer than 5 before, or when the lesson move is not the first focus, waits for 10 after', () => {
    const mornings = [...days(6, 4), ...days(11, 6)];
    expect(lessonWindow(mornings, '2026-12-10', true)).toEqual({
      side: 'wait',
      needed: 4,
    });
    const many = [...days(1, 9), ...days(11, 10)];
    const w = lessonWindow(many, '2026-12-10', false);
    expect(w.side).toBe('after');
    expect(w.side !== 'wait' && w.mornings[0].day).toBe('2026-12-11');
  });

  it('a rebuild, or two spreads or more, runs as a big change', () => {
    expect(runsAsBigChange(1, true)).toBe(true);
    expect(runsAsBigChange(2, false)).toBe(true);
    expect(runsAsBigChange(1.9, false)).toBe(false);
  });
});
