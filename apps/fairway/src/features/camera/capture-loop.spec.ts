import { CaptureRequest } from '@golf/types';

import {
  CaptureEvent,
  Clip,
  ClipMeta,
  Trimmed,
  UploadedClip,
  createCaptureLoop,
  fetchPending,
  normalizeHubUrl,
  uploadUrl,
} from './capture-loop';
import { AudioEnvelope } from './impact';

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
  trimmed: Array<[number, number]>;
  uploads: Array<{ request: CaptureRequest; uri: string; meta: ClipMeta }>;
  discarded: string[];
  handedOn: UploadedClip[];
  events: CaptureEvent[];
  slept: number[];
}

const FRAME_MS = 2;

/** A clip's sound: a quiet hum, and a click at `strikeAt` (clip ms). */
function sound(durationMs: number, strikeAt: number | null): AudioEnvelope {
  const n = Math.round(durationMs / FRAME_MS);
  const energy = Array.from({ length: n }, () => 1e-4);
  const sharp = Array.from({ length: n }, () => 1e-6);
  if (strikeAt !== null && strikeAt >= 0) {
    const k = Math.round(strikeAt / FRAME_MS);
    [0.8, 0.5, 0.2].forEach((v, d) => {
      if (k + d < n) {
        sharp[k + d] = v;
        energy[k + d] = 1;
      }
    });
  }
  return { frameMs: FRAME_MS, energy, sharp };
}

/**
 * Phone clock runs 2 s behind the hub (offset +2000). The camera saves
 * exactly what it is asked for unless `clipStart` says otherwise; the strike
 * is heard at `strikeAt` on the phone clock, or nowhere.
 */
function setup(
  requests: CaptureRequest[],
  opts: {
    phoneNow: number;
    strikeAt: number | null;
    clipStart?: (asked: number) => number;
    uploadFails?: boolean;
    landscape?: boolean;
  },
) {
  const h: Harness = {
    clock: { t: opts.phoneNow },
    saved: [],
    trimmed: [],
    uploads: [],
    discarded: [],
    handedOn: [],
    events: [],
    slept: [],
  };
  const clips = new Map<string, Clip>();
  const loop = createCaptureLoop({
    view: 'face_on',
    format: { fps: 120 },
    now: () => h.clock.t,
    sleep: async (ms) => {
      h.slept.push(ms);
      h.clock.t += ms;
    },
    pending: async () => ({ requests, offsetMs: 2_000 }),
    saveWindow: async (start, end): Promise<Clip> => {
      h.saved.push([start, end]);
      const startMs = opts.clipStart ? opts.clipStart(start) : start;
      const clip = {
        uri: `file:///wide-${start}.mp4`,
        startMs,
        durationMs: end - startMs,
        width: opts.landscape ? 1920 : 1080,
        height: opts.landscape ? 1080 : 1920,
      };
      clips.set(clip.uri, clip);
      return clip;
    },
    listen: async (uri) => {
      const clip = clips.get(uri);
      if (!clip) throw new Error('no such clip');
      return sound(
        clip.durationMs,
        opts.strikeAt === null ? null : opts.strikeAt - clip.startMs,
      );
    },
    trim: async (uri, from, to): Promise<Trimmed> => {
      const clip = clips.get(uri);
      if (!clip) throw new Error('no such clip');
      h.trimmed.push([from, to]);
      const fromMs = Math.max(0, from);
      return {
        uri: `file:///clip-${fromMs}.mp4`,
        fromMs,
        durationMs: Math.min(to, clip.durationMs) - fromMs,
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

describe('capture loop (§12)', () => {
  // hub stamped 100 000; phone is 2 s behind, so the request is 98 000 here.
  // The strike was 0.6 s earlier; the phone sees the request at 98 300.
  const STRIKE = 97_400;

  it('finds the strike by its sound and cuts 3 s before to 1 s after it', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
    });
    await loop.poll();

    expect(h.slept).toEqual([1_000]); // until seen + 1 s
    // 2 s to listen in and 3 s of run-up before it, 1 s after
    expect(h.saved).toEqual([[93_300, 99_300]]);
    // the strike is 4.1 s into that clip
    expect(h.trimmed).toEqual([[1_100, 5_100]]);
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0].meta).toEqual({
      durationMs: 4_000,
      fps: 120,
      width: 1080,
      height: 1920,
      impactOffsetMs: 3_000,
      impactFrom: 'sound',
    });
    expect(h.uploads[0].uri).toBe('file:///clip-1100.mp4');
    expect(h.events).toEqual([
      { kind: 'uploaded', shotId: 'shot-1', durationMs: 4_000 },
    ]);
  });

  it('deletes the wide clip and hands the filed one on for tracking', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
    });
    await loop.poll();
    expect(h.discarded).toEqual(['file:///wide-93300.mp4']);
    expect(h.handedOn).toEqual([
      {
        clipId: 'clip-req-1',
        uri: 'file:///clip-1100.mp4',
        impactMs: 3_000,
        durationMs: 4_000,
      },
    ]);
  });

  it("sends the clip's own size, so a device held sideways files a landscape clip", async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
      landscape: true,
    });
    await loop.poll();
    expect(h.uploads[0].meta).toMatchObject({ width: 1920, height: 1080 });
  });

  it('skips a shot with no strike in the 2 s before the request was seen', async () => {
    for (const strikeAt of [null, 96_000]) {
      const { h, loop } = setup([request()], { phoneNow: 98_300, strikeAt });
      await loop.poll();
      expect(h.uploads).toEqual([]);
      expect(h.discarded).toEqual(['file:///wide-93300.mp4']);
      expect(h.events).toEqual([
        {
          kind: 'refused',
          shotId: 'shot-1',
          reason: 'no strike heard in the 2 s before the hub asked',
        },
      ]);
    }
  });

  it('ignores requests for other cameras', async () => {
    const { h, loop } = setup([request({ id: 'g', source: 'eye_mini' })], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
    });
    await loop.poll();
    expect(h.saved).toEqual([]);
    expect(h.events).toEqual([]);
  });

  it('says once when a request for the other view goes unclaimed', async () => {
    const { h, loop } = setup([request({ view: 'down_the_line' })], {
      phoneNow: 108_500,
      strikeAt: null,
    });
    await loop.poll();
    await loop.poll();
    expect(h.saved).toEqual([]);
    expect(h.events).toEqual([{ kind: 'other-view', view: 'down_the_line' }]);
  });

  it('stays quiet while another phone is still claiming the other view', async () => {
    const { h, loop } = setup([request({ view: 'down_the_line' })], {
      phoneNow: 98_300,
      strikeAt: null,
    });
    await loop.poll();
    expect(h.events).toEqual([]);
  });

  it('answers a request once, even if the hub still lists it', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
    });
    await loop.poll();
    await loop.poll();
    expect(h.uploads).toHaveLength(1);
  });

  it('refuses a request older than the window it listens in', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 100_500,
      strikeAt: STRIKE,
    });
    await loop.poll();
    expect(h.saved).toEqual([]);
    expect(h.events).toEqual([
      {
        kind: 'refused',
        shotId: 'shot-1',
        reason: 'request is 2.5s old; its swing is out of reach',
      },
    ]);
  });

  it('refuses and deletes a clip with under 1.5 s of run-up', async () => {
    // the buffer only reaches back to 1 s before the strike
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
      clipStart: () => STRIKE - 1_000,
    });
    await loop.poll();
    expect(h.uploads).toEqual([]);
    expect(h.handedOn).toEqual([]);
    expect(h.discarded).toHaveLength(2);
    expect(h.events).toEqual([
      {
        kind: 'refused',
        shotId: 'shot-1',
        reason: 'only 1000 ms of run-up recorded',
      },
    ]);
  });

  it('reports the real run-up when the buffer reaches back less than asked', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
      clipStart: () => STRIKE - 2_000,
    });
    await loop.poll();
    expect(h.uploads[0].meta.impactOffsetMs).toBe(2_000);
  });

  it('deletes both files and reports when the upload fails', async () => {
    const { h, loop } = setup([request()], {
      phoneNow: 98_300,
      strikeAt: STRIKE,
      uploadFails: true,
    });
    await loop.poll();
    expect(h.handedOn).toEqual([]);
    expect(h.discarded).toEqual([
      'file:///wide-93300.mp4',
      'file:///clip-1100.mp4',
    ]);
    expect(h.events).toEqual([
      { kind: 'failed', shotId: 'shot-1', reason: 'hub said 409' },
    ]);
  });
});

