import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CaptureRequest, ImpactFrames } from '@golf/types';

import { CaptureHarness, buildCaptureHarness } from './testing';

const frame = (name: string, text: string): { name: string; data: string } => ({
  name,
  data: Buffer.from(text).toString('base64'),
});

const post = (
  base: string,
  requestId: string,
  body: unknown,
): Promise<Response> =>
  fetch(`${base}/api/impact-frames?request=${requestId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('impact-frame endpoints', () => {
  let h: CaptureHarness;
  let request: CaptureRequest;
  beforeEach(async () => {
    h = await buildCaptureHarness();
    request = h.deps.registry.open({
      shotId: h.shot.id,
      sessionId: h.sessionId,
      source: 'eye_mini',
      view: 'impact',
    });
  });
  afterEach(async () => {
    await h.close();
  });

  it('files a set against its request, under that shot, and serves each frame', async () => {
    const res = await post(h.base, request.id, {
      imagesAt: 4_900,
      frames: [
        frame('image0_0000.jpg', 'cam0'),
        frame('ballimpact.jpg', 'composite'),
      ],
    });
    expect(res.status).toBe(201);
    const set = (await res.json()) as ImpactFrames;

    expect(set.shotId).toBe(h.shot.id);
    expect(set.frames).toEqual(['ballimpact.jpg', 'image0_0000.jpg']);
    expect(set.bytes).toBe('cam0'.length + 'composite'.length);
    expect(set.imagesAt).toBe(4_900);
    expect(set.capturedAt).toBe(request.requestedAt);
    expect(set.path).toBe(`${h.sessionId}/${request.id}`);
    expect(
      readFileSync(join(h.clipsDir, set.path, 'ballimpact.jpg'), 'utf8'),
    ).toBe('composite');

    const listed = await fetch(
      `${h.base}/api/impact-frames?shotId=${h.shot.id}`,
    );
    expect(((await listed.json()) as { sets: ImpactFrames[] }).sets).toEqual([
      set,
    ]);

    const got = await fetch(
      `${h.base}/api/impact-frames/${set.id}/image0_0000.jpg`,
    );
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(await got.text()).toBe('cam0');

    // only names the row lists are served
    const other = await fetch(
      `${h.base}/api/impact-frames/${set.id}/image1_0000.jpg`,
    );
    expect(other.status).toBe(404);
  });

  it('takes one set per request', async () => {
    const body = { imagesAt: 1, frames: [frame('ballimpact.jpg', 'x')] };
    expect((await post(h.base, request.id, body)).status).toBe(201);
    expect((await post(h.base, request.id, body)).status).toBe(404);
  });

  it('refuses names that are not the device’s own jpg names', async () => {
    for (const name of ['../escape.jpg', 'a/b.jpg', 'image.txt', 'Ball.JPG']) {
      const live = h.deps.registry.open({
        shotId: h.shot.id,
        sessionId: h.sessionId,
        source: 'eye_mini',
        view: 'impact',
      });
      const res = await post(h.base, live.id, {
        imagesAt: 1,
        frames: [frame(name, 'x')],
      });
      expect(res.status).toBe(400);
    }
    expect(await h.data.listImpactFramesByShot(h.shot.id)).toEqual([]);
  });

  it('keeps clip and frame requests apart without spending either', async () => {
    const clipRequest = h.deps.registry.open({
      shotId: h.shot.id,
      sessionId: h.sessionId,
      source: 'gopro',
      view: 'down_the_line',
    });

    const framesOnClip = await post(h.base, clipRequest.id, {
      imagesAt: 1,
      frames: [frame('ballimpact.jpg', 'x')],
    });
    expect(framesOnClip.status).toBe(409);

    const clipOnFrames = await fetch(
      `${h.base}/api/clips?request=${request.id}&durationMs=1&fps=1&width=1&height=1`,
      { method: 'POST', body: new Uint8Array(Buffer.from('mp4')) },
    );
    expect(clipOnFrames.status).toBe(409);

    // both still live for the uploads they are for
    const live = h.deps.registry.pending().map((r) => r.id);
    expect(live).toEqual(expect.arrayContaining([clipRequest.id, request.id]));
  });
});
