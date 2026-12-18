import {
  ClipLabelsSchema,
  FrameLabel,
  LABEL_OFFSETS_MS,
  labelBoxes,
  labelTimes,
} from './club-labels';

describe('labelTimes', () => {
  it('picks frames from address to finish around impact', () => {
    expect(labelTimes(3000, 5000, 240)).toEqual(
      LABEL_OFFSETS_MS.map((offset) => 3000 + offset),
    );
  });

  it('keeps every frame inside the clip', () => {
    expect(labelTimes(1000.4, 1310, 240)).toEqual([
      100, 400, 600, 750, 880, 960, 1000, 1080, 1300,
    ]);
    // within two frames of the end there may be no picture to seek to
    expect(labelTimes(1000, 1305, 240)).not.toContain(1300);
  });
});

describe('ClipLabelsSchema', () => {
  it('takes one label per frame', () => {
    const frame = { t: 100, head: null, hands: null };
    expect(ClipLabelsSchema.safeParse({ frames: [frame] }).success).toBe(true);
    expect(ClipLabelsSchema.safeParse({ frames: [frame, frame] }).success).toBe(
      false,
    );
  });
});

describe('labelBoxes', () => {
  const head: FrameLabel = { t: 0, head: [0.5, 0.8], hands: [0.4, 0.4] };

  it('makes head, hands and a shaft between them, sized by the torso', () => {
    const boxes = labelBoxes(head, 0.25, 1000, 2000);
    // torso 0.25 of 2000 px = 500 px
    expect(boxes).toEqual([
      { label: 'head', x: 500, y: 1600, width: 100, height: 100 },
      { label: 'hands', x: 400, y: 800, width: 150, height: 150 },
      { label: 'shaft', x: 450, y: 1200, width: 130, height: 830 },
    ]);
  });

  it('gives no boxes where the club cannot be seen', () => {
    expect(
      labelBoxes({ t: 0, head: null, hands: [0.4, 0.4] }, 0.25, 1000, 2000),
    ).toEqual([]);
  });

  it('gives only the head without hands, and a default size without a torso', () => {
    expect(labelBoxes({ ...head, hands: null }, null, 1000, 1000)).toEqual([
      { label: 'head', x: 500, y: 800, width: 40, height: 40 },
    ]);
  });

  it('cuts boxes to the picture at its edges', () => {
    expect(
      labelBoxes({ t: 0, head: [0, 1], hands: null }, 0.25, 1000, 2000),
    ).toEqual([{ label: 'head', x: 25, y: 1975, width: 50, height: 50 }]);
  });
});