describe('fetchPending', () => {
  it('measures the hub clock against the round-trip midpoint', async () => {
    const times = [1_000, 1_040];
    const fetcher = (async () =>
      new Response(
        JSON.stringify({ requests: [request()], now: 5_020 }),
      )) as typeof fetch;
    const pending = await fetchPending(
      'http://hub.local:4271/',
      fetcher,
      () => times.shift() ?? 0,
    );
    expect(pending.offsetMs).toBe(4_000);
    expect(pending.requests).toEqual([request()]);
  });

  it('gives up on a hub that does not answer', async () => {
    const fetcher = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new Error('aborted')),
        );
      })) as typeof fetch;
    await expect(
      fetchPending('http://hub', fetcher, Date.now, 20),
    ).rejects.toThrow('aborted');
  });

  it('throws on a hub error', async () => {
    const fetcher = (async () =>
      new Response('nope', { status: 500 })) as typeof fetch;
    await expect(fetchPending('http://hub', fetcher)).rejects.toThrow(
      'hub answered 500',
    );
  });
});

describe('uploadUrl', () => {
  it('quotes the request id and the clip facts the hub requires', () => {
    expect(
      uploadUrl('http://192.168.1.20:4272/', 'req 1', {
        durationMs: 4_000,
        fps: 120,
        width: 1080,
        height: 1920,
        impactOffsetMs: 3_000,
        impactFrom: 'sound',
      }),
    ).toBe(
      'http://192.168.1.20:4272/api/clips?request=req+1&durationMs=4000&fps=120&width=1080&height=1920&impactOffsetMs=3000&impactFrom=sound',
    );
  });
});

describe('normalizeHubUrl', () => {
  it('adds the scheme and the hub port to a bare address', () => {
    expect(normalizeHubUrl(' 192.168.1.20 ')).toBe('http://192.168.1.20:4272');
    expect(normalizeHubUrl('192.168.1.20:8080/')).toBe(
      'http://192.168.1.20:8080',
    );
    expect(normalizeHubUrl('garage-mac.local.')).toBe(
      'http://garage-mac.local.:4272',
    );
  });

  it('rejects what is not an address', () => {
    expect(normalizeHubUrl('')).toBeNull();
    expect(normalizeHubUrl('http://')).toBeNull();
  });
});
