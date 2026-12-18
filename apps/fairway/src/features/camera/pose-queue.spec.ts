import { BODY_JOINTS, SwingPose } from '@golf/types';

import { UploadedClip } from './capture-loop';
import { PoseEvent, createPoseQueue, sendPose } from './pose-queue';

const pose: SwingPose = {
  model: 'apple-vision-body-2d',
  fps: 120,
  width: 1080,
  height: 1920,
  analysisMs: 5_800,
  frames: [{ t: 2_000, points: BODY_JOINTS.flatMap(() => [0.5, 0.5, 0.8]) }],
};

const clip = (id: string, over: Partial<UploadedClip> = {}): UploadedClip => ({
  clipId: id,
  uri: `file:///${id}.mp4`,
  impactMs: 5_000,
  durationMs: 6_500,
  ...over,
});

/** A tracker whose calls finish only when the test says so. */
function setup(track: (uri: string) => Promise<unknown> = async () => pose) {
  const calls: Array<{
    uri: string;
    fromMs: number;
    toMs: number;
    maxFps: number;
  }> = [];
  const sent: Array<[string, SwingPose]> = [];
  const discarded: string[] = [];
  const events: PoseEvent[] = [];
  const queue = createPoseQueue({
    track: (uri, fromMs, toMs, maxFps) => {
      calls.push({ uri, fromMs, toMs, maxFps });
      return track(uri);
    },
    send: async (id, p) => {
      sent.push([id, p]);
    },
    discard: (uri) => discarded.push(uri),
    onEvent: (e) => events.push(e),
  });
  return { queue, calls, sent, discarded, events };
}

const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

describe('pose queue', () => {
  it('tracks 2 s before to 0.5 s after the trigger, sends it, and deletes the file', async () => {
    const h = setup();
    h.queue.push(clip('a'));
    await settle();
    expect(h.calls).toEqual([
      { uri: 'file:///a.mp4', fromMs: 3_500, toMs: 6_000, maxFps: 120 },
    ]);
    expect(h.sent).toEqual([['a', pose]]);
    expect(h.discarded).toEqual(['file:///a.mp4']);
    expect(h.events).toEqual([
      { kind: 'tracked', frames: 1, analysisMs: 5_800 },
    ]);
  });

  it('keeps the window inside the clip', async () => {
    const h = setup();
    h.queue.push(clip('a', { impactMs: 1_000, durationMs: 1_200 }));
    await settle();
    expect(h.calls[0]).toMatchObject({ fromMs: 0, toMs: 1_200 });
  });

  it('tracks one clip at a time, in order', async () => {
    const releases: Array<() => void> = [];
    const h = setup(
      () => new Promise((resolve) => releases.push(() => resolve(pose))),
    );
    h.queue.push(clip('a'));
    h.queue.push(clip('b'));
    await settle();
    expect(h.calls.map((c) => c.uri)).toEqual(['file:///a.mp4']);
    releases[0]();
    await settle();
    expect(h.calls.map((c) => c.uri)).toEqual([
      'file:///a.mp4',
      'file:///b.mp4',
    ]);
    releases[1]();
    await settle();
    expect(h.sent.map(([id]) => id)).toEqual(['a', 'b']);
  });

  it('drops the oldest waiting clip when too many pile up', async () => {
    const releases: Array<() => void> = [];
    const h = setup(
      () => new Promise((resolve) => releases.push(() => resolve(pose))),
    );
    h.queue.push(clip('a')); // tracking
    h.queue.push(clip('b'));
    h.queue.push(clip('c'));
    h.queue.push(clip('d')); // b is dropped: two may wait
    await settle();
    expect(h.discarded).toEqual(['file:///b.mp4']);
    expect(h.events).toEqual([{ kind: 'track-skipped' }]);
    releases[0]();
    await settle();
    expect(h.calls.map((c) => c.uri)).toEqual([
      'file:///a.mp4',
      'file:///c.mp4',
    ]);
  });

  it('reports a tracker that fails or returns something that is not a pose, and still deletes', async () => {
    const h = setup(async (uri) => {
      if (uri.endsWith('a.mp4')) throw new Error('no video');
      return { model: 'something-else' };
    });
    h.queue.push(clip('a'));
    h.queue.push(clip('b'));
    await settle();
    await settle();
    expect(h.sent).toEqual([]);
    expect(h.discarded).toEqual(['file:///a.mp4', 'file:///b.mp4']);
    expect(h.events.map((e) => e.kind)).toEqual([
      'track-failed',
      'track-failed',
    ]);
  });

  it('deletes what is waiting on stop, and anything pushed after', async () => {
    const releases: Array<() => void> = [];
    const h = setup(
      () => new Promise((resolve) => releases.push(() => resolve(pose))),
    );
    h.queue.push(clip('a'));
    h.queue.push(clip('b'));
    await settle();
    h.queue.stop();
    expect(h.discarded).toEqual(['file:///b.mp4']);
    h.queue.push(clip('c'));
    expect(h.discarded).toEqual(['file:///b.mp4', 'file:///c.mp4']);
    releases[0]();
    await settle();
    expect(h.discarded).toEqual([
      'file:///b.mp4',
      'file:///c.mp4',
      'file:///a.mp4',
    ]);
    expect(h.calls).toHaveLength(1);
  });
});

describe('sendPose', () => {
  it('posts the pose as JSON to the clip', async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return new Response('{}', { status: 201 });
    }) as typeof fetch;
    await sendPose('http://hub:4271/', 'clip 1', pose, fetcher);
    expect(seen[0].url).toBe('http://hub:4271/api/clips/clip%201/pose');
    expect(seen[0].init?.method).toBe('POST');
    expect(JSON.parse(String(seen[0].init?.body))).toEqual(pose);
  });

  it('throws with what the hub said', async () => {
    const fetcher = (async () =>
      new Response('already has a pose', { status: 409 })) as typeof fetch;
    await expect(
      sendPose('http://hub:4271', 'c', pose, fetcher),
    ).rejects.toThrow('hub answered 409 already has a pose');
  });
});
