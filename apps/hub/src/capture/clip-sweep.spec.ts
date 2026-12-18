import { existsSync } from 'node:fs';

import { VisitKind } from '@golf/types';

import { sweepClips } from './clip-sweep';
import { CaptureHarness, buildCaptureHarness } from './testing';

const DAY = 86_400_000;
/** noon UTC on 2027-01-01: a practice day's middle */
const START = Date.UTC(2027, 0, 1, 19);

describe('old clips off the disk (§12)', () => {
  let h: CaptureHarness;
  beforeEach(async () => {
    h = await buildCaptureHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  /** A session on practice day `d` (0-based) of `kind`, with one filmed shot. */
  async function filmed(d: number, kind: VisitKind | null) {
    const at = START + d * DAY;
    const session = await h.data.createSession({
      name: null,
      notes: null,
      startedAt: at,
      environment: { altitudeM: 0, temperatureC: 20, presetName: null },
      visitKind: kind,
      visitIndex: kind ? 1 : null,
    });
    const shot = await h.addShot(`g-${d}-${kind}`);
    const request = h.deps.registry.open({
      shotId: shot.id,
      sessionId: session.id,
      source: 'phone',
      view: 'down_the_line',
    });
    const path = await h.deps.clips.write(request, Buffer.from('mp4'));
    return h.data.insertClip({
      shotId: shot.id,
      sessionId: session.id,
      source: 'phone',
      view: 'down_the_line',
      path,
      bytes: 3,
      durationMs: 4_000,
      fps: 120,
      width: 1080,
      height: 1920,
      sync: 'fine',
      impactOffsetMs: 3_000,
      capturedAt: at + 60_000,
    });
  }

  it('keeps the last 10 practice days and every check visit; deletes the rest, file and row', async () => {
    const old = await filmed(0, 'work');
    const check = await filmed(1, 'check');
    // a gap of empty calendar days doesn't count: practice days do
    const kept = [];
    for (let d = 5; d < 15; d += 1) kept.push(await filmed(d, 'free'));

    expect(await sweepClips(h.data, h.deps.clips, 10)).toBe(1);
    expect(existsSync(h.deps.clips.resolve(old.path))).toBe(false);
    expect(await h.data.getClip(old.id)).toBeNull();
    expect(await h.data.getClip(check.id)).not.toBeNull();
    for (const clip of kept)
      expect(await h.data.getClip(clip.id)).not.toBeNull();
    // the shot stays
    expect((await h.data.listShots(h.sessionId)).map((s) => s.id)).toContain(
      old.shotId,
    );
  });

  it('nothing goes before there are more than 10 practice days', async () => {
    for (let d = 0; d < 9; d += 1) await filmed(d, 'work');
    expect(await sweepClips(h.data, h.deps.clips, 10)).toBe(0);
  });
});
