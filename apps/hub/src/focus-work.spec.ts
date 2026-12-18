import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { seededRng } from '@golf/training';
import { DataStore, Environment, VisitKind } from '@golf/types';

import { FocusWork } from './focus-work';
import { measuredShot } from './testing/measured';
import { TrainingDay } from './training-day';

const ENV: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 4 January 2027, 9:00 local */
const START = new Date(2027, 0, 4, 9).getTime();
const BASELINE = [3.2, 2.8, 3.1, 2.9, 3.0, 3.3, 2.7, 3.0, 3.1, 2.9];

async function setup() {
  const db = openNodeDatabase(':memory:');
  await runMigrations(db);
  let clock = START;
  let id = 0;
  const data = createDataStore(db, {
    now: () => clock,
    newId: () => `id-${++id}`,
  });
  await seedDefaultClubs(data);
  const clubs = await data.listClubs();
  const iron = clubs.find((c) => c.name === '7 Iron');
  const driver = clubs.find((c) => c.name === 'Driver');
  if (!iron || !driver) throw new Error('no 7-iron or driver');
  const work = new FocusWork(data, clubs, () => clock, seededRng(3));
  const at = (t: number): void => {
    clock = t;
  };
  return { db, data, clubs, iron, driver, work, at, now: () => clock };
}

let guid = 0;
/** One visit at the clock's time: balls at these club paths. */
async function visit(
  data: DataStore,
  now: () => number,
  at: (t: number) => void,
  kind: VisitKind,
  index: number,
  clubId: string,
  paths: number[],
  cueId: string | null = null,
): Promise<string> {
  const start = now();
  const s = await data.createSession({
    name: null,
    notes: null,
    startedAt: start,
    environment: ENV,
    focusClubId: clubId,
    visitKind: kind,
    visitIndex: index,
    cueId,
  });
  for (const [i, path] of paths.entries()) {
    guid += 1;
    await data.insertShot(
      s.id,
      clubId,
      measuredShot(`f-${guid}`, { pathDeg: path }),
      null,
      { visitBall: i + 1, testBall: kind === 'check' || i === 0 },
    );
  }
  await data.endSession(s.id, start + 10 * 60_000);
  at(start + HOUR);
  return s.id;
}

async function startFocus(data: DataStore, clubId: string, day: string) {
  const focus = await data.createFocus({
    clubId,
    move: 'path',
    miss: null,
    target: 1,
    targetFrom: 'good-balls',
    rebuild: false,
    lessonDate: null,
    baselineMornings: BASELINE,
    baselineBalls: BASELINE.map(() => 10),
    baselineSpread: 1,
    startedDay: day,
  });
  const a = await data.createCue({
    focusId: focus.id,
    text: 'swing to right field',
    role: 'pick',
    decidedOn: day,
    reason: null,
  });
  const b = await data.createCue({
    focusId: focus.id,
    text: 'hands low, club out',
    role: 'pick',
    decidedOn: day,
    reason: null,
  });
  return { focus, a, b };
}

/** A focus day: the check, then three work visits with these cues. */
async function workDay(
  s: Awaited<ReturnType<typeof setup>>,
  d: number,
  cues: string[],
  cued: (cue: string) => number,
): Promise<void> {
  s.at(START + d * DAY);
  await visit(s.data, s.now, s.at, 'check', 1, s.iron.id, Array(10).fill(3));
  for (const [w, cue] of cues.entries()) {
    await visit(
      s.data,
      s.now,
      s.at,
      'work',
      w + 2,
      s.iron.id,
      [3, ...Array(4).fill(cued(cue))],
      cue,
    );
  }
}

