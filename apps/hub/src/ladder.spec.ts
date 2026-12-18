import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { flightModel } from '@golf/flight-model';
import { launchConditionsFrom } from '@golf/store';
import {
  ActiveVisit,
  Environment,
  FlightResult,
  ShotRecord,
  WedgeTarget,
} from '@golf/types';

import { Ladder } from './ladder';
import { measuredShot } from './testing/measured';
import { wristSwing } from './testing/wrist';

const ENV: Environment = { altitudeM: 0, temperatureC: 20, presetName: null };
const DAY = 24 * 3_600_000;
/** 4 January 2027, 10:00 local: today */
const TODAY = new Date(2027, 0, 4, 10).getTime();
const W52 = '52° Wedge';
const W56 = '56° Wedge';
const W60 = '60° Wedge';

let stored: FlightResult | null = null;
const flightOf = (carryM: number): FlightResult => {
  stored ??= flightModel.simulate(
    launchConditionsFrom(measuredShot('stored')),
    ENV,
  );
  return { ...stored, carryM };
};

async function setup() {
  const db = openNodeDatabase(':memory:');
  await runMigrations(db);
  let clock = TODAY - DAY;
  let id = 0;
  const data = createDataStore(db, {
    now: () => clock,
    newId: () => `id-${++id}`,
  });
  await seedDefaultClubs(data);
  const clubs = await data.listClubs();
  const idOf = (name: string): string => {
    const club = clubs.find((c) => c.name === name);
    if (!club) throw new Error(`no ${name}`);
    return club.id;
  };
  const session = await data.createSession({
    name: null,
    notes: null,
    startedAt: clock,
    environment: ENV,
  });
  let guid = 0;
  /** a wedge shot with a wrist reading */
  const swing = async (
    club: string,
    topDeg: number,
    carryM: number,
    tags: Parameters<typeof data.insertShot>[4] = {},
  ): Promise<ShotRecord> => {
    guid += 1;
    const shot = await data.insertShot(
      session.id,
      idOf(club),
      measuredShot(`g-${guid}`),
      flightOf(carryM),
      tags,
    );
    const wrist = wristSwing(topDeg);
    await data.attachWrist(shot.id, wrist);
    return { ...shot, wrist };
  };
  /** three full ladder reps: the wedge's anchor, on carry = 1.2·angle + 4 */
  const anchor = async (club: string, angles: number[]): Promise<void> => {
    for (const a of angles) {
      const shot = await swing(club, a, 1.2 * a + 4);
      await data.insertDrillRep({
        clubId: idOf(club),
        rung: 'full',
        shotId: shot.id,
        tMs: guid,
        topAngleDeg: a,
        topExtensionDeg: null,
        backswingMs: 720,
        downswingMs: 240,
        targetAngleDeg: null,
        outcome: 'calibrating',
        carryM: 1.2 * a + 4,
      });
    }
  };
  const ladder = new Ladder(data, clubs, () => clock);
  return {
    db,
    data,
    clubs,
    idOf,
    swing,
    anchor,
    ladder,
    at: (t: number) => {
      clock = t;
    },
  };
}

/** A wedge-game visit: two test balls at yesterday's target, then practice. */
const visitAt = (
  target: WedgeTarget,
  showAfter: 'ball' | 'visit',
): ActiveVisit => ({
  kind: 'wedge-game',
  index: 3,
  balls: 6,
  testBalls: [1, 2],
  showAfter: 'visit',
  restrapAfterBall: null,
  steps: [
    {
      fromBall: 1,
      clubId: target.clubId,
      targetM: 50,
      showAfter: 'visit',
      wedgeTargetId: null,
    },
    {
      fromBall: 3,
      clubId: target.clubId,
      targetM: target.carryM,
      showAfter,
      wedgeTargetId: target.id,
    },
  ],
});

/** Two test balls already hit: the next is the first practice ball. */
const twoHit = (shots: ShotRecord[]): ShotRecord[] => shots.slice(0, 2);

