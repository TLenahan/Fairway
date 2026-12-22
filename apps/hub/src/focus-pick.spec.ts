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
  let pushes = 0;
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
    // a quick stand-in for the flight model: the ranking flies every ball
    (l) => ({
      carryM: l.ballSpeedMs * 2.65,
      totalM: l.ballSpeedMs * 2.86,
      offlineM:
        l.ballSpeedMs *
          2.65 *
          Math.sin((l.launchDirectionDeg * Math.PI) / 180) +
        l.sidespinRpm * 0.012,
    }),
    () => {
      pushes += 1;
    },
    () => clock,
    seededRng(2),
  );
  return {
    db,
    data,
    clubs,
    iron,
    pick,
    pushes: () => pushes,
    at: (t: number) => {
      clock = t;
    },
    /** refresh, and wait for the ranking under way */
    rank: async () => {
      await pick.refresh();
      await pick.settled();
    },
  };
}

// the ranking flies each ball again from its launch, so the stored flight
// can be any: one, flown once, keeps the seeding quick
let stored: ReturnType<typeof flightModel.simulate> | null = null;
const storedFlight = (): ReturnType<typeof flightModel.simulate> => {
  stored ??= flightModel.simulate(
    launchConditionsFrom(measuredShot('stored', {})),
    ENV,
  );
  return stored;
};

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
      clubSpeedMs: 39.5 + 0.5 * normal(rng),
    });
    await data.insertShot(s.id, clubId, m, storedFlight(), {
      visitBall: b,
      testBall: true,
    });
  }
  await data.endSession(s.id);
}

async function baseline(
  s: Awaited<ReturnType<typeof setup>>,
  days = 10,
  driver = false,
) {
  const club = s.clubs.find((c) => c.name === 'Driver');
  for (let d = 0; d < days; d += 1) {
    s.at(START + d * DAY);
    await check(s.data, s.iron.id, 100 + d, START + d * DAY);
    if (driver && club) {
      s.at(START + d * DAY + 3_600_000);
      await check(s.data, club.id, 200 + d, START + d * DAY + 3_600_000);
    }
  }
}

