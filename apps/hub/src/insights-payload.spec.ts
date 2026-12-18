import { SqlDatabase, loadShotHistory } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import {
  DEFAULT_INSIGHTS_CONFIG,
  InsightShot,
  SyntheticBucketSpec,
  analyzeShots,
  generateSyntheticShots,
  serializeReport,
  toInsightShots,
} from '@golf/insights';
import { FakeTcpFactory, FakeUdpFactory } from '@golf/monitor/testing';
import {
  Club,
  DataStore,
  Environment,
  FlightResult,
  MeasuredShot,
  Session,
} from '@golf/types';

import { buildInsightsPayload } from './insights-payload';
import { createHubServices } from './services';

/**
 * The insights payload end to end through the hub: real SQLite, the real hub
 * composition root, synthetic-but-persisted shots. Proves the payload is
 * exactly the engine's report over the stored history, and that building it
 * writes nothing.
 */

const ENVIRONMENT: Environment = {
  altitudeM: 0,
  temperatureC: 20,
  presetName: null,
};

const SESSIONS = 4;
const SHOTS_PER_SESSION = 30;

/**
 * A 120-shot 7-iron/stock history with a planted low-smash failure whose
 * mechanism is club speed. That combination is what makes (low-smash,
 * clubSpeedMs) minable at all: smash and ballSpeedMs are tautological for a
 * low-smash mode — they restate the miss — and the engine's config excludes
 * them, so club speed is the metric left carrying the signal.
 *
 * The shift looks enormous because `shiftSigma` is denominated in the
 * GENERATOR's club-speed σ, which is the independent ball-speed noise alone
 * (≈0.19 m/s). Club speed is derived as ballSpeed/smash, so its actual spread
 * in the stream is dominated by the smash draw and runs about 4× that — −12
 * generator-σ is roughly a 3σ move in the data the engine sees.
 */
const SPEC: SyntheticBucketSpec = {
  clubId: '7-iron',
  clubCategory: 'iron',
  intent: 'stock',
  sessions: SESSIONS,
  shotsPerSession: SHOTS_PER_SESSION,
  carryMeanM: 150,
  carrySdM: 4.5,
  smashMean: 1.35,
  smashSd: 0.02,
  offlineSdM: 6,
  seed: 20260730,
  planted: {
    failureFraction: 0.25,
    failureMode: 'low-smash',
    affectedMetric: 'clubSpeedMs',
    shiftSigma: -12,
  },
};

/** The exact smash the generator forces onto a planted shot. Nothing else in
    the stream lands anywhere near it (unplanted smash is 1.35 ± 0.02), so it
    is a reliable "was this shot planted?" test that does not reach into the
    generator's indexing. */
const PLANTED_SMASH =
  DEFAULT_INSIGHTS_CONFIG.greatShot.smashCeiling.iron *
  DEFAULT_INSIGHTS_CONFIG.failureModes.lowSmashFactor *
  0.92;

/** Metres of offline the plant additionally costs. See `plantedShots`. */
const PLANT_OFFLINE_PUSH_M = 18;

/**
 * §6.6 gate: a metric is only a variance driver if its SPREAD drives the
 * outcome's spread. The stock generator leaves offline as independent noise,
 * so no delivery metric would ever classify as a variance driver.
 *
 * So the fixture makes the plant cost something: the same shots that lose
 * club speed also miss offline. That is the mechanism the gate is designed to
 * find — a wandering delivery that shows up in the result — and it is what a
 * real low-smash-through-speed miss looks like.
 */
function plantedShots(): InsightShot[] {
  const shots = generateSyntheticShots(SPEC);
  for (const shot of shots) {
    if (shot.smash === null || shot.smash > PLANTED_SMASH + 0.01) continue;
    if (shot.offlineM !== null) shot.offlineM += PLANT_OFFLINE_PUSH_M;
  }
  return shots;
}

/**
 * Project an engine shot back into the persisted shape. Only the fields the
 * engine reads carry the fixture's values; the rest are plausible constants.
 *
 * Face impact is filled with a small ±2.4 mm sawtooth on a period coprime to
 * the plant's, so the strike criterion passes for every shot (well inside the
 * 12 mm great-shot radius) without correlating with the plant — a strike
 * pattern that tracked the plant would add a finding the fixture never
 * intended.
 */
