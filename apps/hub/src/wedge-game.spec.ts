import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { seededRng } from '@golf/training';
import { DataStore, Environment, FlightResult } from '@golf/types';

import { measuredShot } from './testing/measured';
import { WedgeGame } from './wedge-game';

const ENV: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};
const YD = 0.9144;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 18 December 2026, 10:00 local */
const START = new Date(2026, 11, 18, 10).getTime();

const flight = (carryM: number): FlightResult => ({
  path: [],
  carryM,
  totalM: carryM,
  apexM: 10,
  descentDeg: 45,
  flightTimeS: 4,
  offlineM: 0,
  curveM: 0,
  landing: { x: 0, z: carryM },
  rolloutM: 0,
  computed: true,
});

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
  const game = new WedgeGame(data, clubs, () => clock, seededRng(9));
  const at = (t: number): void => {
    clock = t;
  };
  return { db, data, clubs, idOf, game, at, now: () => clock };
}

let guid = 0;
/** A session at the clock's time with these balls: [club, carry, tags]. */
async function hit(
  data: DataStore,
  at: (t: number) => void,
  now: () => number,
  balls: {
    clubId: string;
    carryM: number;
    targetM?: number | null;
    wedgeTargetId?: string | null;
    testBall?: boolean;
  }[],
): Promise<void> {
  const start = now();
  const s = await data.createSession({
    name: null,
    notes: null,
    startedAt: start,
    environment: ENV,
    // a visit makes it a practice day
    visitKind: 'free',
    visitIndex: 6,
  });
  for (const [i, b] of balls.entries()) {
    at(start + (i + 1) * 60_000);
    guid += 1;
    await data.insertShot(
      s.id,
      b.clubId,
      measuredShot(`w-${guid}`),
      flight(b.carryM),
      {
        callTargetM: b.targetM ?? null,
        wedgeTargetId: b.wedgeTargetId ?? null,
        testBall: b.testBall ?? false,
      },
    );
  }
  await data.endSession(s.id);
}

const fullSwings = async (
  data: DataStore,
  at: (t: number) => void,
  now: () => number,
  idOf: (n: string) => string,
): Promise<void> => {
  const full: [string, number][] = [
    ['52° Wedge', 95],
    ['56° Wedge', 80],
    ['60° Wedge', 68],
  ];
  await hit(
    data,
    at,
    now,
    full.flatMap(([name, yd]) =>
      [yd - 1, yd, yd + 1].map((c) => ({ clubId: idOf(name), carryM: c * YD })),
    ),
  );
};

