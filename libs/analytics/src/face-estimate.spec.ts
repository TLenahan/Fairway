import { MeasuredShot } from '@golf/types';

import { estimateFace } from './face-estimate';
import { buildShot } from './shot-builder';

/** A measured shot with the ball and path fields this estimate reads. */
const shot = (input: {
  pathDeg: number | null;
  hla: number;
  vla?: number;
  backspin: number;
  sidespin: number;
  handedness?: MeasuredShot['handedness'];
}): MeasuredShot => {
  const base = buildShot({
    ball: {
      launchDirectionDeg: input.hla,
      launchAngleDeg: input.vla ?? 15,
      backspinRpm: input.backspin,
      sidespinRpm: input.sidespin,
    },
    club: { pathDeg: input.pathDeg },
  }).measured;
  return { ...base, handedness: input.handedness ?? 'right' };
};

describe('estimateFace', () => {
  // The four stickered 7-iron shots from the first live session
  // (2026-12-17). Path and attack came through; face did not.
  it('solves the start-line rule for face on a solid draw', () => {
    const out = estimateFace(
      shot({ pathDeg: 6.6, hla: 3.2, backspin: 3930, sidespin: -730 }),
      'iron',
    );
    // (3.2 − 0.31·6.6) / 0.69
    expect(out?.faceDeg).toBeCloseTo(1.672, 2);
    expect(out?.faceToPathDeg).toBeCloseTo(-4.928, 2);
    expect(out?.spinAxisDeg).toBeCloseTo(-10.52, 1);
    expect(out?.strike).toBe('centred');
  });

  it('agrees with the spin on a solid fade', () => {
    const out = estimateFace(
      shot({ pathDeg: 5.9, hla: 9.5, backspin: 4847, sidespin: 1235 }),
      'iron',
    );
    expect(out?.faceToPathDeg).toBeGreaterThan(0);
    expect(out?.strike).toBe('centred');
  });

  it('calls heel when the ball fades against an estimated draw', () => {
    // Smash 1.27 on the day: the mishit of the four.
    const out = estimateFace(
      shot({ pathDeg: 5.1, hla: 3.7, backspin: 4047, sidespin: 656 }),
      'iron',
    );
    expect(out?.faceToPathDeg).toBeLessThan(0);
    expect(out?.spinAxisDeg).toBeGreaterThan(4);
    expect(out?.strike).toBe('heel');
  });

  it('calls toe when the ball draws against an estimated fade', () => {
    const out = estimateFace(
      shot({ pathDeg: 0, hla: 4, backspin: 4000, sidespin: -700 }),
      'iron',
    );
    expect(out?.faceToPathDeg).toBeGreaterThan(0);
    expect(out?.strike).toBe('toe');
  });

  it('does not call a side off a spin axis too small to read', () => {
    const out = estimateFace(
      shot({ pathDeg: 0, hla: 4, backspin: 4000, sidespin: -150 }),
      'iron',
    );
    expect(out?.strike).toBe('centred');
  });

  it('gives the face more of the start line with the driver', () => {
    const input = { pathDeg: 4, hla: 2, backspin: 2600, sidespin: 0 };
    const iron = estimateFace(shot(input), 'iron');
    const driver = estimateFace(shot(input), 'driver');
    const wedge = estimateFace(shot(input), 'wedge');
    // (2 − 0.24·4) / 0.76, (2 − 0.31·4) / 0.69, (2 − 0.39·4) / 0.61
    expect(driver?.faceDeg).toBeCloseTo(1.368, 2);
    expect(iron?.faceDeg).toBeCloseTo(1.101, 2);
    expect(wedge?.faceDeg).toBeCloseTo(0.721, 2);
  });

  it('returns null without a path, for a putter, a topped ball or a left-hander', () => {
    const solid = { pathDeg: 5, hla: 3, backspin: 4000, sidespin: 0 };
    expect(estimateFace(shot({ ...solid, pathDeg: null }), 'iron')).toBeNull();
    expect(estimateFace(shot(solid), 'putter')).toBeNull();
    expect(estimateFace(shot({ ...solid, vla: -0.8 }), 'iron')).toBeNull();
    expect(
      estimateFace(shot({ ...solid, handedness: 'left' }), 'iron'),
    ).toBeNull();
  });
});
