import { readCurve } from './curve';

const YD = 0.9144;

describe('the curve bar', () => {
  it('reads the bend as a share of carry, so the same yards mean more on a short club', () => {
    expect(readCurve(8 * YD, 250 * YD)?.word).toBe('fade');
    expect(readCurve(8 * YD, 100 * YD)?.word).toBe('slice');
  });

  it('runs from a hook at the far left to a slice at the far right', () => {
    expect(readCurve(-30, 200)).toMatchObject({ position: 0, word: 'hook' });
    expect(readCurve(30, 200)).toMatchObject({ position: 1, word: 'slice' });
    expect(readCurve(0, 200)).toMatchObject({
      position: 0.5,
      word: 'straight',
    });
  });

  it('marks this shot between them', () => {
    const reading = readCurve(-6, 200);
    expect(reading?.word).toBe('draw');
    expect(reading?.share).toBeCloseTo(-0.03);
    expect(reading?.position).toBeCloseTo(0.375);
  });

  it('draws nothing without a curve or a carry', () => {
    expect(readCurve(null, 200)).toBeNull();
    expect(readCurve(5, null)).toBeNull();
    expect(readCurve(5, 0)).toBeNull();
  });
});
