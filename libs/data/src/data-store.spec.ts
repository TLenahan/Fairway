import {
  Clip,
  DrillRep,
  FlightResult,
  MeasuredShot,
  TrainingBlock,
  WristShot,
} from '@golf/types';

import { createDataStore, DuplicateShotError } from './data-store';
import { runMigrations } from './migrations';
import { seedDefaultClubs } from './seed-runner';
import { DEFAULT_CLUBS } from './seed';
import { openTestDatabase } from './testing/better-sqlite3-adapter';

const measured = (
  guid: string,
  faceAngle: number | null = null,
): MeasuredShot => ({
  shotGuid: guid,
  handedness: 'right',
  impactTimestamp: 1783975921445500,
  ball: {
    speedMs: 26.092,
    launchAngleDeg: 25.63,
    launchDirectionDeg: -2.011,
    backspinRpm: 6918.153,
    sidespinRpm: 1396.358,
    rollspinRpm: 1028.395,
    spinAssurance: 97,
  },
  club: {
    speedMs: 25.357,
    pathDeg: -1.867,
    faceAngleDeg: faceAngle,
    attackAngleDeg: -6.2,
    loftDeg: null,
    lieDeg: null,
    faceImpactHMm: null,
    faceImpactVMm: null,
  },
  assurance: {
    spin: 97,
    clubSpeed: 95,
    clubPath: 95,
    faceAngle: faceAngle === null ? 0 : 90,
    attackAngle: 95,
    loftAngle: 0,
    lieAngle: 0,
    faceImpactLateral: 0,
    faceImpactVertical: 0,
    clubCalcMethod: 2,
  },
  smashFactor: 1.028986,
  shotImgPath: null,
});

const flight: FlightResult = {
  path: [
    { t: 0, x: 0, y: 0, z: 0 },
    { t: 1, x: 50, y: 15, z: -1 },
  ],
  carryM: 132.4,
  totalM: 138.9,
  apexM: 24.1,
  descentDeg: 46.2,
  flightTimeS: 5.4,
  offlineM: -3.1,
  curveM: -1.2,
  landing: { x: 132.4, z: -3.1 },
  rolloutM: 6.5,
  computed: true,
};

const env = {
  altitudeM: 1849,
  temperatureC: null,
  presetName: 'Home ~6,000 ft',
};

const wristFixture: WristShot = {
  tImpactMs: 1783975921445,
  durationMs: 780,
  peakAngularSpeedDegS: 645.2,
  calibrated: false,
  addressHeldMs: 1800,
  backswingMs: 500,
  topPauseMs: 0,
  downswingMs: 445,
  address: {
    tMs: 1783975920500,
    tDevS: 12.5,
    angularSpeedDegS: 12,
    angles: { extensionDeg: null, deviationDeg: null, rotationDeg: null },
    rotVecDeg: [16.1, -47.8, -4.5],
    rotVecFromAddressDeg: [0, 0, 0],
  },
  top: {
    tMs: 1783975921000,
    tDevS: 13.0,
    angularSpeedDegS: 40,
    angles: { extensionDeg: null, deviationDeg: null, rotationDeg: null },
    rotVecDeg: [14.1, 13.1, -3.0],
    rotVecFromAddressDeg: [-2.0, 60.9, 1.5],
  },
  impact: {
    tMs: 1783975921445,
    tDevS: 13.445,
    angularSpeedDegS: 645.2,
    angles: { extensionDeg: null, deviationDeg: null, rotationDeg: null },
    rotVecDeg: [10.6, 40.2, -3.9],
    rotVecFromAddressDeg: [-5.5, 88.0, 0.6],
  },
  shock: { tMs: 1783975921445, offsetFromImpactMs: 0, peakAbsLsb: 5123 },
};

