import { leanOf, lr, magnitude } from './format';

describe('left/right readings', () => {
  it('puts the arrow on the side the reading leans, never a sign', () => {
    // in-to-out path, open face, right of the line
    expect(lr(1.84, '°')).toBe('1.8° →');
    // out-to-in path, closed face, left of the line
    expect(lr(-1.62, '°')).toBe('← 1.6°');
    expect(lr(2.5, '', 1.09361, 0)).toBe('3 →');
  });

  it('shows level, and what rounds to level, with no arrow', () => {
    expect(lr(0)).toBe('0.0');
    expect(lr(-0.04)).toBe('0.0');
    expect(leanOf(-0.04)).toBeNull();
  });

  it('dashes a missing reading', () => {
    expect(lr(null)).toBe('—');
    expect(magnitude(null)).toBe('—');
    expect(leanOf(null)).toBeNull();
  });

  it('gives the size and the lean separately for the big tiles', () => {
    expect(magnitude(-1.62)).toBe('1.6');
    expect(leanOf(-1.62)).toBe('left');
    expect(leanOf(0.3, 1.09361)).toBe('right');
  });
});

describe('path and face arrows', () => {
  it('point up and to the side they lean', () => {
    expect(lr(1.84, '°', 1, 1, 'diagonal')).toBe('1.8° ↗');
    expect(lr(-1.62, '°', 1, 1, 'diagonal')).toBe('↖ 1.6°');
    expect(lr(0, '°', 1, 1, 'diagonal')).toBe('0.0°');
  });
});