describe('the focus at work in the hub', () => {
  it('no focus: nothing to show and the plain plan', async () => {
    const { work, db } = await setup();
    await work.refresh();
    expect(work.wire()).toBeNull();
    expect(work.planFocus()).toBeNull();
    expect(work.visitCue()).toBeNull();
    db.close();
  });

  it('the pick cues take turns, the one with fewer balls first; the winner is the cue from the next day', async () => {
    const s = await setup();
    const { a, b } = await startFocus(s.data, s.iron.id, '2027-01-04');
    await s.work.refresh();
    expect(s.work.planFocus()).toEqual({
      clubId: s.iron.id,
      otherClubId: s.driver.id,
      day: 1,
    });
    const first = s.work.visitCue();
    expect(first?.cuedShowAfter).toBe('ball');
    // after a visit with one, the other comes next
    await workDay(s, 0, [a.id], () => 1);
    await s.work.refresh();
    expect(s.work.visitCue()?.cue?.id).toBe(b.id);
    // fill the pick: a at the target, b at the old normal
    await visit(
      s.data,
      s.now,
      s.at,
      'work',
      3,
      s.iron.id,
      [3, 3, 3, 3, 3],
      b.id,
    );
    await visit(
      s.data,
      s.now,
      s.at,
      'work',
      4,
      s.iron.id,
      [3, 1, 1, 1, 1],
      a.id,
    );
    await workDay(s, 1, [b.id, a.id, b.id], (c) => (c === a.id ? 1 : 3));
    await s.work.refresh();
    let wire = s.work.wire();
    expect(wire?.pick.status).toBe('picked');
    // decided today: shown as tomorrow's, today's visits keep taking turns
    expect(wire?.workCue).toBeNull();
    expect(wire?.nextCue).toBe('swing to right field');
    // still the pick's day: the winner starts tomorrow
    s.at(START + 2 * DAY);
    await s.work.refresh();
    expect(s.work.visitCue()?.cue?.id).toBe(a.id);
    wire = s.work.wire();
    expect(wire?.step1).toMatchObject({
      status: 'running',
      counted: 0,
      of: 24,
    });
    expect(wire?.day).toBe(3);
    expect(wire?.learning.halfway).toEqual([2, 18]);
    s.db.close();
  });

  it('the after-visit tap waits for the last work visit, and a cue changes only when the focus asks', async () => {
    const s = await setup();
    const { a } = await startFocus(s.data, s.iron.id, '2027-01-04');
    await workDay(s, 0, [a.id], () => 1);
    await s.work.refresh();
    const tap = s.work.wire()?.afterVisit;
    expect(tap?.cueText).toBe('swing to right field');
    if (!tap) throw new Error('no tap');
    await s.work.setCueInHead(tap.sessionId, 'other');
    await s.work.refresh();
    expect(s.work.wire()?.afterVisit).toBeNull();
    // that visit's balls are left out of the pick
    expect(
      s.work.wire()?.pick.counted.find((c) => c.cueId === a.id)?.balls,
    ).toBe(0);
    // nothing asked for: no cue is written
    await s.work.chooseCue(a.id);
    await s.work.writeCue('anything');
    const [focus] = await s.data.listFocuses();
    expect(await s.data.listCues(focus.id)).toHaveLength(2);
    s.db.close();
  });

  it('two cues failing step 1 park the move and end the focus', async () => {
    const s = await setup();
    const { a, b, focus } = await startFocus(s.data, s.iron.id, '2027-01-04');
    // a, nearer the target, wins the pick, then falls short of halfway on
    // days 3 and 4
    const cued = (c: string): number => (c === a.id ? 2.1 : 3);
    await workDay(s, 0, [a.id, b.id, a.id], cued);
    await workDay(s, 1, [b.id, a.id, b.id], cued);
    await workDay(s, 2, [a.id, a.id, a.id], cued);
    await workDay(s, 3, [a.id, a.id, a.id], cued);
    await s.work.refresh();
    expect(s.work.wire()?.need).toEqual({ kind: 'new-cue', more: true });
    await s.work.writeCue('  swing way out to right field  ');
    const cues = await s.data.listCues(focus.id);
    expect(cues.at(-1)).toMatchObject({
      text: 'swing way out to right field',
      role: 'work',
      decidedOn: '2027-01-07',
    });
    const next = cues.at(-1)?.id ?? '';
    await workDay(s, 4, [next, next, next], () => 2.1);
    await workDay(s, 5, [next, next, next], () => 2.1);
    await s.work.refresh();
    expect(s.work.wire()).toBeNull();
    const [ended] = await s.data.listFocuses();
    expect(ended.endedAt).not.toBeNull();
    expect(ended.endReason).toContain('parked');
    s.db.close();
  });

  it('a ball changed after its visit ended (a discard, a late wrist swing) is read afresh', async () => {
    const s = await setup();
    const { a } = await startFocus(s.data, s.iron.id, '2027-01-04');
    await workDay(s, 0, [a.id], () => 1);
    await s.work.refresh();
    const counted = (): number | undefined =>
      s.work.wire()?.pick.counted.find((c) => c.cueId === a.id)?.balls;
    expect(counted()).toBe(4);
    const [work] = (await s.data.listSessions()).filter(
      (x) => x.visitKind === 'work',
    );
    const [, ball2] = await s.data.listShots(work.id);
    await s.data.setShotDiscarded(ball2.id, true);
    await s.work.refresh();
    expect(counted()).toBe(3);
    s.db.close();
  });

  it('after a failed step 1, a cue written today waits: today’s visits keep the old cue', async () => {
    const s = await setup();
    const { a, b } = await startFocus(s.data, s.iron.id, '2027-01-04');
    const cued = (c: string): number => (c === a.id ? 2.1 : 3);
    await workDay(s, 0, [a.id, b.id, a.id], cued);
    await workDay(s, 1, [b.id, a.id, b.id], cued);
    await workDay(s, 2, [a.id, a.id, a.id], cued);
    await workDay(s, 3, [a.id, a.id, a.id], cued);
    await s.work.refresh();
    expect(s.work.wire()?.need).toEqual({ kind: 'new-cue', more: true });
    await s.work.writeCue('swing way out to right field');
    await s.work.refresh();
    expect(s.work.visitCue()?.cue?.id).toBe(a.id);
    expect(s.work.wire()?.nextCue).toBe('swing way out to right field');
    // nothing counts for step 1 until tomorrow
    expect(s.work.wire()?.step1.status).toBe('waiting');
    s.at(START + 4 * DAY);
    await s.work.refresh();
    expect(s.work.visitCue()?.cue?.text).toBe('swing way out to right field');
    s.db.close();
  });

  it('the day plan is built around the focus once the baseline is done', async () => {
    const s = await setup();
    for (let d = 0; d < 10; d += 1) {
      s.at(START + d * DAY);
      await visit(
        s.data,
        s.now,
        s.at,
        'check',
        1,
        s.iron.id,
        Array(10).fill(3),
      );
    }
    await startFocus(s.data, s.iron.id, '2027-01-14');
    s.at(START + 10 * DAY);
    await s.work.refresh();
    const day = new TrainingDay(s.data, s.clubs, s.now);
    const plan = await day.refresh(null, null, s.work.planFocus());
    expect(plan.phase).toBe('focus');
    expect(plan.visits.map((v) => [v.kind, v.clubName, v.balls])).toEqual([
      ['check', '7 Iron', 10],
      ['work', '7 Iron', 5],
      ['work', '7 Iron', 5],
      ['work', '7 Iron', 5],
      ['wedge-game', null, 6],
      ['wedge-game', null, 6],
      ['free', null, null],
    ]);
    s.db.close();
  });
});