const drillRepInput = (
  clubId: string,
  overrides: Partial<Omit<DrillRep, 'id' | 'createdAt'>> = {},
): Omit<DrillRep, 'id' | 'createdAt'> => ({
  clubId,
  rung: 'full',
  shotId: null,
  tMs: 1783975921445,
  topAngleDeg: 61.4,
  topExtensionDeg: null,
  backswingMs: 742,
  downswingMs: 251,
  targetAngleDeg: null,
  outcome: 'calibrating',
  carryM: null,
  ...overrides,
});

const clipInput = (
  shotId: string,
  sessionId: string,
  overrides: Partial<Omit<Clip, 'id' | 'createdAt'>> = {},
): Omit<Clip, 'id' | 'createdAt'> => ({
  shotId,
  sessionId,
  source: 'phone',
  view: 'down_the_line',
  path: `${sessionId}/clip-a.mp4`,
  bytes: 8_400_000,
  durationMs: 6_000,
  fps: 120,
  width: 1920,
  height: 1080,
  sync: 'coarse',
  impactOffsetMs: null,
  capturedAt: 5_000,
  ...overrides,
});

/** A finding-sourced block by default; overrides make it a program block. */
const trainingBlockInput = (
  overrides: Partial<Omit<TrainingBlock, 'id' | 'createdAt'>> = {},
): Omit<TrainingBlock, 'id' | 'createdAt'> => ({
  source: 'finding',
  findingKey: 'club-1|stock|thin|carryM',
  drillId: 'ladder',
  drillVersion: 1,
  clubId: null,
  intent: 'stock',
  tolerance: null,
  remeasureShots: 20,
  status: 'active',
  startedAt: 500,
  resolvedAt: null,
  resolutionNote: null,
  ...overrides,
});

async function build() {
  const db = openTestDatabase();
  await runMigrations(db);
  let tick = 1000;
  let id = 0;
  const store = createDataStore(db, {
    now: () => ++tick,
    newId: () => `id-${++id}`,
  });
  return { db, store };
}

