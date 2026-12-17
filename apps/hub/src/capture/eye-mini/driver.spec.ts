import { CaptureRequest } from '@golf/types';

import { createHttpClipSeam } from '../client';
import { CaptureHarness, buildCaptureHarness } from '../testing';
import { ANCHOR_FRAME, createEyeMiniImages, EyeMiniImages } from './driver';
import { MiniFileStamp, MiniImageServer } from './image-server';

/**
 * The Mini's CURRENT folder, faked: one shot's set at a time, rewritten by
 * `shoot`, with an optional hook to rewrite it in the middle of a pull.
 */
class FakeMini implements MiniImageServer {
  readonly address = '192.168.1.10';
  files = new Map<string, Buffer>();
  writtenAt = 0;
  etag = '';
  clockSkewMs = 0;
  onGet: (() => void) | null = null;
  private shots = 0;

  /** The Mini saves a shot's frames at `at` (Mini clock). */
  shoot(at: number, label: string): void {
    this.shots += 1;
    this.writtenAt = at;
    this.etag = `"etag-${this.shots}"`;
    this.files = new Map([
      [ANCHOR_FRAME, Buffer.from(`${label}:composite`)],
      ['image0_0000.jpg', Buffer.from(`${label}:cam0`)],
      ['image1_0000.jpg', Buffer.from(`${label}:cam1`)],
    ]);
  }

  async stamp(name: string): Promise<MiniFileStamp | null> {
    if (!this.files.has(name)) return null;
    return {
      modifiedAt: this.writtenAt,
      etag: this.etag,
      clockSkewMs: this.clockSkewMs,
    };
  }

  async list(): Promise<string[]> {
    return [...this.files.keys()].sort();
  }

  async get(name: string): Promise<Buffer> {
    this.onGet?.();
    const bytes = this.files.get(name);
    if (!bytes) throw new Error(`GET ${name} → 404`);
    return bytes;
  }
}

describe('EYE MINI impact-frame driver', () => {
  let clock: number;
  let h: CaptureHarness;
  let mini: FakeMini;
  let logs: string[];
  let driver: EyeMiniImages;

  beforeEach(async () => {
    clock = 1_000_000;
    h = await buildCaptureHarness({ now: () => clock });
    mini = new FakeMini();
    logs = [];
    driver = createEyeMiniImages({
      server: () => mini,
      seam: createHttpClipSeam(h.base),
      now: () => clock,
      // the clock only moves when the driver waits
      sleep: async (ms) => {
        clock += ms;
      },
      log: (m) => logs.push(m),
    });
  });
  afterEach(async () => {
    await h.close();
  });

  const ask = (shotId = h.shot.id): CaptureRequest =>
    h.deps.registry.open({
      shotId,
      sessionId: h.sessionId,
      source: 'eye_mini',
      view: 'impact',
    });

  const filed = async (shotId = h.shot.id): Promise<string[]> => {
    const sets = await h.data.listImpactFramesByShot(shotId);
    const out: string[] = [];
    for (const set of sets) {
      const res = await fetch(`${h.base}/api/impact-frames/${set.id}/${ANCHOR_FRAME}`);
      out.push(await res.text());
    }
    return out;
  };

  it('files the frames the Mini wrote just before the shot reached the hub', async () => {
    mini.shoot(clock - 1_200, 'shot-1');
    ask();
    await driver.poll();
    expect(await filed()).toEqual(['shot-1:composite']);
    const [set] = await h.data.listImpactFramesByShot(h.shot.id);
    expect(set.frames).toEqual([ANCHOR_FRAME, 'image0_0000.jpg', 'image1_0000.jpg']);
    expect(set.imagesAt).toBe(mini.writtenAt);
  });

  it('waits out an earlier shot’s frames until this shot’s land', async () => {
    mini.shoot(clock - 60_000, 'old');
    ask();
    const landAt = clock + 1_000;
    const sleepUntilLanded = createEyeMiniImages({
      server: () => mini,
      seam: createHttpClipSeam(h.base),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        if (clock >= landAt && mini.files.get(ANCHOR_FRAME)?.toString() === 'old:composite') {
          mini.shoot(clock, 'new');
        }
      },
      log: (m) => logs.push(m),
    });
    await sleepUntilLanded.poll();
    expect(await filed()).toEqual(['new:composite']);
  });

  it('moves the Mini’s clock onto the host’s before judging freshness', async () => {
    // Mini clock 30 s fast: its write time looks 30 s late unless corrected.
    mini.clockSkewMs = 30_000;
    mini.shoot(clock - 1_000 + 30_000, 'skewed');
    ask();
    await driver.poll();
    expect(await filed()).toEqual(['skewed:composite']);
  });

  it('gives up rather than file a later shot’s frames', async () => {
    mini.shoot(clock + 20_000, 'later');
    ask();
    await driver.poll();
    expect(await filed()).toEqual([]);
    expect(logs.at(-1)).toMatch(/later shot has overwritten them/);
  });

  it('gives up when nothing fresh appears in time', async () => {
    mini.shoot(clock - 60_000, 'old');
    ask();
    await driver.poll();
    expect(await filed()).toEqual([]);
    expect(logs.at(-1)).toMatch(/nothing fresh within 8s/);
  });

  it('never files one set twice for two shots', async () => {
    mini.shoot(clock - 1_000, 'only');
    ask();
    await driver.poll();
    const second = await h.addShot('g-2');
    ask(second.id);
    await driver.poll();
    expect(await filed()).toEqual(['only:composite']);
    expect(await filed(second.id)).toEqual([]);
    expect(logs.at(-1)).toMatch(/still holds the last set filed/);
  });

  it('discards a pull the next shot landed in the middle of', async () => {
    mini.shoot(clock - 1_000, 'first');
    ask();
    mini.onGet = () => {
      mini.onGet = null;
      mini.shoot(clock, 'next');
    };
    await driver.poll();
    expect(await filed()).toEqual([]);
    expect(logs.at(-1)).toMatch(/changed during the pull/);
  });

  it('answers only the newest request; an older shot’s frames are already gone', async () => {
    const older = await h.addShot('g-0');
    ask(older.id);
    clock += 3_000;
    mini.shoot(clock - 1_000, 'newest');
    ask();
    await driver.poll();
    expect(await filed()).toEqual(['newest:composite']);
    expect(await filed(older.id)).toEqual([]);
    expect(logs.some((m) => m.includes(`shot ${older.id}: skipped`))).toBe(true);
  });

  it('does nothing before the Mini is discovered', async () => {
    const idle = createEyeMiniImages({
      server: () => null,
      seam: createHttpClipSeam(h.base),
      log: (m) => logs.push(m),
    });
    ask();
    await idle.poll();
    expect(logs).toEqual([]);
    expect(h.deps.registry.pending()).toHaveLength(1);
  });
});
