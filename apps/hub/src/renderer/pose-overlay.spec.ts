import { BODY_JOINTS, PoseFrame } from '@golf/types';

import { pictureRect, poseFrameAt, skeletonLines } from './pose-overlay';

const frame = (t: number, set: Record<string, [number, number, number]> = {}): PoseFrame => ({
  t,
  points: BODY_JOINTS.flatMap((joint) => set[joint] ?? [0, 0, 0]),
});

describe('poseFrameAt', () => {
  const frames = [frame(1000), frame(1008), frame(1017)];

  it('picks the nearest frame', () => {
    expect(poseFrameAt(frames, 1010, 120)?.t).toBe(1008);
    expect(poseFrameAt(frames, 1014, 120)?.t).toBe(1017);
    expect(poseFrameAt(frames, 1000, 120)?.t).toBe(1000);
  });

  it('shows nothing outside the tracked stretch', () => {
    expect(poseFrameAt(frames, 500, 120)).toBeNull();
    expect(poseFrameAt(frames, 1100, 120)).toBeNull();
    expect(poseFrameAt([], 1000, 120)).toBeNull();
  });
});

describe('pictureRect', () => {
  it('letterboxes a portrait video in a wide element', () => {
    expect(pictureRect({ width: 800, height: 400 }, { width: 1080, height: 1920 })).toEqual({
      x: 287.5,
      y: 0,
      width: 225,
      height: 400,
    });
  });

  it('fills the element before the video size is known', () => {
    expect(pictureRect({ width: 800, height: 400 }, { width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 400,
    });
  });
});

describe('skeletonLines', () => {
  const rect = { x: 100, y: 0, width: 200, height: 400 };

  it('draws bones between confident joints, placed in the picture', () => {
    const lines = skeletonLines(
      frame(0, { leftShoulder: [0.5, 0.25, 0.9], leftElbow: [0.5, 0.5, 0.8] }),
      rect,
    );
    expect(lines).toEqual([{ from: [200, 100], to: [200, 200] }]);
  });

  it('leaves out a bone with an unsure end', () => {
    const lines = skeletonLines(
      frame(0, { leftShoulder: [0.5, 0.25, 0.9], leftElbow: [0.5, 0.5, 0.1] }),
      rect,
    );
    expect(lines).toEqual([]);
  });

  it('draws nothing when no body was found', () => {
    expect(skeletonLines({ t: 0, points: null }, rect)).toEqual([]);
  });
});