describe('createDataStore', () => {
  it('round-trips clubs and derives sensorMode from category', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '60° ½ swing',
      category: 'wedge',
      swingTag: 'half',
      loftDeg: 60,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    expect(club.sensorMode).toBe('iron');

    const updated = await store.updateClub(club.id, { category: 'driver' });
    expect(updated.sensorMode).toBe('tee');

    await store.archiveClub(club.id);
    expect(await store.listClubs()).toHaveLength(0);
    expect(await store.listClubs({ includeArchived: true })).toHaveLength(1);
  });

  it('round-trips sessions with environment', async () => {
    const { store } = await build();
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 111,
      environment: env,
    });
    const fetched = await store.getSession(session.id);
    expect(fetched?.environment).toEqual(env);
    expect(fetched?.endedAt).toBeNull();
    expect(fetched?.defaultIntent).toBe('stock'); // omitted → 'stock'

    const ended = await store.endSession(session.id);
    expect(ended.endedAt).not.toBeNull();
  });

  it('round-trips an explicit session defaultIntent', async () => {
    const { store } = await build();
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 111,
      environment: env,
      defaultIntent: 'fade',
    });
    expect(session.defaultIntent).toBe('fade');
    const fetched = await store.getSession(session.id);
    expect(fetched?.defaultIntent).toBe('fade');
  });

  it('clearSessionFocus turns a focused session mixed', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 30.5,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 111,
      environment: env,
      focusClubId: club.id,
    });
    expect(session.focusClubId).toBe(club.id);

    const mixed = await store.clearSessionFocus(session.id);

    expect(mixed.focusClubId).toBeNull();
    expect((await store.getSession(session.id))?.focusClubId).toBeNull();
  });

  it('persists shots — nulls stay null and flight round-trips', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });

    const noFlight = await store.insertShot(
      session.id,
      club.id,
      measured('g-1'),
      null,
    );
    expect(noFlight.flight).toBeNull();

    const [read] = await store.listShots(session.id);
    expect(read.measured.club.faceAngleDeg).toBeNull();
    expect(read.measured.club.speedMs).toBeCloseTo(25.357);
    expect(read.flight).toBeNull();

    await store.attachFlight(noFlight.id, flight);
    const [withFlight] = await store.listShots(session.id);
    expect(withFlight.flight?.carryM).toBeCloseTo(132.4);
    expect(withFlight.flight?.path).toHaveLength(2);
    expect(withFlight.flight?.landing).toEqual({ x: 132.4, z: -3.1 });
  });

  it('attachWrist round-trips wrist mechanics (absent until attached)', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const shot = await store.insertShot(
      session.id,
      club.id,
      measured('g-1'),
      null,
    );

    const [before] = await store.listShots(session.id);
    expect(before.wrist).toBeUndefined();

    await store.attachWrist(shot.id, wristFixture);
    const [after] = await store.listShots(session.id);
    expect(after.wrist?.peakAngularSpeedDegS).toBeCloseTo(645.2);
    expect(after.wrist?.impact.angles.extensionDeg).toBeNull();
  });

  it('throws DuplicateShotError on a replayed shot_guid', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    await store.insertShot(session.id, club.id, measured('dup'), null);
    await expect(
      store.insertShot(session.id, club.id, measured('dup'), null),
    ).rejects.toBeInstanceOf(DuplicateShotError);
  });

  it('round-trips shot intent and warmup — omitted opts quarantine as untagged', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });

    const untagged = await store.insertShot(
      session.id,
      club.id,
      measured('g-1'),
      null,
    );
    expect(untagged.intent).toBe('untagged');
    expect(untagged.warmup).toBe(false);

    const stamped = await store.insertShot(
      session.id,
      club.id,
      measured('g-2'),
      null,
      { intent: 'draw', warmup: true },
    );
    expect(stamped.intent).toBe('draw');
    expect(stamped.warmup).toBe(true);

    const [first, second] = await store.listShots(session.id);
    expect(first.intent).toBe('untagged');
    expect(first.warmup).toBe(false);
    expect(second.intent).toBe('draw');
    expect(second.warmup).toBe(true);
  });

  it('setShotIntent and setShotWarmup retag a persisted shot', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const shot = await store.insertShot(
      session.id,
      club.id,
      measured('g-1'),
      null,
      { intent: 'stock', warmup: true },
    );

    await store.setShotIntent(shot.id, 'fade');
    await store.setShotWarmup(shot.id, false);
    const [read] = await store.listShots(session.id);
    expect(read.intent).toBe('fade');
    expect(read.warmup).toBe(false);
  });

  it('soft-deletes via the discarded flag', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const shot = await store.insertShot(
      session.id,
      club.id,
      measured('g-1'),
      null,
    );
    await store.setShotDiscarded(shot.id, true);
    const [read] = await store.listShots(session.id);
    expect(read.discarded).toBe(true); // retained, flagged
  });

  it('listShotsByClub spans sessions and honors sinceSessionId', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: 'Driver',
      category: 'driver',
      swingTag: 'full',
      loftDeg: 10.5,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const s1 = await store.createSession({
      name: null,
      notes: null,
      startedAt: 100,
      environment: env,
    });
    const s2 = await store.createSession({
      name: null,
      notes: null,
      startedAt: 200,
      environment: env,
    });
    await store.insertShot(s1.id, club.id, measured('a'), null);
    await store.insertShot(s2.id, club.id, measured('b'), null);

    expect(await store.listShotsByClub(club.id)).toHaveLength(2);
    const since = await store.listShotsByClub(club.id, {
      sinceSessionId: s2.id,
    });
    expect(since).toHaveLength(1);
    expect(since[0].shotGuid).toBe('b');
  });

  it('round-trips analyses with schema validation', async () => {
    const { store } = await build();
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    await store.saveAnalysis({
      id: 'an-1',
      sessionId: session.id,
      scope: 'session',
      model: 'claude-sonnet-5',
      createdAt: 5,
      verdict: {
        headline: 'Face control is the leak',
        issues: [],
        strengths: [],
        drills: [],
        caveats: [],
      },
      narrative: 'Short narrative.',
      inputSummary: { clubs: [] },
    });
    const [read] = await store.listAnalyses(session.id);
    expect(read.verdict.headline).toBe('Face control is the leak');
    expect(read.inputSummary).toEqual({ clubs: [] });
  });

  it('seeds default clubs exactly once', async () => {
    const { store } = await build();
    await seedDefaultClubs(store);
    await seedDefaultClubs(store);
    const clubs = await store.listClubs({ includeArchived: true });
    expect(clubs).toHaveLength(DEFAULT_CLUBS.length);
    expect(clubs.find((c) => c.name === 'Putter')?.sensorMode).toBe('putter');
  });

  it('round-trips drill reps — every field preserved, nulls stay null', async () => {
    const { store } = await build();
    const wedge = await store.createClub({
      name: '56°',
      category: 'wedge',
      swingTag: 'full',
      loftDeg: 56,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });

    const calibrating = await store.insertDrillRep(drillRepInput(wedge.id));
    const judged = await store.insertDrillRep(
      drillRepInput(wedge.id, {
        rung: 'mid',
        topAngleDeg: 44.2,
        topExtensionDeg: 18.7,
        targetAngleDeg: 45.0,
        outcome: 'match',
      }),
    );

    const reps = await store.listDrillReps([wedge.id]);
    expect(reps).toEqual([calibrating, judged]);
    expect(reps[0].shotId).toBeNull();
    expect(reps[0].topExtensionDeg).toBeNull();
    expect(reps[0].targetAngleDeg).toBeNull();
    expect(reps[0].carryM).toBeNull();
    expect(reps[1].topExtensionDeg).toBeCloseTo(18.7);
    expect(reps[1].targetAngleDeg).toBeCloseTo(45.0);
    expect(reps[1].outcome).toBe('match');
  });

  it('setDrillRepCarry attaches the joined shot and carry', async () => {
    const { store } = await build();
    const wedge = await store.createClub({
      name: '56°',
      category: 'wedge',
      swingTag: 'full',
      loftDeg: 56,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const shot = await store.insertShot(
      session.id,
      wedge.id,
      measured('g-1'),
      flight,
    );
    const rep = await store.insertDrillRep(drillRepInput(wedge.id));

    await store.setDrillRepCarry(rep.id, shot.id, 132.4);
    const [read] = await store.listDrillReps([wedge.id]);
    expect(read.shotId).toBe(shot.id);
    expect(read.carryM).toBeCloseTo(132.4);
  });

  it('listDrillReps filters by club ids and orders by createdAt', async () => {
    const { store } = await build();
    const clubInput = {
      swingTag: 'full' as const,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    };
    const pw = await store.createClub({
      ...clubInput,
      name: 'PW',
      category: 'wedge',
      loftDeg: 46,
    });
    const lw = await store.createClub({
      ...clubInput,
      name: '60°',
      category: 'wedge',
      loftDeg: 60,
    });

    const first = await store.insertDrillRep(drillRepInput(pw.id));
    const second = await store.insertDrillRep(drillRepInput(lw.id));
    const third = await store.insertDrillRep(drillRepInput(pw.id));

    expect(await store.listDrillReps([])).toEqual([]);
    expect(await store.listDrillReps([pw.id])).toEqual([first, third]);
    expect(await store.listDrillReps([pw.id, lw.id])).toEqual([
      first,
      second,
      third,
    ]);
  });

  it('round-trips wrist swings ordered by impact time, coach result intact', async () => {
    const { store } = await build();
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });

    const later = await store.insertWristSwing({
      sessionId: session.id,
      tImpactMs: 20_000,
      coach: { status: 'dropped', reason: 'no_setup' },
    });
    const earlier = await store.insertWristSwing({
      sessionId: session.id,
      tImpactMs: 10_000,
      coach: {
        status: 'ok',
        keyframes: {
          setup: { extensionDeg: 24.04, deviationDeg: -2.51, rotationDeg: -1.02 },
          top: { extensionDeg: 35.52, deviationDeg: -16.03, rotationDeg: -34.05 },
          impact: { extensionDeg: 2.01, deviationDeg: 19.48, rotationDeg: 12.53 },
          peakDownExtensionDeg: 38.11,
        },
      },
    });

    const listed = await store.listWristSwings(session.id);
    expect(listed).toEqual([earlier, later]);
    expect(await store.listWristSwings('nope')).toEqual([]);
  });

  it('round-trips training blocks — the issued tolerance band survives verbatim', async () => {
    const { store } = await build();
    const wedge = await store.createClub({
      name: '56°',
      category: 'wedge',
      swingTag: 'full',
      loftDeg: 56,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });

    // finding-sourced: bucketed, with the band derived from the user's own
    // great-shot baseline at issue time (§6.10)
    const prescribed = await store.insertTrainingBlock(
      trainingBlockInput({
        findingKey: `${wedge.id}|stock|thin|carryM`,
        clubId: wedge.id,
        tolerance: {
          metric: 'carryM',
          center: 74.2,
          halfWidth: 3.5,
          nGreat: 12,
        },
      }),
    );
    // program-sourced: no finding, no bucket, no band
    const planned = await store.insertTrainingBlock(
      trainingBlockInput({
        source: 'program',
        findingKey: null,
        drillId: 'gate-tempo',
        drillVersion: 2,
        clubId: null,
        intent: null,
        remeasureShots: 30,
        startedAt: 600,
      }),
    );

    const blocks = await store.listTrainingBlocks();
    expect(blocks).toEqual([prescribed, planned]);

    expect(blocks[0].source).toBe('finding');
    expect(blocks[0].findingKey).toBe(`${wedge.id}|stock|thin|carryM`);
    expect(blocks[0].clubId).toBe(wedge.id);
    expect(blocks[0].intent).toBe('stock');
    expect(blocks[0].drillVersion).toBe(1);
    expect(blocks[0].remeasureShots).toBe(20);
    expect(blocks[0].tolerance).toEqual({
      metric: 'carryM',
      center: 74.2,
      halfWidth: 3.5,
      nGreat: 12,
    });
    expect(blocks[0].resolvedAt).toBeNull();
    expect(blocks[0].resolutionNote).toBeNull();

    expect(blocks[1].findingKey).toBeNull();
    expect(blocks[1].clubId).toBeNull();
    expect(blocks[1].intent).toBeNull();
    expect(blocks[1].tolerance).toBeNull();
    expect(blocks[1].drillId).toBe('gate-tempo');
    expect(blocks[1].drillVersion).toBe(2);
  });

  it('updateTrainingBlockStatus stamps the verdict, resolution time and note', async () => {
    const { store } = await build();
    const block = await store.insertTrainingBlock(trainingBlockInput());
    expect(block.status).toBe('active');

    await store.updateTrainingBlockStatus(
      block.id,
      'graduated',
      9_000,
      'carry IQR 8.1 → 3.4 yd over 20 shots',
    );
    const [read] = await store.listTrainingBlocks();
    expect(read.status).toBe('graduated');
    // the caller's timestamp, not the write's clock
    expect(read.resolvedAt).toBe(9_000);
    expect(read.resolutionNote).toBe('carry IQR 8.1 → 3.4 yd over 20 shots');
  });

  it('listTrainingBlocks filters by status and orders by createdAt', async () => {
    const { store } = await build();
    const first = await store.insertTrainingBlock(trainingBlockInput());
    const escalated = await store.insertTrainingBlock(
      trainingBlockInput({
        findingKey: 'club-2|stock|thin|carryM',
        status: 'escalated',
        resolvedAt: 800,
        resolutionNote: 'window closed, no movement',
      }),
    );
    const third = await store.insertTrainingBlock(
      trainingBlockInput({ findingKey: 'club-3|stock|thin|carryM' }),
    );

    expect(await store.listTrainingBlocks()).toEqual([
      first,
      escalated,
      third,
    ]);
    expect(await store.listTrainingBlocks({ status: 'active' })).toEqual([
      first,
      third,
    ]);
    expect(await store.listTrainingBlocks({ status: 'escalated' })).toEqual([
      escalated,
    ]);
    expect(await store.listTrainingBlocks({ status: 'abandoned' })).toEqual([]);
  });

  it('round-trips clips per shot and per session, capturedAt ascending', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const first = await store.insertShot(
      session.id,
      club.id,
      measured('c-1'),
      null,
    );
    const second = await store.insertShot(
      session.id,
      club.id,
      measured('c-2'),
      null,
    );

    // the two-view station: one shot, both cameras, one request each
    const dtl = await store.insertClip(clipInput(first.id, session.id));
    const faceOn = await store.insertClip(
      clipInput(first.id, session.id, {
        source: 'phone',
        view: 'face_on',
        path: `${session.id}/clip-b.mp4`,
        capturedAt: 5_100,
      }),
    );
    const later = await store.insertClip(
      clipInput(second.id, session.id, {
        path: `${session.id}/clip-c.mp4`,
        capturedAt: 9_000,
      }),
    );

    expect(await store.listClipsByShot(first.id)).toEqual([dtl, faceOn]);
    expect(await store.listClipsByShot(second.id)).toEqual([later]);
    expect(await store.listClips(session.id)).toEqual([dtl, faceOn, later]);
    expect(await store.listClips('nope')).toEqual([]);
    expect(await store.getClip(dtl.id)).toEqual(dtl);
    expect(await store.getClip('nope')).toBeNull();
  });

  it('round-trips impact frame sets by shot and by session', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const first = await store.insertShot(session.id, club.id, measured('f-1'), null);
    const second = await store.insertShot(session.id, club.id, measured('f-2'), null);

    const a = await store.insertImpactFrames({
      shotId: first.id,
      sessionId: session.id,
      path: `${session.id}/req-a`,
      frames: ['ballimpact.jpg', 'image0_0000.jpg', 'image1_0000.jpg'],
      bytes: 45_000,
      imagesAt: 4_900,
      capturedAt: 5_000,
    });
    const b = await store.insertImpactFrames({
      shotId: second.id,
      sessionId: session.id,
      path: `${session.id}/req-b`,
      frames: ['ballimpact.jpg'],
      bytes: 30_000,
      imagesAt: 8_900,
      capturedAt: 9_000,
    });

    expect(await store.listImpactFramesByShot(first.id)).toEqual([a]);
    expect(await store.listImpactFrames(session.id)).toEqual([a, b]);
    expect(await store.getImpactFrames(b.id)).toEqual(b);
    expect(await store.getImpactFrames('nope')).toBeNull();
    // the path is the set's identity on disk; two rows cannot share it
    await expect(
      store.insertImpactFrames({ ...b, shotId: first.id }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/UNIQUE/) });
  });

  it('setClipImpactOffset moves sync and offset together, and 0 is a real offset', async () => {
    const { store } = await build();
    const club = await store.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const session = await store.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    const shot = await store.insertShot(
      session.id,
      club.id,
      measured('c-1'),
      null,
    );

    const clip = await store.insertClip(clipInput(shot.id, session.id));
    expect(clip.sync).toBe('coarse');
    expect(clip.impactOffsetMs).toBeNull();

    await store.setClipImpactOffset(clip.id, 'fine', 4_180);
    const located = await store.getClip(clip.id);
    expect(located?.sync).toBe('fine');
    expect(located?.impactOffsetMs).toBe(4_180);

    // impact on the first frame is a legitimate answer and must not read back
    // as "not located" — the whole reason the column is nullable
    const edge = await store.insertClip(
      clipInput(shot.id, session.id, { path: `${session.id}/edge.mp4` }),
    );
    await store.setClipImpactOffset(edge.id, 'fine', 0);
    const read = await store.getClip(edge.id);
    expect(read?.impactOffsetMs).toBe(0);
    expect(read?.impactOffsetMs).not.toBeNull();
  });
});
