import { BODY_JOINTS } from '@golf/types';
import type { BodyJoint, SwingPose } from '@golf/types';
import { bodyMetrics } from './body-metrics';

interface Point {
  x: number;
  y: number;
}

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

/**
 * A made-up face-on swing in a 1000×1000 picture, target to the right:
 * still at address until `takeawayMs`, hands highest at 1200 ms, impact at
 * 1500 ms. Shoulders are 200 px apart at address.
 */
function swing({
  takeawayMs = 400,
  shoulderAtTop = 100,
}: { takeawayMs?: number; shoulderAtTop?: number } = {}): SwingPose {
  const frames = [];
  for (let t = 0; t <= 2000; t += 10) {
    // 0 at address, 1 at the top, back to 0 at impact.
    const back =
      t <= takeawayMs
        ? 0
        : t <= 1200
          ? (t - takeawayMs) / (1200 - takeawayMs)
          : 0;
    const down = t > 1200 && t <= 1500 ? 1 - (t - 1200) / 300 : 0;
    const turn = Math.max(back, down);
    const through = (t - 1500) / 500;
    const hands: Point =
      t <= 1500
        ? { x: lerp(500, 400, turn), y: lerp(700, 300, turn) }
        : { x: lerp(500, 600, through), y: lerp(700, 300, through) };
    const shoulderHalf = lerp(200, shoulderAtTop, turn) / 2;
    const hipHalf = lerp(100, 50, turn) / 2;
    const nose: Point =
      t <= 1350 ? { x: lerp(500, 480, back), y: 350 } : { x: 510, y: 360 };
    const at: Partial<Record<BodyJoint, Point>> = {
      nose,
      neck: { x: 500, y: 400 },
      leftShoulder: { x: 500 + shoulderHalf, y: 400 },
      rightShoulder: { x: 500 - shoulderHalf, y: 400 },
      leftWrist: hands,
      rightWrist: hands,
      root: { x: 500, y: 600 },
      leftHip: { x: 500 + hipHalf, y: 600 },
      rightHip: { x: 500 - hipHalf, y: 600 },
    };
    const points = BODY_JOINTS.flatMap((joint) => {
      const p = at[joint];
      return p ? [p.x / 1000, p.y / 1000, 0.9] : [0, 0, 0];
    });
    frames.push({ t, points });
  }
  return {
    model: 'apple-vision-body-2d',
    fps: 100,
    width: 1000,
    height: 1000,
    analysisMs: 0,
    frames,
  };
}

describe('bodyMetrics', () => {
  it('reads tempo, turn and head movement off a face-on swing', () => {
    const m = bodyMetrics(swing(), 1500);
    expect(m?.tempo.backswingS).toBeCloseTo(0.8, 1);
    expect(m?.tempo.downswingS).toBeCloseTo(0.3, 1);
    expect(m?.tempo.ratio).toBeCloseTo(2.7, 0);
    expect(Math.abs((m?.hipTurnDeg ?? 0) - 60)).toBeLessThan(2);
    expect(Math.abs((m?.shoulderTurnDeg ?? 0) - 60)).toBeLessThan(2);
    expect(m?.shoulderTurnAtLeast).toBe(false);
    expect(m?.head?.swayAtTop).toBeCloseTo(-0.1, 2);
    expect(m?.head?.swayAtImpact).toBeCloseTo(0.05, 2);
    expect(m?.head?.dropAtImpact).toBeCloseTo(0.05, 2);
  });

  it('measures nothing when the swing had started before the tracking did', () => {
    expect(bodyMetrics(swing({ takeawayMs: 50 }), 1500)).toBeNull();
  });

  it('reads a left-handed swing the same way', () => {
    const pose = swing();
    const mirrored = {
      ...pose,
      frames: pose.frames.map((f) => ({
        t: f.t,
        points: f.points
          ? f.points.map((v, i) =>
              i % 3 === 0 && f.points?.[i + 2] ? 1 - v : v,
            )
          : null,
      })),
    };
    const m = bodyMetrics(mirrored, 1500);
    expect(m?.head?.swayAtTop).toBeCloseTo(-0.1, 2);
    expect(m?.head?.swayAtImpact).toBeCloseTo(0.05, 2);
    expect(m?.tempo.ratio).toBeCloseTo(2.7, 0);
  });

  it('says "at least" once the shoulders are side-on to the camera', () => {
    const m = bodyMetrics(swing({ shoulderAtTop: 20 }), 1500);
    expect(m?.shoulderTurnAtLeast).toBe(true);
    expect(m?.shoulderTurnDeg).toBe(75);
  });

  it('gives nothing without enough tracked frames', () => {
    const pose = swing();
    expect(
      bodyMetrics({ ...pose, frames: pose.frames.slice(0, 5) }, 1500),
    ).toBeNull();
  });
});
