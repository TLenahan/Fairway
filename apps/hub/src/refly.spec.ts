import { createDataStore, runMigrations, seedDefaultClubs } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { flightModel } from '@golf/flight-model';
import { launchConditionsFrom } from '@golf/store';
import { Environment, MeasuredShot } from '@golf/types';

import { reflySeaLevelSessions } from './refly';

const SEA: Environment = { altitudeM: 0, temperatureC: 20, presetName: null };
const GARAGE: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};

/** both seeded sessions start before it; a third, later one does not */
const CUTOFF = 10;

const measured = (guid: string, i: number): MeasuredShot => ({
  shotGuid: guid,
  handedness: 'right',
  impactTimestamp: i,
  ball: {
    speedMs: 54.5 + i,
    launchAngleDeg: 18.2,
    launchDirectionDeg: -1.1,
    backspinRpm: 6100,
    sidespinRpm: 250,
    rollspinRpm: 6105,
    spinAssurance: 90,
  },
  club: {
    speedMs: 39.5,
    pathDeg: 1.1,
    faceAngleDeg: 0.4,
    attackAngleDeg: -4.2,
    loftDeg: 33.5,
    lieDeg: 0.2,
    faceImpactHMm: null,
    faceImpactVMm: null,
  },
  assurance: {
    spin: 90,
    clubSpeed: 80,
    clubPath: 80,
    faceAngle: 80,
    attackAngle: 80,
    loftAngle: 80,
    lieAngle: 80,
    faceImpactLateral: 80,
    faceImpactVertical: 80,
    clubCalcMethod: null,
  },
  smashFactor: 1.38,
  shotImgPath: null,
});

async function seeded() {
  const db = openNodeDatabase(':memory:');
  await runMigrations(db);
  const data = createDataStore(db);
  await seedDefaultClubs(data);
  const [club] = await data.listClubs();
  const old = await data.createSession({
    name: null,
    notes: null,
    startedAt: 1,
    environment: SEA,
  });
  const recent = await data.createSession({
    name: null,
    notes: null,
    startedAt: 2,
    environment: GARAGE,
  });
  for (const [session, env] of [
    [old, SEA],
    [recent, GARAGE],
  ] as const) {
    for (let i = 0; i < 3; i += 1) {
      const m = measured(`${session.id}-${i}`, i);
      await data.insertShot(
        session.id,
        club.id,
        m,
        flightModel.simulate(launchConditionsFrom(m), env),
      );
    }
  }
  // a wedge-drill rep joined to the first sea-level shot
  const [first] = await data.listShots(old.id);
  const rep = await data.insertDrillRep({
    clubId: club.id,
    rung: 'full',
    shotId: first.id,
    tMs: 1,
    topAngleDeg: 61,
    topExtensionDeg: null,
    backswingMs: 740,
    downswingMs: 250,
    targetAngleDeg: null,
    outcome: 'calibrating',
    carryM: first.flight?.carryM ?? null,
  });
  // a range trip after the cut-off, truly at sea level
  const trip = await data.createSession({
    name: null,
    notes: null,
    startedAt: CUTOFF + 1,
    environment: SEA,
  });
  const tm = measured(`${trip.id}-0`, 0);
  await data.insertShot(
    trip.id,
    club.id,
    tm,
    flightModel.simulate(launchConditionsFrom(tm), SEA),
  );
  return { db, data, old, recent, trip, club, rep, first };
}

describe('re-flying sea-level shots at the garage altitude (§10 row 1)', () => {
  it('a dry run reports the sea-level sessions and changes nothing', async () => {
    const { db, data, old } = await seeded();
    const before = await data.listShots(old.id);
    const report = await reflySeaLevelSessions(
      data,
      flightModel,
      GARAGE,
      CUTOFF,
      false,
    );
    expect(report.applied).toBe(false);
    expect(report.sessions.map((s) => s.sessionId)).toEqual([old.id]);
    expect(report.sessions[0].shots).toBe(3);
    // thinner air: farther, by a few to a dozen percent for this iron
    expect(report.sessions[0].medianCarryChangePct).toBeGreaterThan(2);
    expect(report.sessions[0].medianCarryChangePct).toBeLessThan(20);
    expect(await data.listShots(old.id)).toEqual(before);
    expect((await data.getSession(old.id))?.environment).toEqual(SEA);
    db.close();
  });

  it('applied, it re-flies those shots, re-files the session, and has nothing left to do', async () => {
    const { db, data, old, recent, trip, club, rep, first } = await seeded();
    const recentBefore = await data.listShots(recent.id);
    await reflySeaLevelSessions(data, flightModel, GARAGE, CUTOFF, true);

    const shots = await data.listShots(old.id);
    for (const shot of shots) {
      const expected = flightModel.simulate(
        launchConditionsFrom(shot.measured),
        GARAGE,
      );
      expect(shot.flight?.carryM).toBeCloseTo(expected.carryM, 6);
    }
    expect((await data.getSession(old.id))?.environment).toEqual(GARAGE);
    expect(await data.listShots(recent.id)).toEqual(recentBefore);
    expect((await data.getSession(trip.id))?.environment).toEqual(SEA);
    const [repAfter] = await data.listDrillReps([club.id]);
    const firstAfter = shots.find((s) => s.id === first.id);
    expect(repAfter.id).toBe(rep.id);
    expect(repAfter.carryM).toBeCloseTo(firstAfter?.flight?.carryM ?? 0, 6);
    expect(repAfter.carryM).not.toBeCloseTo(rep.carryM ?? 0, 1);

    const again = await reflySeaLevelSessions(
      data,
      flightModel,
      GARAGE,
      CUTOFF,
      true,
    );
    expect(again.sessions).toEqual([]);
    db.close();
  });
});
