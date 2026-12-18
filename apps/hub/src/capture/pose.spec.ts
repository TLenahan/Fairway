import { BODY_JOINTS, Clip, SwingPose } from '@golf/types';

import { MAX_POSE_BODY_BYTES } from './pose';
import { CaptureHarness, buildCaptureHarness } from './testing';

const pose = (over: Partial<SwingPose> = {}): SwingPose => ({
  model: 'apple-vision-body-2d',
  fps: 120,
  width: 1080,
  height: 1920,
  analysisMs: 4200,
  frames: [
    { t: 2000, points: BODY_JOINTS.flatMap(() => [0.5, 0.4, 0.9]) },
    { t: 2008, points: null },
  ],
  ...over,
});

const post = (base: string, clipId: string, body: unknown): Promise<Response> =>
  fetch(`${base}/api/clips/${clipId}/pose`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('pose endpoints', () => {
  let h: CaptureHarness;
  let clip: Clip;

  beforeEach(async () => {
    h = await buildCaptureHarness();
    const request = h.deps.registry.open({
      shotId: h.shot.id,
      sessionId: h.sessionId,
      source: 'phone',
      view: 'down_the_line',
    });
    const res = await fetch(
      `${h.base}/api/clips?request=${request.id}&durationMs=6500&fps=240&width=1080&height=1920`,
      { method: 'POST', body: new Uint8Array(Buffer.from('fake-mp4')) },
    );
    clip = (await res.json()) as Clip;
  });
  afterEach(async () => {
    await h.close();
  });

  it('stores a pose against its clip and serves it back', async () => {
    const res = await post(h.base, clip.id, pose());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ clipId: clip.id, frames: 2 });

    const read = await fetch(`${h.base}/api/clips/${clip.id}/pose`);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(pose());
  });

  it('keeps only what the schema knows', async () => {
    await post(h.base, clip.id, { ...pose(), extra: 'dropped' });
    const read = (await (await fetch(`${h.base}/api/clips/${clip.id}/pose`)).json()) as Record<
      string,
      unknown
    >;
    expect(read.extra).toBeUndefined();
  });

  it('refuses a second pose for the same clip', async () => {
    expect((await post(h.base, clip.id, pose())).status).toBe(201);
    const second = await post(h.base, clip.id, pose({ analysisMs: 1 }));
    expect(second.status).toBe(409);
    const read = (await (await fetch(`${h.base}/api/clips/${clip.id}/pose`)).json()) as SwingPose;
    expect(read.analysisMs).toBe(4200);
  });

  it('answers 404 for an unknown clip or a clip with no pose', async () => {
    expect((await post(h.base, 'clip-nope', pose())).status).toBe(404);
    expect((await fetch(`${h.base}/api/clips/clip-nope/pose`)).status).toBe(404);
    expect((await fetch(`${h.base}/api/clips/${clip.id}/pose`)).status).toBe(404);
  });

  it('refuses a body that is not a pose', async () => {
    expect((await post(h.base, clip.id, 'not json')).status).toBe(400);
    const short = pose({ frames: [{ t: 0, points: [0.5, 0.5, 1] }] });
    expect((await post(h.base, clip.id, short)).status).toBe(400);
    const offFrame = pose({
      frames: [{ t: 0, points: BODY_JOINTS.flatMap(() => [1.2, 0.4, 0.9]) }],
    });
    expect((await post(h.base, clip.id, offFrame)).status).toBe(400);
    // nothing was stored by any of them
    expect((await fetch(`${h.base}/api/clips/${clip.id}/pose`)).status).toBe(404);
  });

  it('answers 413 to a pose over the size cap', async () => {
    const huge = 'x'.repeat(MAX_POSE_BODY_BYTES + 1024);
    const res = await post(h.base, clip.id, huge);
    expect(res.status).toBe(413);
  });

  it('refuses frames out of time order', async () => {
    const backwards = pose({
      frames: [
        { t: 2008, points: null },
        { t: 2000, points: null },
      ],
    });
    expect((await post(h.base, clip.id, backwards)).status).toBe(400);
  });

  it('refuses frames past the end of the clip', async () => {
    const late = pose({ frames: [{ t: 7000, points: null }] });
    expect((await post(h.base, clip.id, late)).status).toBe(400);
  });
});
