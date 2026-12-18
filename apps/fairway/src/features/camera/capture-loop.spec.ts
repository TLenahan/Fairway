import { CaptureRequest } from '@golf/types';

import {
  CaptureEvent,
  Clip,
  ClipMeta,
  UploadedClip,
  createCaptureLoop,
  fetchPending,
  normalizeHubUrl,
  uploadUrl,
} from './capture-loop';

const request = (over: Partial<CaptureRequest> = {}): CaptureRequest => ({
  id: 'req-1',
  shotId: 'shot-1',
  sessionId: 'session-1',
  source: 'phone',
  view: 'face_on',
  requestedAt: 100_000,
  expiresAt: 220_000,
  ...over,
});

interface Harness {
  clock: { t: number };
  saved: Array<[number, number]>;
  uploads: Array<{ request: CaptureRequest; uri: string; meta: ClipMeta }>;
  discarded: string[];
  handedOn: UploadedClip[];
  events: CaptureEvent[];
  slept: number[];
}

/**
 * Phone clock runs 2 s behind the hub (offset +2000). The camera saves
 * exactly what it is asked for unless `clipStart` says otherwise.
 */
function setup(
  requests: CaptureRequest[],
  opts: {
    phoneNow: number;
    clipStart?: (asked: number) => number;
    uploadFails?: boolean;
    landscape?: boolean;
  },
) {
  const h: Harness = {
    clock: { t: opts.phoneNow },
    saved: [],
    uploads: [],
    discarded: [],
    handedOn: [],
    events: [],
    slept: [],
  };
  const loop = createCaptureLoop({
    view: 'face_on',
    format: { fps: 240 },
    keepMs: 10_000,
    now: () => h.clock.t,
    sleep: async (ms) => {
      h.slept.push(ms);
      h.clock.t += ms;
    },
    pending: async () => ({ requests, offsetMs: 2_000 }),
    saveWindow: async (start, end): Promise<Clip> => {
      h.saved.push([start, end]);
      const startMs = opts.clipStart ? opts.clipStart(start) : start;
      return {
        uri: `file:///clip-${start}.mp4`,
        startMs,
        durationMs: end - startMs,
        width: opts.landscape ? 1920 : 1080,
        height: opts.landscape ? 1080 : 1920,
      };
    },
    upload: async (r, uri, meta) => {
      if (opts.uploadFails) throw new Error('hub said 409');
      h.uploads.push({ request: r, uri, meta });
      return `clip-${r.id}`;
    },
    discard: (uri) => h.discarded.push(uri),
    onUploaded: (clip) => h.handedOn.push(clip),
    onEvent: (e) => h.events.push(e),
  });
  return { h, loop };
}

