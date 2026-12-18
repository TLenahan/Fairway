import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { flightModel } from '@golf/flight-model';
import { launchConditionsFrom } from '@golf/store';
import { normal, seededRng } from '@golf/training';
import { DataStore, Environment } from '@golf/types';

import { FocusPick } from './focus-pick';
import { FocusWork } from './focus-work';
import { measuredShot } from './testing/measured';

const ENV: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};
const DAY = 24 * 3_600_000;
/** 4 January 2027, 9:00 local */
const START = new Date(2027, 0, 4, 9).getTime();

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
  if (!iron) throw new Error('no 7-iron');
  const pick = new FocusPick(
    data,
    clubs,
    (l) => flightModel.simulate(l, ENV),
    () => clock,
    seededRng(2),
  );
  return {
    db,
    data,
    clubs,
    iron,
    pick,
    at: (t: number) => {
      clock = t;
    },
  };
}

let guid = 0;
/** A 10-ball 7-iron check: start line 9° right ± 2°, the club path with it. */
async function check(
  data: DataStore,
  clubId: string,
  seed: number,
  startedAt: number,
) {
  const rng = seededRng(seed);
  const s = await data.createSession({
    name: null,
    notes: null,
    startedAt,
    environment: ENV,
    focusClubId: clubId,
    visitKind: 'check',
    visitIndex: 1,
  });
  for (let b = 1; b <= 10; b += 1) {
    const dir = 9 + 2 * normal(rng);
    guid += 1;
    const m = measuredShot(`p-${guid}`, {
      launchDirectionDeg: dir,
      pathDeg: 0.8 * dir + 0.4 * normal(rng),
    });
    await data.insertShot(
      s.id,
      clubId,
      m,
      flightModel.simulate(launchConditionsFrom(m), ENV),
      { visitBall: b, testBall: true },
    );
  }
  await data.endSession(s.id);
}

async function baseline(s: Awaited<ReturnType<typeof setup>>, days = 10) {
  for (let d = 0; d < days; d += 1) {
    s.at(START + d * DAY);
    await check(s.data, s.iron.id, 100 + d, START + d * DAY);
  }
}

describe('choosing a focus in the hub (§3, §12)', () => {
  it('waits for the 10 baseline days', async () => {
    const s = await setup();
    await baseline(s, 7);
    await s.pick.refresh();
    expect(s.pick.wire()).toMatchObject({ daysLeft: 3, misses: [] });
    s.db.close();
  });

  it('ranks the misses after the baseline and offers the moves your balls back', async () => {
    const s = await setup();
    await baseline(s);
    await s.pick.refresh();
    const wire = s.pick.wire();
    expect(wire?.daysLeft).toBe(0);
    const startLine = wire?.misses.find((m) => m.id === 'startLine-average');
    expect(startLine?.label).toBe('7 Iron start line');
    expect(startLine?.cost).toBeGreaterThan(0);
    expect(startLine?.moves.map((m) => m.move)).toContain('path');
    s.db.close();
  });

  it('starts the focus tomorrow with its baseline stored and the two pick cues; today stays plain', async () => {
    const s = await setup();
    await baseline(s);
    await s.pick.refresh();
    const refused = await s.pick.start({
      clubId: s.iron.id,
      missId: 'startLine-average',
      move: 'path',
      target: null,
      cues: [' swing to right field ', 'hands low'],
    });
    expect(refused).toBeNull();
    const [focus] = await s.data.listFocuses();
    expect(focus).toMatchObject({
      clubId: s.iron.id,
      move: 'path',
      miss: 'startLine-average',
      targetFrom: 'good-balls',
      startedDay: '2027-01-14',
    });
    expect(focus.baselineMornings).toHaveLength(10);
    expect(focus.baselineBalls).toEqual(Array(10).fill(10));
    // the target is where the path sits on the good balls: nearer zero
    const mean = focus.baselineMornings.reduce((a, b) => a + b, 0) / 10;
    expect(Math.abs(focus.target)).toBeLessThan(Math.abs(mean));
    const cues = await s.data.listCues(focus.id);
    expect(cues.map((c) => [c.text, c.role])).toEqual([
      ['swing to right field', 'pick'],
      ['hands low', 'pick'],
    ]);
    // today's plan isn't built around it, and no cue is handed out
    const work = new FocusWork(s.data, s.clubs, () => START + 9 * DAY);
    await work.refresh();
    expect(work.planFocus()).toBeNull();
    expect(work.visitCue()).toBeNull();
    expect(work.wire()?.waiting).toBe(true);
    // tomorrow it is day 1
    const tomorrow = new FocusWork(s.data, s.clubs, () => START + 10 * DAY);
    await tomorrow.refresh();
    expect(tomorrow.planFocus()?.day).toBe(1);
    // and the ranking steps aside: one change at a time
    await s.pick.refresh();
    expect(s.pick.wire()).toBeNull();
    s.db.close();
  });

  it('refuses a second focus, long cues, and a move your balls don’t back without a coach’s target', async () => {
    const s = await setup();
    await baseline(s);
    await s.pick.refresh();
    const base = {
      clubId: s.iron.id,
      missId: 'startLine-average',
      move: 'attack' as const,
      target: null,
      cues: ['a', 'b'] as [string, string],
    };
    expect(await s.pick.start(base)).toContain('coach');
    expect(
      await s.pick.start({
        ...base,
        move: 'path',
        cues: ['a', 'x'.repeat(41)],
      }),
    ).toContain('few words');
    // a coach-set target: stored as yours, not your data's
    expect(await s.pick.start({ ...base, target: -3 })).toBeNull();
    const [focus] = await s.data.listFocuses();
    expect(focus).toMatchObject({
      move: 'attack',
      target: -3,
      targetFrom: 'coach',
    });
    expect(await s.pick.start({ ...base, move: 'path' })).toContain(
      'already open',
    );
    s.db.close();
  });
});