describe('the wedge ladder on the wedge game’s practice balls (§12)', () => {
  /** Yesterday: all three wedges anchored on carry = 1.2·angle + 4; the
      52° and 56° fits learned from wedge-game swings (no rung), the 60°'s
      not yet. */
  async function ready() {
    const s = await setup();
    await s.anchor(W52, [78, 80, 82]);
    await s.anchor(W56, [66, 68, 70]);
    await s.anchor(W60, [52, 54, 56]);
    const hit = [await s.swing(W52, 60, 76), await s.swing(W52, 62, 78.4)];
    await s.swing(W56, 48, 61.6);
    await s.swing(W56, 50, 64);
    s.at(TODAY);
    const target = (
      club: string,
      slot: number,
      option: 'A' | 'B' | null = null,
      experimentId: string | null = null,
    ) =>
      s.data.insertWedgeTarget({
        experimentId,
        day: '2027-01-04',
        clubId: s.idOf(club),
        carryM: 70,
        option,
        slot,
      });
    return { ...s, hit, target };
  }

  it('the angle from the learned fit and the hum of the nearest rung; nothing on test balls', async () => {
    const s = await ready();
    const t = await s.target(W52, 1);
    const u = await s.target(W56, 2);
    await s.ladder.refresh();
    const visit = visitAt(t, 'ball');
    expect(s.ladder.help(visit, [])).toBeNull();
    const help = s.ladder.help(visit, twoHit(s.hit));
    // 70 m on carry = 1.2·angle + 4: 55° with either wedge
    expect(help?.angleDeg).toBeCloseTo(55, 6);
    expect(help?.hum?.beats).toBeGreaterThan(0);
    expect(
      s.ladder.help(visitAt(u, 'ball'), twoHit(s.hit))?.angleDeg,
    ).toBeCloseTo(55, 6);
    s.db.close();
  });

  it('the angle goes to both targets or to neither: one wedge’s fit unlearned', async () => {
    const s = await ready();
    const t = await s.target(W52, 1);
    const u = await s.target(W60, 2);
    await s.ladder.refresh();
    for (const target of [t, u]) {
      const help = s.ladder.help(visitAt(target, 'ball'), twoHit(s.hit));
      expect(help?.angleDeg).toBeNull();
      expect(help?.hum).not.toBeNull();
    }
    // and no verdict without an angle shown
    const shot = await s.swing(W52, 70, 70, {
      wedgeTargetId: t.id,
      showAfter: 'ball',
    });
    expect(s.ladder.verdict([shot])).toBeNull();
    s.db.close();
  });

  it('the cue question: both options get the angle, only the hum option the hum', async () => {
    const s = await ready();
    const q6 = await s.data.createExperiment(6, 'A');
    const a = await s.target(W52, 1, 'A', q6.id);
    const b = await s.target(W56, 2, 'B', q6.id);
    await s.ladder.refresh();
    const helpA = s.ladder.help(visitAt(a, 'ball'), twoHit(s.hit));
    const helpB = s.ladder.help(visitAt(b, 'ball'), twoHit(s.hit));
    expect(helpA?.hum).not.toBeNull();
    expect(helpB?.hum).toBeNull();
    expect(helpA?.angleDeg).toBeCloseTo(55, 6);
    expect(helpB?.angleDeg).toBeCloseTo(55, 6);
    s.db.close();
  });

  it('nothing until every wedge has its full-swing anchor', async () => {
    const s = await setup();
    await s.anchor(W52, [78, 80, 82]);
    await s.anchor(W56, [66, 68, 70]);
    s.at(TODAY);
    const t = await s.data.insertWedgeTarget({
      experimentId: null,
      day: '2027-01-04',
      clubId: s.idOf(W52),
      carryM: 70,
      option: null,
      slot: 1,
    });
    await s.ladder.refresh();
    expect(s.ladder.help(visitAt(t, 'ball'), [])).toBeNull();
    s.db.close();
  });

  it('a refresh between the pair’s two inserts doesn’t freeze on one target', async () => {
    const s = await ready();
    const t = await s.target(W52, 1);
    await s.ladder.refresh();
    const u = await s.target(W60, 2);
    await s.ladder.refresh();
    // the 60°'s fit isn't learned: neither target gets the angle
    expect(
      s.ladder.help(visitAt(t, 'ball'), twoHit(s.hit))?.angleDeg,
    ).toBeNull();
    expect(s.ladder.help(visitAt(u, 'ball'), twoHit(s.hit))).not.toBeNull();
    s.db.close();
  });

  it('frozen when the targets are drawn: the morning’s anchors count, swings after the draw wait', async () => {
    const s = await setup();
    // this morning, before the draw: the anchors
    s.at(TODAY - 2 * 3_600_000);
    await s.anchor(W52, [78, 80, 82]);
    await s.anchor(W56, [66, 68, 70]);
    await s.anchor(W60, [52, 54, 56]);
    s.at(TODAY);
    const t = await s.data.insertWedgeTarget({
      experimentId: null,
      day: '2027-01-04',
      clubId: s.idOf(W52),
      carryM: 70,
      option: null,
      slot: 1,
    });
    // after the draw: two swings that would teach the 52° its fit
    s.at(TODAY + 60_000);
    const hit = [await s.swing(W52, 60, 76), await s.swing(W52, 62, 78.4)];
    // a hub started fresh sees the same as one that froze at the draw
    for (const ladder of [
      s.ladder,
      new Ladder(s.data, s.clubs, () => TODAY + 120_000),
    ]) {
      await ladder.refresh();
      const help = ladder.help(visitAt(t, 'ball'), hit);
      // the hum, from the morning's anchors; no angle until tomorrow
      expect(help?.hum).not.toBeNull();
      expect(help?.angleDeg).toBeNull();
    }
    s.db.close();
  });

  it('the instant response follows the experiment: only when numbers show each ball', async () => {
    const s = await ready();
    const t = await s.target(W52, 1);
    await s.target(W56, 2);
    await s.ladder.refresh();
    s.at(TODAY + 60_000);
    const over = await s.swing(W52, 70, 70, {
      wedgeTargetId: t.id,
      showAfter: 'ball',
    });
    expect(s.ladder.verdict([over])).toMatchObject({
      outcome: 'over',
      topAngleDeg: 70,
    });
    const hidden = await s.swing(W52, 70, 70, {
      wedgeTargetId: t.id,
      showAfter: 'visit',
    });
    expect(s.ladder.verdict([hidden])).toBeNull();
    const test = await s.swing(W52, 70, 70, {
      wedgeTargetId: t.id,
      showAfter: 'ball',
      testBall: true,
    });
    expect(s.ladder.verdict([test])).toBeNull();
    s.db.close();
  });
});