describe('capture loop', () => {
  it('cuts 2 s before to 0.5 s after the trigger, on the phone clock, and uploads it', async () => {
    // hub stamped 100 000; phone is 2 s behind, so the trigger is 98 000 here
    const { h, loop } = setup([request()], { phoneNow: 97_500 });
    await loop.poll();

    expect(h.slept).toEqual([1_000]); // until trigger + 0.5 s
    expect(h.saved).toEqual([[96_000, 98_500]]);
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0].meta).toEqual({
      durationMs: 2_500,
      fps: 240,
      width: 1080,
      height: 1920,
      impactOffsetMs: 2_000,
    });
    expect(h.events).toEqual([{ kind: 'uploaded', shotId: 'shot-1', durationMs: 2_500 }]);
  });

  it("sends the clip's own size, so a device held sideways files a landscape clip", async () => {
    const { h, loop } = setup([request()], { phoneNow: 98_500, landscape: true });
    await loop.poll();
    expect(h.uploads[0].meta).toMatchObject({ width: 1920, height: 1080 });
  });

  it('hands the uploaded clip on for tracking instead of deleting it', async () => {
    const { h, loop } = setup([request()], { phoneNow: 98_500 });
    await loop.poll();
    expect(h.discarded).toEqual([]);
    expect(h.handedOn).toEqual([
      { clipId: 'clip-req-1', uri: 'file:///clip-96000.mp4', triggerMs: 2_000, durationMs: 2_500 },
    ]);
  });

  it('ignores requests for other cameras', async () => {
    const { h, loop } = setup([request({ id: 'm', source: 'eye_mini', view: 'impact' })], {
      phoneNow: 98_500,
    });
    await loop.poll();
    expect(h.saved).toEqual([]);
    expect(h.events).toEqual([]);
  });

  it('says once when a request for the other view goes unclaimed', async () => {
    const { h, loop } = setup([request({ view: 'down_the_line' })], { phoneNow: 108_500 });
    await loop.poll();
    await loop.poll();
    expect(h.saved).toEqual([]);
    expect(h.events).toEqual([{ kind: 'other-view', view: 'down_the_line' }]);
  });

  it('stays quiet while another phone is still claiming the other view', async () => {
    const { h, loop } = setup([request({ view: 'down_the_line' })], { phoneNow: 98_500 });
    await loop.poll();
    expect(h.events).toEqual([]);
  });

  it('answers a request once, even if the hub still lists it', async () => {
    const { h, loop } = setup([request()], { phoneNow: 98_500 });
    await loop.poll();
    await loop.poll();
    expect(h.uploads).toHaveLength(1);
  });

  it('refuses a request too old for the buffer to reach the swing', async () => {
    // 10 s buffer − 2 s run-up − 2 s margin: a trigger 6.5 s old is too late
    const { h, loop } = setup([request()], { phoneNow: 104_500 });
    await loop.poll();
    expect(h.saved).toEqual([]);
    expect(h.events[0]).toMatchObject({ kind: 'refused', shotId: 'shot-1' });
  });

  it('refuses and deletes a clip with under 1.5 s of run-up', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_500,
      clipStart: () => 97_000, // only 1 s before the trigger was buffered
    });
    await loop.poll();
    expect(h.uploads).toEqual([]);
    expect(h.handedOn).toEqual([]);
    expect(h.discarded).toEqual(['file:///clip-96000.mp4']);
    expect(h.events[0]).toMatchObject({ kind: 'refused', reason: 'only 1000 ms of run-up recorded' });
  });

  it('reports the real run-up when the buffer reaches back less than asked', async () => {
    const { h, loop } = setup([request()], { phoneNow: 98_500, clipStart: () => 96_300 });
    await loop.poll();
    expect(h.uploads[0].meta.impactOffsetMs).toBe(1_700);
    expect(h.uploads[0].meta.durationMs).toBe(2_200);
  });

  it('deletes the clip and reports when the upload fails', async () => {
    const { h, loop } = setup([request()], { phoneNow: 98_500, uploadFails: true });
    await loop.poll();
    expect(h.discarded).toEqual(['file:///clip-96000.mp4']);
    expect(h.handedOn).toEqual([]);
    expect(h.events).toEqual([{ kind: 'failed', shotId: 'shot-1', reason: 'hub said 409' }]);
  });
});

describe('fetchPending', () => {
  it('measures the hub clock against the round-trip midpoint', async () => {
    const times = [1_000, 1_040];
    const fetcher = (async () =>
      new Response(JSON.stringify({ requests: [request()], now: 5_020 }))) as typeof fetch;
    const pending = await fetchPending('http://hub.local:4271/', fetcher, () => times.shift() ?? 0);
    expect(pending.offsetMs).toBe(4_000);
    expect(pending.requests).toEqual([request()]);
  });

  it('gives up on a hub that does not answer', async () => {
    const fetcher = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    await expect(fetchPending('http://hub', fetcher, Date.now, 20)).rejects.toThrow('aborted');
  });

  it('throws on a hub error', async () => {
    const fetcher = (async () => new Response('nope', { status: 500 })) as typeof fetch;
    await expect(fetchPending('http://hub', fetcher)).rejects.toThrow('hub answered 500');
  });
});

describe('uploadUrl', () => {
  it('quotes the request id and the clip facts the hub requires', () => {
    expect(
      uploadUrl('http://192.168.1.20:4271/', 'req 1', {
        durationMs: 6_500,
        fps: 240,
        width: 1080,
        height: 1920,
        impactOffsetMs: 5_000,
      }),
    ).toBe(
      'http://192.168.1.20:4271/api/clips?request=req+1&durationMs=6500&fps=240&width=1080&height=1920&impactOffsetMs=5000',
    );
  });
});

describe('normalizeHubUrl', () => {
  it('adds the scheme and the hub port to a bare address', () => {
    expect(normalizeHubUrl(' 192.168.1.20 ')).toBe('http://192.168.1.20:4271');
    expect(normalizeHubUrl('192.168.1.20:8080/')).toBe('http://192.168.1.20:8080');
    expect(normalizeHubUrl('http://garage-mac.local:4271')).toBe('http://garage-mac.local:4271');
  });

  it('rejects what is not an address', () => {
    expect(normalizeHubUrl('')).toBeNull();
    expect(normalizeHubUrl('http://')).toBeNull();
  });
});
