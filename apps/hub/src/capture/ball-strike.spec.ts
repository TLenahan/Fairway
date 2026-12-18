import { ballStrikeTime } from './ball-strike';
import type { GreyFrames } from './ball-strike';

const W = 120;
const H = 200;

/** A grey mat with white discs (r 3) where given, one frame. */
function frame(t: number, discs: { x: number; y: number }[]) {
  const pixels = new Uint8Array(W * H).fill(80);
  for (const { x, y } of discs) {
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++)
        if (dx * dx + dy * dy <= 9) pixels[(y + dy) * W + x + dx] = 230;
  }
  return { t, pixels };
}

/**
 * 240 fps around impact at 1000 ms: the struck ball low in the picture
 * leaves at `leaveMs`; a ball lying nearby stays; a glove high up leaves
 * early in the downswing.
 */
function clip(leaveMs: number): GreyFrames {
  const frames = [];
  for (let i = 0; i < 108; i++) {
    const t = 750 + (i * 1000) / 240;
    frames.push(
      frame(t, [
        ...(t < leaveMs ? [{ x: 60, y: 160 }] : []),
        { x: 20, y: 170 },
        ...(t < 800 ? [{ x: 60, y: 40 }] : []),
      ]),
    );
  }
  return { width: W, height: H, frames };
}

describe('ballStrikeTime', () => {
  it('finds the frame the struck ball leaves, not the glove or a resting ball', () => {
    expect(ballStrikeTime(clip(960), 1000)).toBeCloseTo(962.5, 1);
  });

  it('trusts the sound to within 100 ms, and gives null past that', () => {
    expect(ballStrikeTime(clip(960), 1050)).toBeCloseTo(962.5, 1);
    expect(ballStrikeTime(clip(960), 1080)).toBeNull();
  });

  it('gives null when no ball leaves', () => {
    expect(ballStrikeTime(clip(5000), 1000)).toBeNull();
  });
});