function toMeasured(shot: InsightShot, index: number): MeasuredShot {
  const strikeMm = ((index % 7) - 3) * 0.8;
  return {
    shotGuid: shot.id,
    handedness: shot.handedness,
    impactTimestamp: shot.ts,
    ball: {
      speedMs: shot.ballSpeedMs,
      launchAngleDeg: shot.launchDeg,
      launchDirectionDeg: shot.launchDirDeg,
      backspinRpm: shot.backspinRpm,
      sidespinRpm: shot.sidespinRpm,
      rollspinRpm: shot.backspinRpm,
      spinAssurance: 90,
    },
    club: {
      speedMs: shot.clubSpeedMs ?? 0,
      pathDeg: 1.1,
      faceAngleDeg: 0.4,
      attackAngleDeg: -4.2,
      loftDeg: 34,
      lieDeg: 0.2,
      faceImpactHMm: strikeMm,
      faceImpactVMm: -strikeMm,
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
    smashFactor: shot.smash,
    shotImgPath: null,
  };
}

function toFlight(shot: InsightShot): FlightResult {
  const carryM = shot.carryM ?? 0;
  const offlineM = shot.offlineM ?? 0;
  return {
    path: [],
    carryM,
    totalM: shot.totalM ?? carryM,
    apexM: shot.apexM ?? 0,
    descentDeg: 44,
    flightTimeS: 5.6,
    offlineM,
    curveM: shot.curveM ?? 0,
    landing: { x: carryM, z: offlineM },
    rolloutM: 4,
    computed: true,
  };
}

const DAY_MS = 86_400_000;

/**
 * Persist the fixture as 4 real sessions of 30 shots against one real club,
 * each session on its own practice day: the engine reads the day off a shot's
 * `capturedAt`, and its persistence gate counts practice days. `insertShot`
 * stamps the wall clock, so the generator's timeline is written back over it.
 */
async function seedHistory(
  db: SqlDatabase,
  data: DataStore,
  club: Club,
): Promise<void> {
  const shots = plantedShots();
  const shotTs = (i: number): number =>
    shots[i].ts + Math.floor(i / SHOTS_PER_SESSION) * DAY_MS;
  const sessions: Session[] = [];
  for (let s = 0; s < SESSIONS; s += 1) {
    sessions.push(
      await data.createSession({
        name: `session-${s}`,
        notes: null,
        startedAt: shotTs(s * SHOTS_PER_SESSION),
        environment: ENVIRONMENT,
        defaultIntent: 'stock',
      }),
    );
  }
  for (let i = 0; i < shots.length; i += 1) {
    const record = await data.insertShot(
      sessions[Math.floor(i / SHOTS_PER_SESSION)].id,
      club.id,
      toMeasured(shots[i], i),
      toFlight(shots[i]),
      { intent: 'stock', warmup: false },
    );
    await db.runAsync('UPDATE shots SET captured_at = ? WHERE id = ?', [
      shotTs(i),
      record.id,
    ]);
  }
}

describe('buildInsightsPayload', () => {
  it('is the engine report over the persisted history, and writes nothing', async () => {
    const db = openNodeDatabase(':memory:');
    const services = await createHubServices({
      db,
      tcp: new FakeTcpFactory(),
      udp: new FakeUdpFactory(),
      onError: (err) => {
        throw err;
      },
    });
    const { data } = services;

    const clubs = await data.listClubs();
    const club = clubs.find((c) => c.name === '7 Iron');
    if (club === undefined) throw new Error('expected a seeded 7 Iron');
    await seedHistory(db, data, club);

    const history = await loadShotHistory(data);
    const expected = serializeReport(
      analyzeShots(toInsightShots(history.shots, history.clubs)),
      history.clubs,
    );

    const first = await buildInsightsPayload(data);
    expect(first).toEqual(expected);

    // The planted miss reaches the wire as a finding on its bucket.
    expect(
      first.findings.some(
        (f) =>
          f.club_id === club.id &&
          f.failure_mode === 'low-smash' &&
          f.metric === 'clubSpeedMs',
      ),
    ).toBe(true);
    const bucket = first.buckets.find(
      (b) => b.club_id === club.id && b.intent === 'stock',
    );
    expect(bucket).toBeDefined();
    expect(bucket!.n_total).toBe(SESSIONS * SHOTS_PER_SESSION);
    expect(bucket!.variance_drivers).toContain('clubSpeedMs');

    // Read-only: a second build over the same store gives the same answer.
    expect(await buildInsightsPayload(data)).toEqual(first);

    services.monitor.disconnect();
    db.close();
  });
});