describe('the wedge game and its experiment (training design §5)', () => {
  it('waits for 3 full swings with each wedge, then for your prediction', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    let wire = await game.wire();
    expect(wire.ready).toBe(false);
    expect(wire.notReady).toContain('52° Wedge');
    expect(await game.startVisit(1)).toBeNull();
    await fullSwings(data, at, now, idOf);
    wire = await game.wire();
    expect(
      wire.wedges.map((w) => Math.round((w.fullCarryM ?? 0) / YD)),
    ).toEqual([95, 80, 68]);
    expect(wire.stage).toBe('predict');
    expect(wire.question?.number).toBe(1);
    expect(wire.notReady).toContain('prediction');
    await game.predict('B');
    wire = await game.wire();
    expect(wire).toMatchObject({
      stage: 'running',
      prediction: 'B',
      ready: true,
      pairsDone: 0,
    });
    db.close();
  });

  it('day 1: the first wedge visit draws both targets; each visit practises its own, numbers as its option says', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    await fullSwings(data, at, now, idOf);
    await game.predict('A');
    at(START + HOUR);
    const one = await game.startVisit(1);
    const targets = await data.listWedgeTargets();
    expect(targets).toHaveLength(2);
    expect(new Set(targets.map((t) => t.option))).toEqual(new Set(['A', 'B']));
    expect(one).toMatchObject({ balls: 4, testBalls: [] });
    const first = targets.find((t) => t.slot === 1);
    expect(one?.steps).toEqual([
      {
        fromBall: 1,
        clubId: first?.clubId,
        targetM: first?.carryM,
        showAfter: first?.option === 'A' ? 'ball' : 'visit',
        wedgeTargetId: first?.id,
      },
    ]);
    // the second visit doesn't draw again
    const two = await game.startVisit(2);
    expect((await data.listWedgeTargets()).length).toBe(2);
    expect(two?.steps[0].wedgeTargetId).toBe(
      targets.find((t) => t.slot === 2)?.id,
    );
    // a visit is done once its target has its 4 practice balls
    const t1 = targets.find((t) => t.slot === 1);
    if (!t1) throw new Error('no slot 1');
    await hit(
      data,
      at,
      now,
      Array.from({ length: 3 }, () => ({
        clubId: t1.clubId,
        carryM: t1.carryM,
        wedgeTargetId: t1.id,
      })),
    );
    expect((await game.wire()).slots.map((s) => s.done)).toEqual([
      false,
      false,
    ]);
    await hit(data, at, now, [
      { clubId: t1.clubId, carryM: t1.carryM, wedgeTargetId: t1.id },
    ]);
    expect((await game.wire()).slots.map((s) => s.done)).toEqual([true, false]);
    db.close();
  });

  it('a double tap draws one pair and starts one question', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    await fullSwings(data, at, now, idOf);
    await Promise.all([game.predict('A'), game.predict('B')]);
    expect(await data.listExperiments()).toHaveLength(1);
    at(START + HOUR);
    await Promise.all([game.startVisit(1), game.startVisit(1)]);
    expect(await data.listWedgeTargets()).toHaveLength(2);
    db.close();
  });

  it('distances practised in the ladder drill count as used for the 5-yd rule', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    await fullSwings(data, at, now, idOf);
    await game.predict('A');
    // yesterday's ladder reps every 4 yd from 20 yd up on all three wedges,
    // in a drill session with no visit, leave no carry 5 yd clear of them
    // a plain drill session: no visit that day
    at(START - DAY);
    for (const name of ['52° Wedge', '56° Wedge', '60° Wedge']) {
      for (let yd = 20; yd <= 100; yd += 4) {
        await data.insertDrillRep({
          clubId: idOf(name),
          rung: 'mid',
          shotId: null,
          tMs: now(),
          topAngleDeg: 90,
          topExtensionDeg: null,
          backswingMs: 800,
          downswingMs: 250,
          targetAngleDeg: null,
          outcome: 'match',
          carryM: yd * YD,
        });
      }
    }
    at(START + HOUR);
    const wire = await game.wire();
    expect(wire.ready).toBe(false);
    expect(wire.notReady).toContain('5 yd clear');
    expect(await game.startVisit(1)).toBeNull();
    db.close();
  });

  it('a visit ended part way through its test balls asks only for the rest', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    await fullSwings(data, at, now, idOf);
    await game.predict('A');
    at(START + HOUR);
    await game.startVisit(1);
    const [t1, t2] = await data.listWedgeTargets();
    for (const t of [t1, t2]) {
      await hit(
        data,
        at,
        now,
        Array.from({ length: 4 }, () => ({
          clubId: t.clubId,
          carryM: t.carryM,
          wedgeTargetId: t.id,
        })),
      );
    }
    at(START + DAY + HOUR);
    await game.startVisit(1);
    await hit(data, at, now, [
      {
        clubId: t1.clubId,
        carryM: t1.carryM,
        wedgeTargetId: t1.id,
        testBall: true,
      },
    ]);
    expect((await game.wire()).slots[0]).toMatchObject({
      balls: 5,
      testBalls: 1,
    });
    const again = await game.startVisit(1);
    expect(again).toMatchObject({ balls: 5, testBalls: [1] });
    expect(again?.steps[1].fromBall).toBe(2);
    db.close();
  });

  it('the next practice day opens each visit with 2 cold test balls at that slot’s target', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    await fullSwings(data, at, now, idOf);
    await game.predict('A');
    at(START + HOUR);
    await game.startVisit(1);
    const [t1, t2] = await data.listWedgeTargets();
    for (const t of [t1, t2]) {
      await hit(
        data,
        at,
        now,
        Array.from({ length: 4 }, () => ({
          clubId: t.clubId,
          carryM: t.carryM,
          targetM: t.carryM,
          wedgeTargetId: t.id,
        })),
      );
    }
    at(START + 2 * DAY); // a day missed: the test waits
    expect((await game.wire()).slots).toEqual([
      { slot: 1, balls: 6, testBalls: 2, done: false },
      { slot: 2, balls: 6, testBalls: 2, done: false },
    ]);
    const visit = await game.startVisit(1);
    const today = (await data.listWedgeTargets()).filter(
      (t) => t.drawnAt > t2.drawnAt,
    );
    expect(visit?.testBalls).toEqual([1, 2]);
    expect(visit?.steps[0]).toEqual({
      fromBall: 1,
      clubId: t1.clubId,
      targetM: t1.carryM,
      showAfter: 'visit',
      wedgeTargetId: t1.id,
    });
    expect(visit?.steps[1]).toMatchObject({
      fromBall: 3,
      wedgeTargetId: today.find((t) => t.slot === 1)?.id,
    });
    // today's targets keep 5 yd clear of the last ones on the same wedge
    for (const t of today) {
      for (const old of [t1, t2].filter((o) => o.clubId === t.clubId)) {
        expect(Math.abs(t.carryM - old.carryM)).toBeGreaterThanOrEqual(
          5 * YD - 1e-9,
        );
      }
    }
    db.close();
  });

  it('shows nothing of how it is going, then one verdict after 20 pairs; Done ends it and the game runs on plain', async () => {
    const { data, idOf, game, at, now, db } = await setup();
    await fullSwings(data, at, now, idOf);
    await game.predict('same');
    // 21 practice days: each draws a pair, practises it, and tests the last;
    // option B is always closer the next day
    for (let d = 0; d <= 20; d += 1) {
      at(START + d * DAY + HOUR);
      for (const slot of [1, 2]) {
        const visit = await game.startVisit(slot);
        if (!visit) throw new Error(`day ${d}: no visit`);
        const targets = await data.listWedgeTargets();
        const balls = [];
        for (let b = 1; b <= visit.balls; b += 1) {
          const step = [...visit.steps].reverse().find((s) => s.fromBall <= b);
          if (!step?.wedgeTargetId) throw new Error('no step');
          const target = targets.find((t) => t.id === step.wedgeTargetId);
          const test = visit.testBalls.includes(b);
          const miss = test ? (target?.option === 'B' ? 0.04 : 0.12) : 0.08;
          balls.push({
            clubId: step.clubId,
            carryM: (step.targetM ?? 0) * (1 + (b % 2 ? miss : -miss)),
            targetM: step.targetM,
            wedgeTargetId: step.wedgeTargetId,
            testBall: test,
          });
        }
        await hit(data, at, now, balls);
      }
      const wire = await game.wire();
      expect(wire.verdict === null).toBe(d < 20);
      expect(wire.pairsDone).toBe(d);
    }
    const wire = await game.wire();
    expect(wire.stage).toBe('verdict');
    expect(wire.verdict).toMatchObject({
      kind: 'better',
      option: 'B',
      pairs: 20,
    });
    await game.close();
    const after = await game.wire();
    expect(after.stage).toBe('plain');
    // the 21st day's pair was drawn after all 20 were in hand: no option
    const last = (await data.listWedgeTargets()).slice(-2);
    expect(last.map((t) => [t.experimentId, t.option])).toEqual([
      [null, null],
      [null, null],
    ]);
    db.close();
  });
});