describe('choosing a focus in the hub (§3, §12)', () => {
  it('waits for the 10 baseline days', async () => {
    const s = await setup();
    await baseline(s, 7);
    await s.rank();
    expect(s.pick.wire()).toMatchObject({ daysLeft: 3, misses: [] });
    s.db.close();
  });

  it('ranks the misses after the baseline and offers the moves your balls back', async () => {
    const s = await setup();
    await baseline(s);
    await s.rank();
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
    await s.rank();
    const refused = await s.pick.start({
      clubId: s.iron.id,
      missId: 'startLine-average',
      move: 'path',
      lesson: null,
      cues: [' swing to right field ', 'hands low'],
    });
    expect(refused).toBeNull();
    const [focus] = await s.data.listFocuses();
    expect(focus).toMatchObject({
      clubId: s.iron.id,
      move: 'path',
      miss: 'startLine-average',
      targetFrom: 'good-balls',
      rebuild: false,
      lessonDate: null,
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
    // its reasons stay on show today; tomorrow the ranking steps aside
    await s.rank();
    expect(s.pick.wire()?.chosen).toMatchObject({
      clubId: s.iron.id,
      missId: 'startLine-average',
      startedDay: '2027-01-14',
    });
    s.at(START + 10 * DAY);
    await s.rank();
    expect(s.pick.wire()).toBeNull();
    s.db.close();
  });

  it('refuses a second focus, long cues, and a move your balls don’t back without a coach’s target', async () => {
    const s = await setup();
    await baseline(s);
    await s.rank();
    const base = {
      clubId: s.iron.id,
      missId: 'startLine-average',
      move: 'attack' as const,
      lesson: null,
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
    // a coach's lesson: the target goes the coach's way from the mornings
    // before the lesson (8 of them, with their real count)
    expect(
      await s.pick.start({
        ...base,
        lesson: { date: '2027-01-12', direction: -1, amount: 3, rebuild: true },
      }),
    ).toBeNull();
    const [focus] = await s.data.listFocuses();
    expect(focus).toMatchObject({
      move: 'attack',
      targetFrom: 'coach',
      rebuild: true,
      lessonDate: '2027-01-12',
    });
    expect(focus.baselineMornings).toHaveLength(8);
    const avg = focus.baselineMornings.reduce((a, b) => a + b, 0) / 8;
    expect(focus.target).toBeCloseTo(avg - 3, 6);
    // a rebuild runs as a big change
    const work = new FocusWork(s.data, s.clubs, () => START + 10 * DAY);
    await work.refresh();
    expect(work.wire()?.bigChange).toBe(true);
    expect(work.wire()?.targetFrom).toBe('coach');
    expect(await s.pick.start({ ...base, move: 'path' })).toContain(
      'already open',
    );
    s.db.close();
  });

  it('with fewer than 5 mornings before the lesson, waits for 10 after it, then starts the next day (§12)', async () => {
    const s = await setup();
    await baseline(s);
    await s.rank();
    expect(
      await s.pick.start({
        clubId: s.iron.id,
        missId: 'startLine-average',
        move: 'path',
        lesson: {
          date: '2027-01-07',
          direction: -1,
          amount: null,
          rebuild: false,
        },
        cues: ['a', 'b'],
      }),
    ).toBeNull();
    expect(await s.data.listFocuses()).toHaveLength(0);
    // 3 mornings before it; 6 after (8 to 13 January): 4 more to come
    expect(s.pick.wire()?.lessonWaiting).toEqual({
      date: '2027-01-07',
      needed: 4,
      waitingFor: 'mornings',
    });
    for (let d = 10; d < 14; d += 1) {
      s.at(START + d * DAY);
      await check(s.data, s.iron.id, 300 + d, START + d * DAY);
    }
    await s.rank();
    const [focus] = await s.data.listFocuses();
    expect(focus).toMatchObject({
      move: 'path',
      lessonDate: '2027-01-07',
      startedDay: '2027-01-18',
    });
    // the 10 mornings after the lesson: none from before, none on its date
    expect(focus.baselineMornings).toHaveLength(10);
    expect(s.pick.wire()?.lessonWaiting ?? null).toBeNull();
    s.db.close();
  });

  it('ranks from the same mornings as the baseline: a day whose work came first is left out', async () => {
    const s = await setup();
    await baseline(s, 9);
    // day 10: a 7-iron work visit before the check, so no cold morning
    const t = START + 9 * DAY;
    s.at(t - 3_600_000);
    const work = await s.data.createSession({
      name: null,
      notes: null,
      startedAt: t - 3_600_000,
      environment: ENV,
      focusClubId: s.iron.id,
      visitKind: 'work',
      visitIndex: 1,
    });
    const m = measuredShot('w-1', { launchDirectionDeg: 0, pathDeg: 0 });
    await s.data.insertShot(work.id, s.iron.id, m, storedFlight(), {
      visitBall: 1,
      testBall: false,
    });
    await s.data.endSession(work.id);
    s.at(t);
    await check(s.data, s.iron.id, 300, t);
    await s.rank();
    // ten days played but only nine mornings: 90 balls ranked, none started
    expect(s.pick.wire()?.daysLeft).toBe(0);
    expect(
      s.pick.wire()?.misses.find((x) => x.id === 'startLine-average')?.balls,
    ).toBe(90);
    expect(
      await s.pick.start({
        clubId: s.iron.id,
        missId: 'startLine-average',
        move: 'path',
        lesson: null,
        cues: ['a', 'b'],
      }),
    ).toContain('10 are needed');
    s.db.close();
  });

  it('keeps the two clubs’ misses apart, prices once a check has ended, and pushes when done', async () => {
    const s = await setup();
    await baseline(s, 10, true);
    const driver = s.clubs.find((c) => c.name === 'Driver');
    await s.rank();
    const wire = s.pick.wire();
    const ids = wire?.misses.filter((x) => x.id === 'startLine-average');
    expect(ids?.map((x) => x.clubName).sort()).toEqual(['7 Iron', 'Driver']);
    expect(s.pushes()).toBe(1);
    // nothing new: no second ranking
    await s.rank();
    expect(s.pushes()).toBe(1);
    // a check under way changes nothing until it ends
    s.at(START + 10 * DAY);
    await s.data.createSession({
      name: null,
      notes: null,
      startedAt: START + 10 * DAY,
      environment: ENV,
      focusClubId: s.iron.id,
      visitKind: 'check',
      visitIndex: 1,
    });
    await s.rank();
    expect(s.pushes()).toBe(1);
    // the driver's start line chosen: a driver focus, coach target in its unit
    expect(
      await s.pick.start({
        clubId: driver?.id ?? '',
        missId: 'startLine-average',
        move: 'clubSpeed',
        lesson: {
          date: '2027-01-13',
          direction: 1,
          amount: 10,
          rebuild: false,
        },
        cues: ['smooth', 'tall finish'],
      }),
    ).toBeNull();
    const [focus] = await s.data.listFocuses();
    expect(focus.clubId).toBe(driver?.id);
    expect(focus.miss).toBe('startLine-average');
    // 10 mph faster, stored in m/s, from the 9 mornings before the lesson
    expect(focus.baselineMornings).toHaveLength(9);
    const avg = focus.baselineMornings.reduce((a, b) => a + b, 0) / 9;
    expect(focus.target - avg).toBeCloseTo(4.4704, 3);
    s.db.close();
  });
});
