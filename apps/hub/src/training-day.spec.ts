import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { DataStore, Environment, VisitKind } from '@golf/types';

import { measuredShot } from './testing/measured';
import { WedgeGameWire } from './shared/protocol';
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

  it('day 1: the 7-iron check is next; the wedge game waits until it is ready; no ball limit with no history', async () => {
    const { day, db } = await setup();
    const plan = await day.refresh(null);
    expect(plan.day).toBe(1);
    expect(plan.phase).toBe('baseline');
    expect(plan.visits.map((v) => [v.clubName, v.status])).toEqual([
      ['7 Iron', 'next'],
      ['Driver', 'later'],
      ['Pitching Wedge', 'later'],
      [null, 'waiting'],
      [null, 'waiting'],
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

  it('counts practice days with planned visits, rotates the third club, and caps the free visit at 10% over the largest recent day', async () => {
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
    // the planned visits need 37 balls and are never cut: no free balls
    expect(plan.freeBallsLeft).toBe(0);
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

  it('an unfinished check carries on at the next trip, with its numbering and no half-hour wait (§12)', async () => {
    const { data, idOf, day, at, db } = await setup();
    await visit(data, at, START, 'check', 1, idOf('7 Iron'), [40, 40, 40]);
    let plan = await day.refresh(null);
    expect(plan.visits[0]).toMatchObject({ status: 'next', firstBall: 4 });
    expect(plan.nextFrom).toBeNull();
    // the other 7 balls, on the next trip
    await visit(
      data,
      at,
      START + HOUR,
      'check',
      1,
      idOf('7 Iron'),
      Array(7).fill(40),
    );
    plan = await day.refresh(null);
    expect(plan.visits[0]).toMatchObject({ status: 'done', firstBall: 1 });
    expect(plan.nextFrom).not.toBeNull();
    db.close();
  });

  it('any other visit ended short stays short: the next trip starts the next planned visit (§12)', async () => {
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
    // only a check carries on: the free visit, ended after one ball, is done
    await visit(data, at, START + HOUR, 'free', 6, idOf('7 Iron'), [40]);
    const plan = await day.refresh(null);
    expect(plan.visits.find((v) => v.kind === 'free')?.status).toBe('done');
    db.close();
  });

  it('a visit with no ball did not happen', async () => {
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
    await visit(data, at, START + HOUR, 'free', 6, idOf('7 Iron'), []);
    const plan = await day.refresh(null);
    expect(plan.visits.find((v) => v.kind === 'free')?.status).not.toBe('done');
    db.close();
  });

  it('reads your usual visit length and visits a day from past days (§12)', async () => {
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
    // each visit ran 10 minutes, start to last ball; two visits that day
    expect(plan.visitStats).toMatchObject({ usualMin: 10, perDay: 2, days: 1 });
    expect(plan.offerTwoWorkVisits).toBe(false);
    db.close();
  });

  it('marks an off morning after the first baseline, with the drop in mph, and counts them (§12)', async () => {
    const { data, idOf, day, at, db } = await setup();
    const iron = idOf('7 Iron');
    const around = (c: number): number[] =>
      Array.from({ length: 10 }, (_, b) => c + (b % 2 ? 0.5 : -0.5));
    // the baseline and one more day: usual mornings around 40 m/s
    for (let d = 0; d < 11; d += 1) {
      await visit(
        data,
        at,
        START + d * DAY,
        'check',
        1,
        iron,
        around(40 + (d % 2) * 0.1),
      );
    }
    at(START + 10 * DAY + HOUR);
    let plan = await day.refresh(null);
    expect(plan.offMorning).toBeNull();
    expect(plan.offMorningsInWindow).toBe(0);
    // a morning 3 m/s slower
    await visit(data, at, START + 11 * DAY, 'check', 1, iron, around(37));
    plan = await day.refresh(null);
    expect(plan.offMorning?.measure).toBe('club');
    expect(plan.offMorning?.dropMph).toBeCloseTo(3.05 * 2.236936, 1);
    expect(plan.offMorningsInWindow).toBe(1);
    db.close();
  });

  it('judges no morning during the first baseline', async () => {
    const { data, idOf, day, at, db } = await setup();
    const iron = idOf('7 Iron');
    const around = (c: number): number[] =>
      Array.from({ length: 10 }, (_, b) => c + (b % 2 ? 0.5 : -0.5));
    for (let d = 0; d < 9; d += 1) {
      await visit(data, at, START + d * DAY, 'check', 1, iron, around(40));
    }
    await visit(data, at, START + 9 * DAY, 'check', 1, iron, around(35));
    const plan = await day.refresh(null);
    expect(plan.offMorning).toBeNull();
    db.close();
  });

  it("doesn't call this morning's plan tomorrow because yesterday was ended", async () => {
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
    at(START + DAY);
    const plan = await day.refresh(START + HOUR);
    expect(plan.tomorrow).toBeNull();
    db.close();
  });

  it('keeps the latest refresh when two overlap', async () => {
    const { data, idOf, day, at, db } = await setup();
    const first = day.refresh(null);
    await visit(
      data,
      at,
      START,
      'check',
      1,
      idOf('7 Iron'),
      Array(10).fill(40),
    );
    const second = day.refresh(null);
    await Promise.all([second, first]);
    expect(day.wire()?.ballsToday).toBe(10);
    db.close();
  });

  it('warm-up uses only the first 10 days, and a start line that never changes reads warmed up from ball 1', async () => {
    const { data, idOf, day, at, db } = await setup();
    // speeds as normal from ball 1; start lines scattered the same throughout
    let seed = 7;
    const noise = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647 - 0.5) * 4;
    };
    const hit = async (
      t: number,
      index: number,
      club: string,
      base: number,
      slowFirst: boolean,
    ): Promise<void> => {
      at(t);
      const s = await data.createSession({
        name: null,
        notes: null,
        startedAt: t,
        environment: ENV,
        focusClubId: idOf(club),
        visitKind: 'check',
        visitIndex: index,
      });
      for (let b = 1; b <= 10; b += 1) {
        at(t + b * 60_000);
        const speed = base + noise() * 0.3 - (slowFirst && b <= 4 ? 5 : 0);
        await data.insertShot(
          s.id,
          idOf(club),
          measuredShot(`${s.id}-${b}`, {
            clubSpeedMs: speed,
            ballSpeedMs: speed * 1.38,
            launchDirectionDeg: noise(),
          }),
          null,
          { visitBall: b, testBall: true },
        );
      }
      await data.endSession(s.id);
    };
    for (let d = 0; d < 12; d += 1) {
      // days 11 and 12 are very slow to warm up: they must not count
      await hit(START + d * DAY, 1, '7 Iron', 40, d >= 10);
      await hit(START + d * DAY + HOUR, 2, 'Driver', 46, d >= 10);
    }
    at(START + 12 * DAY);
    const plan = await day.refresh(null);
    const by = (m: string): number | null | undefined =>
      plan.warmUp?.find((w) => w.measure === m)?.warmedBy;
    expect(by('clubSpeed')).toBe(1);
    expect(by('startLine')).toBe(1);
    db.close();
  });

  it('the wedge game sets its two visits: 4 balls on its first day, 6 once there is a target to test', async () => {
    const { day, db } = await setup();
    const wedge = (
      testBalls: number,
      notReady: string | null,
    ): WedgeGameWire => ({
      stage: 'running',
      question: null,
      prediction: 'A',
      pairsDone: 0,
      pairsNeeded: 20,
      verdict: null,
      ready: notReady === null,
      notReady,
      slots: [1, 2].map((slot) => ({
        slot,
        balls: testBalls + 4,
        testBalls,
        done: false,
      })),
      wedges: [],
    });
    let plan = await day.refresh(null, wedge(0, null));
    let games = plan.visits.filter((v) => v.kind === 'wedge-game');
    expect(games.map((v) => [v.balls, v.testBalls, v.status, v.note])).toEqual([
      [4, [], 'later', null],
      [4, [], 'later', null],
    ]);
    plan = await day.refresh(null, wedge(2, null));
    games = plan.visits.filter((v) => v.kind === 'wedge-game');
    expect(games.map((v) => [v.balls, v.testBalls])).toEqual([
      [6, [1, 2]],
      [6, [1, 2]],
    ]);
    // done when its target has its practice balls, whatever the sessions
    const half = wedge(2, null);
    half.slots[0].done = true;
    plan = await day.refresh(null, half);
    expect(
      plan.visits.filter((v) => v.kind === 'wedge-game').map((v) => v.status),
    ).toEqual(['done', 'later']);
    plan = await day.refresh(
      null,
      wedge(0, 'First: your prediction for the question.'),
    );
    games = plan.visits.filter((v) => v.kind === 'wedge-game');
    expect(games.map((v) => [v.status, v.note])).toEqual([
      ['waiting', 'First: your prediction for the question.'],
      ['waiting', 'First: your prediction for the question.'],
    ]);
    db.close();
  });
});
