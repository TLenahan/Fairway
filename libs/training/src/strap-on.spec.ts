import { judgeStrapOn, StrapOnDay } from './strap-on';

// a wrist angle with a 2° ball-to-ball spread around a centre
const half = (centre: number): number[] =>
  [-2, -1, 0, 1, 2].map((x) => centre + x * 1.25);
const day = (jump: number): StrapOnDay => ({
  first: half(20),
  second: half(20 + jump),
});

describe('the strap-on test (§12, Wrist sensor)', () => {
  it('runs until 10 days count; a day needs both halves read', () => {
    const days = [...Array(9).fill(day(0)), { first: half(20), second: [20] }];
    expect(judgeStrapOn(days)).toEqual({ status: 'running', counted: 9 });
  });

  it('passes when the jump across the re-strap is under one spread beyond ball noise', () => {
    const days = Array.from({ length: 10 }, (_, i) => day(i % 2 ? 0.8 : -0.8));
    const v = judgeStrapOn(days);
    expect(v.status).toBe('passed');
  });

  it('fails when the sensor lands somewhere new each time it goes on', () => {
    const days = Array.from({ length: 10 }, (_, i) => day(i % 2 ? 4 : -4));
    const v = judgeStrapOn(days);
    expect(v.status).toBe('failed');
    if (v.status !== 'running') expect(v.shift).toBeGreaterThan(v.spread);
  });

  it('allows for ball noise: no real jump reads as no shift', () => {
    const v = judgeStrapOn(Array(10).fill(day(0)));
    expect(v.status !== 'running' && v.shift).toBe(0);
  });
});
