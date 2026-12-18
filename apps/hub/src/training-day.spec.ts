import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { DataStore, Environment, VisitKind } from '@golf/types';

import { measuredShot } from './testing/measured';
import { resolvePlanClubs, TrainingDay } from './training-day';

const ENV: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 18 December 2026, 10:00 local */
const START = new Date(2026, 11, 18, 10).getTime();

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
  const idOf = (name: string): string => {
    const club = clubs.find((c) => c.name === name);
    if (!club) throw new Error(name);
    return club.id;
  };
  const day = new TrainingDay(data, clubs, () => clock);
  const at = (t: number): void => {
    clock = t;
  };
  return { db, data, clubs, idOf, day, at };
}

/** A planned visit hit at `t`, ending a minute per ball later. */
async function visit(
  data: DataStore,
  at: (t: number) => void,
  t: number,
  kind: VisitKind,
  index: number,
  clubId: string,
  speeds: readonly number[],
): Promise<void> {
  at(t);
  const s = await data.createSession({
    name: null,
    notes: null,
    startedAt: t,
    environment: ENV,
    focusClubId: clubId,
    visitKind: kind,
    visitIndex: index,
  });
  for (const [i, speed] of speeds.entries()) {
    at(t + (i + 1) * 60_000);
    await data.insertShot(
      s.id,
      clubId,
      measuredShot(`${s.id}-${i}`, {
        clubSpeedMs: speed,
        ballSpeedMs: speed * 1.38,
      }),
      null,
      { visitBall: i + 1, testBall: kind === 'check' },
    );
  }
  await data.endSession(s.id);
}

describe('the day plan in the hub (training design §1)', () => {
  it('finds the plan clubs by name', async () => {
    const { clubs, idOf, db } = await setup();
    expect(resolvePlanClubs(clubs)).toEqual({
      iron: idOf('7 Iron'),
      driver: idOf('Driver'),
      third: [idOf('Pitching Wedge'), idOf('4 Hybrid'), idOf('3 Wood')],
    });
    db.close();
  });

  it('day 1: the 7-iron check is next; the wedge game is not built yet; no ball limit with no history', async () => {
    const { day, db } = await setup();
    const plan = await day.refresh(null);
    expect(plan.day).toBe(1);
    expect(plan.phase).toBe('baseline');
    expect(plan.visits.map((v) => [v.clubName, v.status])).toEqual([
      ['7 Iron', 'next'],
      ['Driver', 'later'],
      ['Pitching Wedge', 'later'],
      [null, 'not-built'],
      [null, 'not-built'],
      [null, 'later'],
    ]);
    expect(plan.nextFrom).toBeNull();
    expect(plan.ballLimit).toBeNull();
    expect(plan.tomorrow).toBeNull();
    expect(plan.warmUp).toBeNull();
    db.close();
  });

  it('after the 7-iron check: the driver is next, from half an hour after it ended', async () => {
    const { data, idOf, day, at, db } = await setup();
    await visit(
      data,
      at,
      START,
      'check',
      1,
      idOf('7 Iron'),
      Array(10).fill(40),
    );
    const plan = await day.refresh(null);
    expect(plan.visits.slice(0, 2).map((v) => v.status)).toEqual([
      'done',
      'next',
    ]);
    expect(plan.nextFrom).toBe(START + 10 * 60_000 + 30 * 60_000);
    expect(plan.ballsToday).toBe(10);
    db.close();
  });

  it('counts practice days with planned visits, rotates the third club, and limits the balls to 10% over the largest recent day', async () => {
    const { data, idOf, day, at, db } = await setup();
    await visit(
      data,
      at,
      START,
      'check',
      1,
      idOf('7 Iron'),
      Array(10).fill(40),
    );
    await visit(
      data,
      at,
      START + HOUR,
      'check',
      2,
      idOf('Driver'),
      Array(10).fill(45),
    );
    at(START + DAY);
    const plan = await day.refresh(null);
    expect(plan.day).toBe(2);
    expect(plan.visits[2].clubName).toBe('4 Hybrid');
    expect(plan.ballLimit).toBe(22);
    expect(plan.visits[0].status).toBe('next');
    db.close();
  });

  it("shows tomorrow's plan once today is ended", async () => {
    const { data, idOf, day, at, db } = await setup();
    await visit(
      data,
      at,
      START,
      'check',
      1,
      idOf('7 Iron'),
      Array(10).fill(40),
    );
    const plan = await day.refresh(START + HOUR);
    expect(plan.tomorrow?.day).toBe(2);
    expect(plan.tomorrow?.visits[2].clubName).toBe('4 Hybrid');
    db.close();
  });

  it('after 10 baseline days, says how many balls it takes to warm up, together and per club', async () => {
    const { data, idOf, day, at, db } = await setup();
    // cold: balls 1 and 2 slow, then normal (with a little spread)
    const speeds = (base: number): number[] => [
      base - 3,
      base - 1.5,
      base + 0.2,
      base - 0.1,
      base,
      base + 0.5,
      base - 0.5,
      base + 0.4,
      base - 0.4,
      base,
    ];
    for (let d = 0; d < 10; d += 1) {
      const t = START + d * DAY;
      await visit(
        data,
        at,
        t,
        'check',
        1,
        idOf('7 Iron'),
        speeds(40 + d * 0.3),
      );
      await visit(
        data,
        at,
        t + HOUR,
        'check',
        2,
        idOf('Driver'),
        speeds(46 - d * 0.2),
      );
    }
    at(START + 10 * DAY);
    const plan = await day.refresh(null);
    expect(plan.baselineDaysDone).toBe(10);
    expect(plan.phase).toBe('plain');
    const speed = plan.warmUp?.find((w) => w.measure === 'clubSpeed');
    expect(speed?.enough).toBe(true);
    expect(speed?.warmedBy).toBe(3);
    expect(speed?.byClub.map((c) => [c.clubName, c.warmedBy])).toEqual([
      ['7 Iron', 3],
      ['Driver', 3],
    ]);
    expect(plan.warmUp?.map((w) => w.measure)).toEqual([
      'clubSpeed',
      'ballSpeed',
      'smash',
      'startLine',
    ]);
    db.close();
  });
});
