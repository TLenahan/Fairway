import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { BODY_JOINTS, Clip, SwingPose } from '@golf/types';

import { z } from 'zod';

import {
  LABEL_OFFSETS_MS,
  LabelClip,
  LabelClipSchema,
} from '../shared/club-labels';
import { handsFromPose, jpegSize } from './labels';
import { CaptureHarness, buildCaptureHarness } from './testing';

/** The smallest JPEG header jpegSize reads: SOI, an APP0, then the frame. */
function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const frame = Buffer.alloc(19);
  frame.writeUInt16BE(0xffc0, 0);
  frame.writeUInt16BE(17, 2);
  frame[4] = 8;
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, frame]);
}

/** A pose frame with the named joints placed, everything else unfound. */
function poseFrame(t: number, at: Partial<Record<string, [number, number]>>) {
  const points = BODY_JOINTS.flatMap((name) => {
    const p = at[name];
    return p ? [p[0], p[1], 0.9] : [0, 0, 0];
  });
  return { t, points };
}

describe('club labelling', () => {
  let h: CaptureHarness;
  let clip: Clip;
  const extracted: number[] = [];

  const clipInput = (
    over: Partial<Omit<Clip, 'id' | 'createdAt'>> = {},
  ): Omit<Clip, 'id' | 'createdAt'> => ({
    shotId: h.shot.id,
    sessionId: h.sessionId,
    source: 'phone',
    view: 'face_on',
    path: `${h.sessionId}/c.mp4`,
    bytes: 10,
    durationMs: 4000,
    fps: 240,
    width: 1920,
    height: 1080,
    sync: 'fine',
    impactOffsetMs: 2500,
    capturedAt: 5000,
    ...over,
  });

  beforeEach(async () => {
    extracted.length = 0;
    h = await buildCaptureHarness({
      extractFrame: async (_video, t, out) => {
        extracted.push(t);
        writeFileSync(out, jpeg(1080, 1920));
      },
    });
    clip = await h.data.insertClip(clipInput());
    const pose: SwingPose = {
      model: 'apple-vision-body-2d',
      fps: 120,
      width: 1080,
      height: 1920,
      analysisMs: 1,
      frames: [
        poseFrame(2500, {
          leftWrist: [0.5, 0.5],
          rightWrist: [0.5, 0.5],
          leftElbow: [0.5, 0.4],
          rightElbow: [0.5, 0.4],
          neck: [0.5, 0.3],
          root: [0.5, 0.55],
        }),
      ],
    };
    await h.deps.clips.writePose(clip, Buffer.from(JSON.stringify(pose)));
  });
  afterEach(async () => {
    await h.close();
  });

  const list = async (): Promise<LabelClip[]> =>
    z
      .object({ clips: z.array(LabelClipSchema) })
      .parse(await (await fetch(`${h.base}/api/labels`)).json()).clips;

  it('offers each clip with its frames, the hands guessed from the wrists', async () => {
    const [offered] = await list();
    expect(offered.clipId).toBe(clip.id);
    expect(offered.frames.map((f) => f.t)).toEqual(
      LABEL_OFFSETS_MS.map((o) => 2500 + o).filter((t) => t < 4000),
    );
    const atImpact = offered.frames.find((f) => f.t === 2500);
    expect(atImpact?.handsGuess?.[1]).toBeCloseTo(0.525);
    expect(atImpact?.torso).toBeCloseTo(0.25);
    // no tracked body that far from impact
    expect(offered.frames[0].handsGuess).toBeNull();
    expect(offered.labels).toEqual([]);
  });

  it('leaves out clips whose impact was only guessed', async () => {
    await h.data.insertClip(
      clipInput({ path: 'a.mp4', impactOffsetMs: null, sync: 'coarse' }),
    );
    await h.data.insertClip(
      clipInput({ path: 'b.mp4', impactOffsetMs: 1000, sync: 'coarse' }),
    );
    expect((await list()).map((c) => c.clipId)).toEqual([clip.id]);
    expect(
      (await fetch(`${h.base}/api/labels/${clip.id}x/frame?t=2500`)).status,
    ).toBe(404);
  });

  it('serves a frame once from ffmpeg, then from disk, and only frames offered', async () => {
    const url = `${h.base}/api/labels/${clip.id}/frame?t=2500`;
    const first = await fetch(url);
    expect(first.headers.get('content-type')).toBe('image/jpeg');
    expect(jpegSize(Buffer.from(await first.arrayBuffer()))).toEqual({
      width: 1080,
      height: 1920,
    });
    await fetch(url);
    expect(extracted).toEqual([2500]);
    expect(
      (await fetch(`${h.base}/api/labels/${clip.id}/frame?t=2501`)).status,
    ).toBe(404);
    expect((await fetch(`${h.base}/api/labels/nope/frame?t=2500`)).status).toBe(
      404,
    );
  });

  it('saves taps, refuses nonsense, and exports Create ML boxes after the clip is gone', async () => {
    const save = (body: unknown): Promise<Response> =>
      fetch(`${h.base}/api/labels/${clip.id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    expect(
      (await save({ frames: [{ t: 2500, head: [2, 0.9], hands: null }] }))
        .status,
    ).toBe(400);
    expect((await save('nope')).status).toBe(400);

    const frames = [
      { t: 2500, head: [0.5, 0.9], hands: [0.5, 0.5] },
      { t: 2460, head: null, hands: null },
    ];
    // a frame no longer offered (impact moved since the page loaded) is dropped
    const stale = { t: 2501, head: [0.5, 0.9], hands: null };
    expect((await save({ frames: [...frames, stale] })).status).toBe(200);
    expect((await list())[0].labels).toEqual(frames);

    await fetch(`${h.base}/api/labels/${clip.id}/frame?t=2500`);
    // the hub clears old clips away; their labels still export
    await h.data.deleteClip(clip.id);
    const exported = await fetch(`${h.base}/api/labels/export`, {
      method: 'POST',
    });
    const result = z
      .object({ images: z.number(), missing: z.number(), dir: z.string() })
      .parse(await exported.json());
    expect(result).toMatchObject({ images: 1, missing: 0 });
    const annotations: unknown = JSON.parse(
      await readFile(join(result.dir, '_annotations.createml.json'), 'utf8'),
    );
    // torso 0.25 of 1920 px = 480: head 96 px, hands 144, shaft 28.8 wide
    expect(annotations).toEqual([
      {
        image: `${clip.id}_2500.jpg`,
        annotations: [
          {
            label: 'head',
            coordinates: { x: 540, y: 1728, width: 96, height: 96 },
          },
          {
            label: 'hands',
            coordinates: { x: 540, y: 960, width: 144, height: 144 },
          },
          {
            label: 'shaft',
            coordinates: {
              x: 540,
              y: 1344,
              width: 28.8,
              height: 796.8,
            },
          },
        ],
      },
    ]);
  });
});

describe('club labelling with a damaged labels file', () => {
  it('sets it aside instead of writing over it', async () => {
    const h = await buildCaptureHarness({
      extractFrame: async () => undefined,
    });
    try {
      const clip = await h.data.insertClip({
        shotId: h.shot.id,
        sessionId: h.sessionId,
        source: 'phone',
        view: 'face_on',
        path: `${h.sessionId}/c.mp4`,
        bytes: 10,
        durationMs: 4000,
        fps: 240,
        width: 1920,
        height: 1080,
        sync: 'fine',
        impactOffsetMs: 2500,
        capturedAt: 5000,
      });
      const dir = join(h.clipsDir, '..', 'labels');
      mkdirSync(dir);
      writeFileSync(join(dir, `${clip.id}.json`), '{"frames": [ broken');
      const res = await fetch(`${h.base}/api/labels/${clip.id}`, {
        method: 'PUT',
        body: JSON.stringify({ frames: [] }),
      });
      expect(res.status).toBe(200);
      const files = readdirSync(dir);
      expect(files).toContain(`${clip.id}.json`);
      expect(
        files.some((f) => f.startsWith(`${clip.id}.json.unreadable-`)),
      ).toBe(true);
    } finally {
      await h.close();
    }
  });
});

describe('club labelling when ffmpeg fails', () => {
  it('answers 500 and leaves no part file behind', async () => {
    const h = await buildCaptureHarness({
      extractFrame: async (_video, _t, out) => {
        writeFileSync(out, 'half');
        throw new Error('no picture');
      },
    });
    try {
      const clip = await h.data.insertClip({
        shotId: h.shot.id,
        sessionId: h.sessionId,
        source: 'phone',
        view: 'face_on',
        path: `${h.sessionId}/c.mp4`,
        bytes: 10,
        durationMs: 4000,
        fps: 240,
        width: 1920,
        height: 1080,
        sync: 'fine',
        impactOffsetMs: 2500,
        capturedAt: 5000,
      });
      const res = await fetch(`${h.base}/api/labels/${clip.id}/frame?t=2500`);
      expect(res.status).toBe(500);
      expect(readdirSync(join(h.clipsDir, '..', 'labels', 'frames'))).toEqual(
        [],
      );
      expect(
        (await fetch(`${h.base}/api/labels/%E0/frame?t=2500`)).status,
      ).toBe(400);
    } finally {
      await h.close();
    }
  });
});

describe('handsFromPose', () => {
  it('sits the grip past the wrists, along the forearms', () => {
    const hands = handsFromPose(
      poseFrame(0, {
        leftWrist: [0.4, 0.5],
        rightWrist: [0.6, 0.5],
        leftElbow: [0.4, 0.3],
        rightElbow: [0.6, 0.3],
      }),
    );
    expect(hands?.[0]).toBeCloseTo(0.5);
    expect(hands?.[1]).toBeCloseTo(0.55);
  });

  it('is null with no wrists', () => {
    expect(handsFromPose(poseFrame(0, {}))).toBeNull();
  });
});
