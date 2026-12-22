import {
  AnalysisRecord,
  CapturedShotRef,
  CueInHead,
  Focus,
  FocusCue,
  Clip,
  ClipSync,
  Club,
  DataStore,
  DEFAULT_BALL_MODEL,
  DEFAULT_SHOT_TAGS,
  DrillRep,
  Environment,
  Experiment,
  FlightModel,
  FlightResult,
  GuessDepth,
  GuessSide,
  ImpactFrames,
  MeasuredShot,
  MonitorService,
  MonitorServiceEvents,
  PracticeDay,
  practiceDayOf,
  Prediction,
  Session,
  ShotCaptureTags,
  ShotIntent,
  ShotRecord,
  WedgeTarget,
  WristService,
  WristServiceEvents,
  WristShot,
  WristSwingRecord,
} from '@golf/types';

import { createFairwayStore } from './create-store';

const flightFixture: FlightResult = {
  path: [{ t: 0, x: 0, y: 0, z: 0 }],
  carryM: 150,
  totalM: 155,
  apexM: 25,
  descentDeg: 45,
  flightTimeS: 5.5,
  offlineM: -2,
  curveM: -1,
  landing: { x: 150, z: -2 },
  rolloutM: 5,
  computed: true,
};

const measuredFixture = (guid: string): MeasuredShot => ({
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
    faceAngleDeg: null,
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
    faceAngle: 0,
    attackAngle: 95,
    loftAngle: 0,
    lieAngle: 0,
    faceImpactLateral: 0,
    faceImpactVertical: 0,
    clubCalcMethod: null,
  },
  smashFactor: 1.028986,
  shotImgPath: null,
});

type Handler = MonitorServiceEvents[keyof MonitorServiceEvents];

class FakeMonitor implements MonitorService {
  setClubCalls: string[] = [];
  private handlers = new Map<string, Handler[]>();
  startDiscovery(): void {}
  stopDiscovery(): void {}
  async connect(): Promise<void> {}
  disconnect(): void {}
  async setClub(mode: 'tee' | 'iron' | 'putter'): Promise<void> {
    this.setClubCalls.push(mode);
  }
  async setHandedness(): Promise<void> {}
  getState(): 'disconnected' {
    return 'disconnected';
  }
  on<K extends keyof MonitorServiceEvents>(
    e: K,
    h: MonitorServiceEvents[K],
  ): void {
    this.handlers.set(e, [...(this.handlers.get(e) ?? []), h]);
  }
  off(): void {}
  emit<K extends keyof MonitorServiceEvents>(
    e: K,
    ...args: Parameters<MonitorServiceEvents[K]>
  ): void {
    for (const h of this.handlers.get(e) ?? []) {
      (h as (...a: Parameters<MonitorServiceEvents[K]>) => void)(...args);
    }
  }
}

class FakeData implements DataStore {
  clubs: Club[] = [];
  sessions: Session[] = [];
  shots: ShotRecord[] = [];
  drillReps: DrillRep[] = [];
  wristSwings: WristSwingRecord[] = [];
  private nextId = 1;
  private nextCreatedAt = 1;

  async createClub(
    input: Omit<Club, 'id' | 'createdAt' | 'sensorMode'>,
  ): Promise<Club> {
    const sensorMode =
      input.category === 'driver'
        ? 'tee'
        : input.category === 'putter'
          ? 'putter'
          : 'iron';
    const created: Club = {
      ...input,
      id: `club-${this.nextId++}`,
      createdAt: 1,
      sensorMode,
    };
    this.clubs.push(created);
    return created;
  }
  async updateClub(id: string, patch: Partial<Club>): Promise<Club> {
    const club = this.clubs.find((c) => c.id === id);
    if (!club) throw new Error('missing');
    Object.assign(club, patch);
    return club;
  }
  async listClubs(): Promise<Club[]> {
    return this.clubs;
  }
  async archiveClub(): Promise<void> {}
  async createSession(
    input: Parameters<DataStore['createSession']>[0],
  ): Promise<Session> {
    const created: Session = {
      ...input,
      defaultIntent: input.defaultIntent ?? 'stock',
      focusClubId: input.focusClubId ?? null,
      visitKind: input.visitKind ?? null,
      visitIndex: input.visitIndex ?? null,
      cueId: input.cueId ?? null,
      cueInHead: null,
      firstSeenAt: null,
      id: `session-${this.nextId++}`,
      createdAt: 1,
      endedAt: null,
    };
    this.sessions.push(created);
    return created;
  }
  async endSession(id: string, at?: number): Promise<Session> {
    const session = this.sessions.find((s) => s.id === id);
    if (!session) throw new Error('missing');
    session.endedAt = at ?? 2;
    return session;
  }
  async clearSessionFocus(id: string): Promise<Session> {
    const session = this.sessions.find((s) => s.id === id);
    if (!session) throw new Error('missing');
    session.focusClubId = null;
    return session;
  }
  async setSessionEnvironment(
    id: string,
    environment: Environment,
  ): Promise<void> {
    const session = this.sessions.find((s) => s.id === id);
    if (session) session.environment = environment;
  }
  async getSession(): Promise<Session | null> {
    return null;
  }
  async listSessions(): Promise<Session[]> {
    return this.sessions;
  }
  async insertShot(
    sessionId: string,
    clubId: string,
    m: MeasuredShot,
    flight: FlightResult | null,
    opts?: ShotCaptureTags,
  ): Promise<ShotRecord> {
    const record: ShotRecord = {
      id: `shot-${this.nextId++}`,
      sessionId,
      clubId,
      shotGuid: m.shotGuid,
      capturedAt: 3,
      discarded: false,
      ...DEFAULT_SHOT_TAGS,
      ...opts,
      intent: opts?.intent ?? 'untagged',
      warmup: opts?.warmup ?? false,
      measured: m,
      flight,
    };
    this.shots.push(record);
    return record;
  }
  async attachFlight(): Promise<void> {}
  async attachWrist(shotId: string, wrist: WristShot): Promise<void> {
    const shot = this.shots.find((s) => s.id === shotId);
    if (shot) shot.wrist = wrist;
  }
  async setShotDiscarded(): Promise<void> {}
  async setShotIntent(shotId: string, intent: ShotIntent): Promise<void> {
    const shot = this.shots.find((s) => s.id === shotId);
    if (!shot) throw new Error('missing');
    shot.intent = intent;
  }
  async setShotWarmup(shotId: string, warmup: boolean): Promise<void> {
    const shot = this.shots.find((s) => s.id === shotId);
    if (!shot) throw new Error('missing');
    shot.warmup = warmup;
  }
  async setShotGuess(
    shotId: string,
    side: GuessSide | null,
    depth: GuessDepth | null,
  ): Promise<void> {
    const shot = this.shots.find((s) => s.id === shotId);
    if (!shot) throw new Error('missing');
    shot.guessSide = side;
    shot.guessDepth = depth;
  }
  days = new Map<string, PracticeDay>();
  private day(day: string): PracticeDay {
    const known = this.days.get(day) ?? { day, endedAt: null };
    this.days.set(day, known);
    return known;
  }
  async setPracticeDayEnded(
    day: string,
    endedAt: number | null,
  ): Promise<void> {
    this.day(day).endedAt = endedAt;
  }
  async getPracticeDay(day: string): Promise<PracticeDay | null> {
    return this.days.get(day) ?? null;
  }
  experiments: Experiment[] = [];
  wedgeTargets: WedgeTarget[] = [];
  async createExperiment(
    question: number,
    prediction: Prediction,
  ): Promise<Experiment> {
    const e: Experiment = {
      id: `e${this.nextId++}`,
      question,
      startedAt: this.nextCreatedAt++,
      prediction,
      endedAt: null,
    };
    this.experiments.push(e);
    return e;
  }
  async listExperiments(): Promise<Experiment[]> {
    return this.experiments;
  }
  async endExperiment(id: string): Promise<void> {
    const e = this.experiments.find((x) => x.id === id);
    if (e) e.endedAt = 1;
  }
  async insertWedgeTarget(
    target: Omit<WedgeTarget, 'id' | 'drawnAt'>,
  ): Promise<WedgeTarget> {
    const t = {
      ...target,
      id: `t${this.nextId++}`,
      drawnAt: this.nextCreatedAt++,
    };
    this.wedgeTargets.push(t);
    return t;
  }
  async listWedgeTargets(): Promise<WedgeTarget[]> {
    return this.wedgeTargets;
  }
  focuses: Focus[] = [];
  cues: FocusCue[] = [];
  async setSessionFirstSeen(id: string, at: number): Promise<void> {
    const session = this.sessions.find((s) => s.id === id);
    if (session) session.firstSeenAt = at;
  }
  choices = new Map<string, string>();
  async getChoice(key: string): Promise<string | null> {
    return this.choices.get(key) ?? null;
  }
  async setChoice(key: string, value: string): Promise<void> {
    this.choices.set(key, value);
  }
  async setCueInHead(sessionId: string, answer: CueInHead): Promise<void> {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (session) session.cueInHead = answer;
  }
  async createFocus(
    input: Parameters<DataStore['createFocus']>[0],
  ): Promise<Focus> {
    const focus: Focus = {
      ...input,
      id: `f${this.nextId++}`,
      endedAt: null,
      endReason: null,
      createdAt: this.nextCreatedAt++,
    };
    this.focuses.push(focus);
    return focus;
  }
  async listFocuses(): Promise<Focus[]> {
    return this.focuses;
  }
  async endFocus(id: string, reason: string): Promise<void> {
    const focus = this.focuses.find((f) => f.id === id);
    if (focus) {
      focus.endedAt = 3;
      focus.endReason = reason;
    }
  }
  async createCue(
    input: Parameters<DataStore['createCue']>[0],
  ): Promise<FocusCue> {
    const cue: FocusCue = {
      ...input,
      id: `c${this.nextId++}`,
      createdAt: this.nextCreatedAt++,
    };
    this.cues.push(cue);
    return cue;
  }
  async listCues(focusId: string): Promise<FocusCue[]> {
    return this.cues.filter((c) => c.focusId === focusId);
  }
  async listShots(): Promise<ShotRecord[]> {
    return this.shots;
  }
  async listShotsByClub(): Promise<ShotRecord[]> {
    return this.shots;
  }
  async insertWristSwing(
    input: Omit<WristSwingRecord, 'id' | 'createdAt'>,
  ): Promise<WristSwingRecord> {
    const created: WristSwingRecord = {
      ...input,
      id: `wswing-${this.nextId++}`,
      createdAt: this.nextCreatedAt++,
    };
    this.wristSwings.push(created);
    return created;
  }
  async listWristSwings(sessionId: string): Promise<WristSwingRecord[]> {
    return this.wristSwings
      .filter((s) => s.sessionId === sessionId)
      .sort((a, b) => a.tImpactMs - b.tImpactMs);
  }
  async saveAnalysis(): Promise<void> {}
  async listAnalyses(): Promise<AnalysisRecord[]> {
    return [];
  }
  async insertDrillRep(
    input: Omit<DrillRep, 'id' | 'createdAt'>,
  ): Promise<DrillRep> {
    const created: DrillRep = {
      ...input,
      id: `rep-${this.nextId++}`,
      createdAt: this.nextCreatedAt++,
    };
    this.drillReps.push(created);
    return created;
  }
  async setDrillRepCarry(
    repId: string,
    shotId: string,
    carryM: number,
  ): Promise<void> {
    const rep = this.drillReps.find((r) => r.id === repId);
    if (!rep) throw new Error('missing');
    rep.shotId = shotId;
    rep.carryM = carryM;
  }
  async listDrillReps(clubIds: string[]): Promise<DrillRep[]> {
    return this.drillReps
      .filter((r) => clubIds.includes(r.clubId))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  // Clips are written by the hub's capture endpoint against a request it
  // minted, never by the store pipeline — the store never sees a camera;
  // implemented only to satisfy the contract.
  clips: Clip[] = [];
  async insertClip(input: Omit<Clip, 'id' | 'createdAt'>): Promise<Clip> {
    const created: Clip = {
      ...input,
      id: `clip-${this.nextId++}`,
      createdAt: this.nextCreatedAt++,
    };
    this.clips.push(created);
    return created;
  }
  async setClipImpactOffset(
    clipId: string,
    sync: ClipSync,
    impactOffsetMs: number,
  ): Promise<void> {
    const clip = this.clips.find((c) => c.id === clipId);
    if (!clip) throw new Error('missing');
    clip.sync = sync;
    clip.impactOffsetMs = impactOffsetMs;
  }
  async getClip(id: string): Promise<Clip | null> {
    return this.clips.find((c) => c.id === id) ?? null;
  }
  async listClips(sessionId: string): Promise<Clip[]> {
    return this.clips.filter((c) => c.sessionId === sessionId);
  }
  async listClipsByShot(shotId: string): Promise<Clip[]> {
    return this.clips.filter((c) => c.shotId === shotId);
  }
  async listClipsBefore(capturedAt: number): Promise<Clip[]> {
    return this.clips.filter((c) => c.capturedAt < capturedAt);
  }
  async deleteClip(id: string): Promise<void> {
    this.clips = this.clips.filter((c) => c.id !== id);
  }
  impactFrames: ImpactFrames[] = [];
  async insertImpactFrames(
    input: Omit<ImpactFrames, 'id' | 'createdAt'>,
  ): Promise<ImpactFrames> {
    const created: ImpactFrames = {
      ...input,
      id: `frames-${this.nextId++}`,
      createdAt: this.nextCreatedAt++,
    };
    this.impactFrames.push(created);
    return created;
  }
  async getImpactFrames(id: string): Promise<ImpactFrames | null> {
    return this.impactFrames.find((f) => f.id === id) ?? null;
  }
  async listImpactFrames(sessionId: string): Promise<ImpactFrames[]> {
    return this.impactFrames.filter((f) => f.sessionId === sessionId);
  }
  async listImpactFramesByShot(shotId: string): Promise<ImpactFrames[]> {
    return this.impactFrames.filter((f) => f.shotId === shotId);
  }
  async latestCapturedShot(): Promise<CapturedShotRef | null> {
    const newest = [...this.clips, ...this.impactFrames].sort(
      (a, b) => b.capturedAt - a.capturedAt,
    )[0];
    const shot = this.shots.find((s) => s.id === newest?.shotId);
    return shot
      ? {
          shotId: shot.id,
          capturedAt: shot.capturedAt,
          showAfter: shot.showAfter,
        }
      : null;
  }
}

type WristHandler = WristServiceEvents[keyof WristServiceEvents];

class FakeWrist implements WristService {
  private handlers = new Map<string, WristHandler[]>();
  startScan(): void {}
  stopScan(): void {}
  async connect(): Promise<void> {}
  disconnect(): void {}
  setCalibration(): void {}
  setEmitSamples(): void {}
  vibrate(): void {}
  getState(): 'disconnected' {
    return 'disconnected';
  }
  on<K extends keyof WristServiceEvents>(e: K, h: WristServiceEvents[K]): void {
    this.handlers.set(e, [...(this.handlers.get(e) ?? []), h]);
  }
  off(): void {}
  emit<K extends keyof WristServiceEvents>(
    e: K,
    ...args: Parameters<WristServiceEvents[K]>
  ): void {
    for (const h of this.handlers.get(e) ?? []) {
      (h as (...a: Parameters<WristServiceEvents[K]>) => void)(...args);
    }
  }
}

const swingAt = (
  tImpactMs: number,
  topFromAddressDeg: [number, number, number] = [1, 2, 3],
): WristShot => {
  const kf = {
    tMs: tImpactMs,
    tDevS: tImpactMs / 1000,
    angularSpeedDegS: 100,
    angles: { extensionDeg: null, deviationDeg: null, rotationDeg: null },
    rotVecDeg: [1, 2, 3] as [number, number, number],
    rotVecFromAddressDeg: [0, 0, 0] as [number, number, number],
  };
  return {
    tImpactMs,
    durationMs: 1300,
    peakAngularSpeedDegS: 480,
    calibrated: false,
    addressHeldMs: 1800,
    backswingMs: 700,
    topPauseMs: 0,
    downswingMs: 250,
    address: kf,
    top: { ...kf, rotVecFromAddressDeg: topFromAddressDeg },
    impact: kf,
    shock: { tMs: tImpactMs, offsetFromImpactMs: 0, peakAbsLsb: 4000 },
  };
};

const fakeFlightModel: FlightModel = {
  simulate: () => flightFixture,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function build(opts: { wrist?: FakeWrist; data?: FakeData } = {}) {
  const monitor = new FakeMonitor();
  const data = opts.data ?? new FakeData();
  const errors: Error[] = [];
  const store = createFairwayStore({
    monitor,
    wrist: opts.wrist,
    data,
    flightModel: fakeFlightModel,
    getDefaultEnvironment: () => ({
      altitudeM: 1849,
      temperatureC: null,
      presetName: 'Home ~6,000 ft',
    }),
    onError: (e) => errors.push(e),
  });
  return { monitor, data, store, errors };
}

async function withActiveIron(store: ReturnType<typeof build>['store']) {
  await store.getState().createClub({
    name: '7 Iron',
    category: 'iron',
    swingTag: 'full',
    loftDeg: 34,
    notes: null,
    tracerColor: null,
    focusNote: null,
    archived: false,
  });
}

async function createWedge(
  data: FakeData,
  name: string,
  loftDeg: number,
): Promise<Club> {
  return data.createClub({
    name,
    category: 'wedge',
    swingTag: null,
    loftDeg,
    notes: null,
    tracerColor: null,
    focusNote: null,
    archived: false,
  });
}

function drillOf(store: ReturnType<typeof build>['store']) {
  const drill = store.getState().drill;
  if (!drill) throw new Error('drill mode is off');
  return drill;
}

describe('createFairwayStore', () => {
  it('persists an incoming shot into an implicit quick session', async () => {
    const { monitor, data, store, errors } = build();
    await data.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();

    expect(errors).toHaveLength(0);
    const state = store.getState();
    expect(state.session?.name).toBe('Quick session');
    expect(state.sessionShots).toHaveLength(1);
    expect(state.sessionShots[0].flight?.carryM).toBe(150);
    expect(state.lastShot?.shotGuid).toBe('g-1');
  });

  it('after a restart, files a shot under the last club used, not the first in the bag', async () => {
    const { monitor, data, store } = build();
    const club = (name: string, category: 'driver' | 'iron') =>
      data.createClub({
        name,
        category,
        swingTag: 'full',
        loftDeg: category === 'driver' ? 10.5 : 34,
        notes: null,
        tracerColor: null,
        focusNote: null,
        archived: false,
      });
    await club('Driver', 'driver');
    const sevenIron = await club('7 Iron', 'iron');
    const env = { altitudeM: 1849, temperatureC: null, presetName: null };
    await data.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: env,
    });
    await data.createSession({
      name: null,
      notes: null,
      startedAt: 2,
      environment: env,
      focusClubId: sevenIron.id,
    });

    // a fresh store is a restarted hub: nothing picked yet
    monitor.emit('shot', measuredFixture('g-restart'));
    await flush();

    expect(store.getState().sessionShots[0].clubId).toBe(sevenIron.id);
  });

  it('ignores a replayed shotGuid within the session', async () => {
    const { monitor, data, store } = build();
    await data.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    monitor.emit('shot', measuredFixture('g-1'));
    await flush();

    expect(store.getState().sessionShots).toHaveLength(1);
    expect(data.shots).toHaveLength(1);
  });

  it('only reconfigures the sensor when the mode actually changes', async () => {
    const { monitor, data, store } = build();
    const seven = await data.createClub({
      name: '7 Iron',
      category: 'iron',
      swingTag: 'full',
      loftDeg: 34,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const wedge = await data.createClub({
      name: '60° ½ swing',
      category: 'wedge',
      swingTag: 'half',
      loftDeg: 60,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    const driver = await data.createClub({
      name: 'Driver',
      category: 'driver',
      swingTag: 'full',
      loftDeg: 10.5,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });

    await store.getState().selectClub(seven.id); // null → iron: round-trip
    await store.getState().selectClub(wedge.id); // iron → iron: no round-trip
    await store.getState().selectClub(driver.id); // iron → tee: round-trip

    expect(monitor.setClubCalls).toEqual(['iron', 'tee']);
  });

  it('skips flight simulation for putts', async () => {
    const { monitor, data, store } = build();
    const putter = await data.createClub({
      name: 'Putter',
      category: 'putter',
      swingTag: null,
      loftDeg: null,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    await store.getState().selectClub(putter.id);

    monitor.emit('shot', measuredFixture('g-putt'));
    await flush();

    expect(store.getState().sessionShots[0].flight).toBeNull();
  });

  it('quick-add creates and immediately activates the club', async () => {
    const { monitor, store } = build();
    const club = await store.getState().createClub({
      name: '60° ½ swing',
      category: 'wedge',
      swingTag: 'half',
      loftDeg: 60,
      notes: null,
      tracerColor: null,
      focusNote: null,
      archived: false,
    });
    expect(store.getState().activeClub?.id).toBe(club.id);
    expect(monitor.setClubCalls).toEqual(['iron']);
  });

  it('joins a wrist swing arriving just after its shot', async () => {
    const wrist = new FakeWrist();
    const { monitor, data, store, errors } = build({ wrist });
    await withActiveIron(store);

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    wrist.emit('swing', swingAt(Date.now()));
    await flush();

    expect(errors).toHaveLength(0);
    expect(store.getState().sessionShots[0].wrist?.peakAngularSpeedDegS).toBe(
      480,
    );
    expect(data.shots[0].wrist).toBeDefined();
  });

  it('joins a wrist swing arriving just before its shot', async () => {
    const wrist = new FakeWrist();
    const { monitor, store } = build({ wrist });
    await withActiveIron(store);

    wrist.emit('swing', swingAt(Date.now()));
    await flush();
    monitor.emit('shot', measuredFixture('g-2'));
    await flush();

    expect(store.getState().sessionShots[0].wrist).toBeDefined();
  });

  it('leaves a shot unjoined when no swing is near in time', async () => {
    const wrist = new FakeWrist();
    const { monitor, store, errors } = build({ wrist });
    await withActiveIron(store);

    // practice swing far in the past: no shot, no crash, ages out
    wrist.emit('swing', swingAt(Date.now() - 100_000));
    await flush();
    expect(store.getState().sessionShots).toHaveLength(0);

    monitor.emit('shot', measuredFixture('g-3'));
    await flush();
    expect(errors).toHaveLength(0);
    expect(store.getState().sessionShots[0].wrist).toBeUndefined();
  });

  it('logs every swing for the coach export — the pre-session first swing included', async () => {
    const wrist = new FakeWrist();
    const { monitor, data, store, errors } = build({ wrist });
    await withActiveIron(store);

    // the first ball's swing fires BEFORE the MINI record lazily creates the
    // quick session — held, then flushed once the shot's ensureSession runs.
    // A stale pre-session swing beyond the join horizon is dropped instead.
    wrist.emit('swing', swingAt(Date.now() - 60_000));
    await flush();
    const firstSwing = swingAt(Date.now());
    firstSwing.coach = { status: 'dropped', reason: 'uncalibrated' };
    wrist.emit('swing', firstSwing);
    await flush();
    expect(data.wristSwings).toHaveLength(0);

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    const sessionId = store.getState().session?.id;
    expect(data.wristSwings).toHaveLength(1);
    expect(data.wristSwings[0].sessionId).toBe(sessionId);
    expect(data.wristSwings[0].tImpactMs).toBe(firstSwing.tImpactMs);
    expect(data.wristSwings[0].coach).toEqual({
      status: 'dropped',
      reason: 'uncalibrated',
    });

    // a practice swing the join will never match is still logged; without a
    // coach result (batch path) it is logged as a glitch
    wrist.emit('swing', swingAt(Date.now() - 50_000));
    await flush();
    expect(errors).toHaveLength(0);
    expect(data.wristSwings).toHaveLength(2);
    expect(data.wristSwings[1].coach).toEqual({
      status: 'dropped',
      reason: 'glitch',
    });
  });
});

describe('createFairwayStore — intent & warmup', () => {
  it('stamps shots with the active intent and never drops the first balls as warmup', async () => {
    const { monitor, data, store, errors } = build();
    await withActiveIron(store);

    for (let i = 0; i < 6; i++) {
      monitor.emit('shot', measuredFixture(`g-${i}`));
      await flush();
    }

    expect(errors).toHaveLength(0);
    expect(data.shots).toHaveLength(6);
    // activeIntent defaults to 'stock' — never 'untagged' from the pipeline
    expect(data.shots.every((s) => s.intent === 'stock')).toBe(true);
    expect(data.shots.every((s) => !s.warmup)).toBe(true);
  });

  it('startSession seeds activeIntent from defaultIntent; setActiveIntent re-stamps', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);

    await store.getState().startSession(
      {
        altitudeM: 1849,
        temperatureC: null,
        presetName: 'Home ~6,000 ft',
      },
      { defaultIntent: 'draw' },
    );
    expect(store.getState().session?.defaultIntent).toBe('draw');
    expect(store.getState().activeIntent).toBe('draw');

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    expect(data.shots[0].intent).toBe('draw');

    store.getState().setActiveIntent('fade');
    monitor.emit('shot', measuredFixture('g-2'));
    await flush();
    expect(data.shots[1].intent).toBe('fade');
  });

  it('implicit quick sessions keep defaultIntent stock and activeIntent as-is', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);

    store.getState().setActiveIntent('fade');
    monitor.emit('shot', measuredFixture('g-1'));
    await flush();

    expect(store.getState().session?.name).toBe('Quick session');
    expect(store.getState().session?.defaultIntent).toBe('stock');
    expect(store.getState().activeIntent).toBe('fade');
    expect(data.shots[0].intent).toBe('fade');
  });

  it('setShotIntent and setShotWarmup persist and patch sessionShots', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    const shot = store.getState().sessionShots[0];
    expect(shot.intent).toBe('stock');
    expect(shot.warmup).toBe(false); // first balls are data

    await store.getState().setShotIntent(shot.id, 'draw');
    await store.getState().setShotWarmup(shot.id, true);

    expect(data.shots[0].intent).toBe('draw');
    expect(data.shots[0].warmup).toBe(true);
    expect(store.getState().sessionShots[0].intent).toBe('draw');
    expect(store.getState().sessionShots[0].warmup).toBe(true);
  });

  it('stamps the full call, show-after and ball on each ball, and keeps the guess', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);
    store.getState().setActiveIntent('draw');
    store.getState().setActiveCall({ height: 'high', targetM: 128 });
    store.getState().setShowAfter('visit');
    store.getState().setBall({ model: 'Pro V1', tempC: 8 });

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    expect(data.shots[0]).toMatchObject({
      intent: 'draw',
      callHeight: 'high',
      callTargetM: 128,
      showAfter: 'visit',
      ballModel: 'Pro V1',
      ballTempC: 8,
    });

    const shot = store.getState().sessionShots[0];
    await store.getState().setShotGuess(shot.id, 'right', 'long');
    expect(data.shots[0]).toMatchObject({
      guessSide: 'right',
      guessDepth: 'long',
    });
    expect(store.getState().sessionShots[0]).toMatchObject({
      guessSide: 'right',
      guessDepth: 'long',
    });
  });

  it('ending the practice day ends the session and marks the day; a new session reopens it', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);
    monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    expect(store.getState().session).not.toBeNull();

    const day = await store.getState().endPracticeDay();
    if (day === null) throw new Error('the day was not ended');
    expect(store.getState().session).toBeNull();
    expect(data.days.get(day)?.endedAt).not.toBeNull();

    monitor.emit('shot', measuredFixture('g-2'));
    await flush();
    expect(data.days.get(day)?.endedAt).toBeNull();
  });

  it('ending a day already ended does nothing, so no second recap', async () => {
    const { store } = build();
    expect(await store.getState().endPracticeDay()).not.toBeNull();
    expect(await store.getState().endPracticeDay()).toBeNull();
  });

  it('a visit that runs past midnight ends the day it started on', async () => {
    const { data, store } = build();
    await withActiveIron(store);
    await store
      .getState()
      .startSession({ altitudeM: 0, temperatureC: null, presetName: null });
    const session = store.getState().session;
    if (!session) throw new Error('no session');
    const yesterday = session.startedAt - 86_400_000;
    store.setState({ session: { ...session, startedAt: yesterday } });
    const day = await store.getState().endPracticeDay();
    expect(day).toBe(practiceDayOf(yesterday));
    expect(data.days.get(practiceDayOf(yesterday))?.endedAt).not.toBeNull();
  });

  it('after a restart, restores that today ended, and the last ball', async () => {
    const first = build();
    await withActiveIron(first.store);
    first.store.getState().setBall({ model: 'Chrome Soft', tempC: 9 });
    first.monitor.emit('shot', measuredFixture('g-1'));
    await flush();
    await first.store.getState().endPracticeDay();

    const second = build({ data: first.data });
    await second.store.getState().restoreDay();
    const state = second.store.getState();
    expect(state.dayEndedAt).not.toBeNull();
    expect(state.ball).toEqual({ model: 'Chrome Soft', tempC: null });
  });

  it('with no shots yet, restores the default ball', async () => {
    const { store } = build();
    store.getState().setBall({ model: null, tempC: null });
    await store.getState().restoreDay();
    expect(store.getState().ball).toEqual({
      model: DEFAULT_BALL_MODEL,
      tempC: null,
    });
  });
});

describe('createFairwayStore — wrist slice', () => {
  it('mirrors wrist connection, device, and battery events', () => {
    const wrist = new FakeWrist();
    const { store } = build({ wrist });
    expect(store.getState().wristConnection).toBe('disconnected');

    wrist.emit('connection', 'connected');
    wrist.emit('device', {
      id: 'hm-1',
      name: 'HackMotion',
      serial: null,
      batteryPercent: null,
    });
    wrist.emit('battery', 85, 3900);

    const state = store.getState();
    expect(state.wristConnection).toBe('connected');
    expect(state.wristDevice?.id).toBe('hm-1');
    expect(state.wristBatteryPercent).toBe(85);
  });

  it('mirrors hold progress and clears it when the sensor drops', () => {
    const wrist = new FakeWrist();
    const { store } = build({ wrist });
    wrist.emit('connection', 'connected');
    wrist.emit('hold', {
      tMs: 1000,
      heldMs: 900,
      requiredMs: 1500,
      armed: false,
    });
    expect(store.getState().wristHold?.heldMs).toBe(900);
    wrist.emit('hold', {
      tMs: 1700,
      heldMs: 1600,
      requiredMs: 1500,
      armed: true,
    });
    expect(store.getState().wristHold?.armed).toBe(true);
    wrist.emit('connection', 'disconnected');
    expect(store.getState().wristHold).toBeNull();
  });

  it('raises a dismissable alert when the wrist drops unexpectedly', () => {
    const wrist = new FakeWrist();
    const { store } = build({ wrist });
    wrist.emit('connection', 'connected');
    expect(store.getState().wristAlert).toBeNull();

    // BLE/battery death: connected → disconnected with no user action
    wrist.emit('connection', 'disconnected');
    expect(store.getState().wristAlert).toContain('HackMotion disconnected');
    expect(store.getState().wristHold).toBeNull();

    store.getState().dismissWristAlert();
    expect(store.getState().wristAlert).toBeNull();
  });

  it('does not alert on a user-initiated wrist disconnect', () => {
    const wrist = new FakeWrist();
    const { store } = build({ wrist });
    wrist.emit('connection', 'connected');
    store.getState().disconnectWrist(); // FakeWrist.disconnect is a no-op…
    wrist.emit('connection', 'disconnected'); // …so emit the drop it would cause
    expect(store.getState().wristAlert).toBeNull();
  });

  it('clears the alert when the wrist reconnects', () => {
    const wrist = new FakeWrist();
    const { store } = build({ wrist });
    wrist.emit('connection', 'connected');
    wrist.emit('connection', 'error');
    expect(store.getState().wristAlert).not.toBeNull();
    wrist.emit('connection', 'connected');
    expect(store.getState().wristAlert).toBeNull();
  });

  it('rejects connectWrist when no wrist service is configured', async () => {
    const { store } = build();
    await expect(store.getState().connectWrist('hm-1')).rejects.toThrow(
      'No wrist sensor configured',
    );
    // scan/disconnect are safe no-ops without a service
    store.getState().startWristScan();
    store.getState().stopWristScan();
    store.getState().disconnectWrist();
    expect(store.getState().wristConnection).toBe('disconnected');
  });
});

describe('createFairwayStore — drill mode', () => {
  it('learns a partial target from wedge swings outside the drill (§12)', async () => {
    const wrist = new FakeWrist();
    const { data, store, errors } = build({ wrist });
    const wedge = await createWedge(data, '56°', 56);
    // the anchor: three full ladder reps on carry = 1.2·angle + 4
    for (const [angle, carry] of [
      [78, 97.6],
      [80, 100],
      [82, 102.4],
    ]) {
      await data.insertDrillRep({
        clubId: wedge.id,
        rung: 'full',
        shotId: `full-${angle}`,
        tMs: angle,
        topAngleDeg: angle,
        topExtensionDeg: null,
        backswingMs: 720,
        downswingMs: 240,
        targetAngleDeg: null,
        outcome: 'calibrating',
        carryM: carry,
      });
    }
    const plain = async (): Promise<ReturnType<typeof drillOf>> => {
      await store.getState().startDrill([wedge.id]);
      return drillOf(store);
    };
    expect((await plain()).plan.wedges[0].rungs[1].status).toBe('calibrating');
    store.getState().endDrill();
    // two wedge-game swings, no rung, on the same line
    const session = await data.createSession({
      name: null,
      notes: null,
      startedAt: 1,
      environment: { altitudeM: 0, temperatureC: null, presetName: null },
    });
    for (const [i, [angle, carry]] of [
      [60, 76],
      [62, 78.4],
    ].entries()) {
      const shot = await data.insertShot(
        session.id,
        wedge.id,
        measuredFixture(`game-${i}`),
        { ...flightFixture, carryM: carry },
      );
      await data.attachWrist(shot.id, swingAt(i, [angle, 0, 0]));
    }
    const mid = (await plain()).plan.wedges[0].rungs[1];
    expect(errors).toHaveLength(0);
    expect(mid.status).toBe('ready');
    expect(mid.repCount).toBe(0);
  });

  it('records a calibrating rep and fires lastRep when no target exists', async () => {
    const wrist = new FakeWrist();
    const { data, store, errors } = build({ wrist });
    const wedge = await createWedge(data, '56°', 56);
    await store.getState().startDrill([wedge.id]);
    await store.getState().selectDrillRung(wedge.id, 'mid');

    wrist.emit('swing', swingAt(Date.now(), [40, 0, 0]));
    await flush();

    expect(errors).toHaveLength(0);
    expect(data.drillReps).toHaveLength(1);
    expect(data.drillReps[0]).toMatchObject({
      clubId: wedge.id,
      rung: 'mid',
      outcome: 'calibrating',
      targetAngleDeg: null,
      topAngleDeg: 40,
      shotId: null,
      carryM: null,
    });
    expect(drillOf(store).lastRep).toMatchObject({
      repId: data.drillReps[0].id,
      clubId: wedge.id,
      rung: 'mid',
      outcome: 'calibrating',
      topAngleDeg: 40,
      targetAngleDeg: null,
      deltaDeg: null,
    });
  });

  it('learns the full anchor and ladders partial targets from joined carries', async () => {
    const wrist = new FakeWrist();
    const { monitor, data, store, errors } = build({ wrist });
    const wedge = await createWedge(data, '56°', 56);
    await store.getState().startDrill([wedge.id]);
    await store.getState().selectDrillRung(wedge.id, 'full');

    const tops: [number, number, number][] = [
      [76, 0, 0],
      [84, 0, 0],
      [80, 0, 0],
    ];
    for (const [i, top] of tops.entries()) {
      wrist.emit('swing', swingAt(Date.now(), top));
      await flush();
      monitor.emit('shot', measuredFixture(`g-full-${i}`));
      await flush();
    }

    expect(errors).toHaveLength(0);
    const [full, mid, low] = drillOf(store).plan.wedges[0].rungs;
    expect(full.rung).toBe('full');
    expect(full.status).toBe('ready');
    expect(full.targetAngleDeg).toBe(80); // median of 76 / 84 / 80
    expect(full.targetCarryM).toBe(150);
    expect(full.carry).toEqual({ n: 3, meanM: 150, sdM: 0 });
    // 3-point even grid over [floor, 150] → partials at 18.288 and 84.144.
    // Angle targets are LEARNED, never assumed: three clustered fulls can't
    // identify the angle↔carry slope, so the partials calibrate on their
    // carry numbers with no angle target in force.
    expect(mid.rung).toBe('mid');
    expect(mid.status).toBe('calibrating');
    expect(mid.targetCarryM).toBeCloseTo(84.144, 2);
    expect(mid.targetAngleDeg).toBeNull();
    expect(low.rung).toBe('low');
    expect(low.status).toBe('calibrating');
    expect(low.targetCarryM).toBeCloseTo(18.288, 2);
    expect(low.targetAngleDeg).toBeNull();

    // reps persist: restarting the drill rebuilds the plan from the store
    store.getState().endDrill();
    await store.getState().startDrill([wedge.id]);
    expect(drillOf(store).plan.wedges[0].rungs[0].status).toBe('ready');
  });

  it('attaches a joined carry to the rep in both arrival orders', async () => {
    const wrist = new FakeWrist();
    const { monitor, data, store, errors } = build({ wrist });
    const wedge = await createWedge(data, '56°', 56);
    await store.getState().startDrill([wedge.id]);
    await store.getState().selectDrillRung(wedge.id, 'full');

    // shot first: the swing's rep must exist before the join fires
    monitor.emit('shot', measuredFixture('g-a'));
    await flush();
    wrist.emit('swing', swingAt(Date.now()));
    await flush();

    expect(errors).toHaveLength(0);
    expect(data.drillReps[0].carryM).toBe(150);
    expect(data.drillReps[0].shotId).toBe(data.shots[0].id);
    expect(drillOf(store).plan.wedges[0].rungs[0].carry?.n).toBe(1);

    // swing first: the carry lands when the shot arrives ~1 s later
    wrist.emit('swing', swingAt(Date.now()));
    await flush();
    expect(data.drillReps[1].carryM).toBeNull();
    monitor.emit('shot', measuredFixture('g-b'));
    await flush();

    expect(data.drillReps[1].carryM).toBe(150);
    expect(data.drillReps[1].shotId).toBe(data.shots[1].id);
    expect(drillOf(store).plan.wedges[0].rungs[0].carry?.n).toBe(2);
  });

  it('records no reps when drill is off or no rung is active', async () => {
    const wrist = new FakeWrist();
    const { data, store } = build({ wrist });
    const wedge = await createWedge(data, '56°', 56);

    wrist.emit('swing', swingAt(Date.now())); // drill off
    await flush();
    expect(data.drillReps).toHaveLength(0);

    await store.getState().startDrill([wedge.id]);
    wrist.emit('swing', swingAt(Date.now())); // drill on, observe-only
    await flush();
    expect(data.drillReps).toHaveLength(0);
  });

  it('endDrill clears drill state and stops judging swings', async () => {
    const wrist = new FakeWrist();
    const { data, store } = build({ wrist });
    const wedge = await createWedge(data, '56°', 56);
    await store.getState().startDrill([wedge.id]);
    await store.getState().selectDrillRung(wedge.id, 'full');
    wrist.emit('swing', swingAt(Date.now()));
    await flush();
    expect(data.drillReps).toHaveLength(1);

    store.getState().endDrill();
    expect(store.getState().drill).toBeNull();

    wrist.emit('swing', swingAt(Date.now()));
    await flush();
    expect(data.drillReps).toHaveLength(1);
  });

  it('startDrill throws on an unknown club id', async () => {
    const { store } = build();
    await expect(store.getState().startDrill(['nope'])).rejects.toThrow(
      'Unknown club: nope',
    );
    expect(store.getState().drill).toBeNull();
  });
});

describe('createFairwayStore — session focus', () => {
  const ENV = { altitudeM: 0, temperatureC: null, presetName: null };

  it('stamps and activates the focus club named at start', async () => {
    const { data, store } = build();
    await withActiveIron(store);
    const wedge = await createWedge(data, '56°', 56);

    await store.getState().startSession(ENV, { focusClubId: wedge.id });

    expect(store.getState().session?.focusClubId).toBe(wedge.id);
    // the declared subject and the club shots get stamped with must agree
    expect(store.getState().activeClub?.id).toBe(wedge.id);
  });

  it('starts a mixed session on the club in hand when no focus is named', async () => {
    const { store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;

    await store.getState().startSession(ENV);

    expect(store.getState().session?.focusClubId).toBeNull();
    expect(store.getState().activeClub?.id).toBe(iron?.id);
  });

  it('lets the golfer change clubs mid-session, which makes a focused block mixed', async () => {
    const { data, store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;
    const wedge = await createWedge(data, '60°', 60);
    await store.getState().startSession(ENV, { focusClubId: iron!.id });

    await store.getState().selectClub(wedge.id);

    expect(store.getState().activeClub?.id).toBe(wedge.id);
    expect(store.getState().session?.focusClubId).toBeNull();
    expect(data.sessions[0].focusClubId).toBeNull();
  });

  it('keeps the focus when the focus club itself is re-selected', async () => {
    const { store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;
    await store.getState().startSession(ENV, { focusClubId: iron!.id });

    await store.getState().selectClub(iron!.id);

    expect(store.getState().session?.focusClubId).toBe(iron?.id);
  });

  it('lets a shot land on any club once the session has ended', async () => {
    const { data, store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;
    const wedge = await createWedge(data, '52°', 52);
    await store.getState().startSession(ENV, { focusClubId: iron!.id });
    await store.getState().endSession();

    await store.getState().selectClub(wedge.id);
    expect(store.getState().activeClub?.id).toBe(wedge.id);
  });

  it('keeps a drill session focused across its club sweep', async () => {
    const { data, store } = build();
    const gap = await createWedge(data, '52°', 52);
    const sand = await createWedge(data, '56°', 56);
    await store.getState().startSession(ENV, { focusClubId: gap.id });
    await store.getState().startDrill([gap.id, sand.id]);

    await store.getState().selectDrillRung(sand.id, 'mid');

    expect(store.getState().activeClub?.id).toBe(sand.id);
    expect(store.getState().session?.focusClubId).toBe(gap.id);
  });

  it('leaves an implicit quick session mixed: nobody declared a focus', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;

    monitor.emit('shot', measuredFixture('g-1'));
    await flush();

    expect(data.sessions[0].focusClubId).toBeNull();
    expect(store.getState().sessionShots[0].clubId).toBe(iron?.id);
  });
});

describe('createFairwayStore — planned visits (training design §1)', () => {
  const env = { altitudeM: 1981, temperatureC: null, presetName: null };
  const check = {
    kind: 'check' as const,
    index: 1,
    balls: 3,
    testBalls: [1, 2, 3],
    showAfter: 'visit' as const,
    restrapAfterBall: null,
  };

  it('numbers each ball, stamps test balls as a stock call, and ends itself after the last ball', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;
    if (!iron) throw new Error('no club');
    await store.getState().startVisit(env, check, iron.id);
    store.getState().setActiveIntent('draw');
    store.getState().setActiveCall({ height: 'high', targetM: 150 });
    const session = store.getState().session;
    expect(session).toMatchObject({ visitKind: 'check', visitIndex: 1 });

    for (const g of ['v-1', 'v-2', 'v-3']) {
      monitor.emit('shot', measuredFixture(g));
      await flush();
    }
    const shots = [...store.getState().sessionShots].reverse();
    expect(
      shots.map((s) => [
        s.visitBall,
        s.testBall,
        s.intent,
        s.callHeight,
        s.callTargetM,
        s.showAfter,
      ]),
    ).toEqual([
      [1, true, 'stock', 'stock', 150, 'visit'],
      [2, true, 'stock', 'stock', 150, 'visit'],
      [3, true, 'stock', 'stock', 150, 'visit'],
    ]);
    // ended by its last ball, its balls still on screen
    expect(store.getState().session).toBeNull();
    expect(store.getState().activeVisit).toBeNull();
    expect(store.getState().sessionShots).toHaveLength(3);
  });

  it('balls past the test balls keep the call; a discarded ball does not take a number', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    await store
      .getState()
      .startVisit(
        env,
        { ...check, kind: 'wedge-game', balls: 4, testBalls: [1] },
        null,
      );
    store.getState().setActiveIntent('fade');
    monitor.emit('shot', measuredFixture('w-1'));
    await flush();
    // the first ball is thrown out (a misread)
    store.setState({
      sessionShots: store
        .getState()
        .sessionShots.map((s) => ({ ...s, discarded: true })),
    });
    monitor.emit('shot', measuredFixture('w-2'));
    await flush();
    monitor.emit('shot', measuredFixture('w-3'));
    await flush();
    const [third, second] = store.getState().sessionShots;
    expect([second.visitBall, second.testBall, second.intent]).toEqual([
      1,
      true,
      'stock',
    ]);
    expect([third.visitBall, third.testBall, third.intent]).toEqual([
      2,
      false,
      'fade',
    ]);
    expect(store.getState().session).not.toBeNull();
  });

  it("the last ball's swing, finishing after the visit ends itself, still joins and is logged to the visit", async () => {
    const wrist = new FakeWrist();
    const { monitor, data, store } = build({ wrist });
    await withActiveIron(store);
    await store.getState().startVisit(env, check, null);
    const visitId = store.getState().session?.id;
    for (const g of ['s-1', 's-2', 's-3']) {
      monitor.emit('shot', measuredFixture(g));
      await flush();
    }
    expect(store.getState().session).toBeNull();
    wrist.emit('swing', swingAt(Date.now()));
    await flush();
    expect(store.getState().sessionShots[0].wrist).toBeDefined();
    expect(data.wristSwings.map((w) => w.sessionId)).toEqual([visitId]);
  });

  it('a visit is active from the moment its session starts', async () => {
    const { store } = build();
    await withActiveIron(store);
    const states: (number | null)[] = [];
    const stop = store.subscribe((st) => {
      if (st.session) states.push(st.activeVisit?.index ?? null);
    });
    await store.getState().startVisit(env, check, null);
    stop();
    expect(states.every((x) => x === 1)).toBe(true);
  });

  it('after a restart, a session left open is ended', async () => {
    const first = build();
    await withActiveIron(first.store);
    await first.store.getState().startVisit(env, check, null);
    const second = build({ data: first.data });
    await second.store.getState().restoreDay();
    expect(first.data.sessions.map((x) => x.endedAt)).toEqual([
      first.data.sessions[0].startedAt, // no balls: over when it began
    ]);
  });

  it('a wedge-game visit sets each ball’s wedge, called carry, showing and target from its steps', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);
    const gap = await createWedge(data, '52° Wedge', 52);
    const lob = await createWedge(data, '60° Wedge', 60);
    const own = { height: 'high' as const, targetM: 120 };
    store.getState().setActiveCall(own);
    await store.getState().startVisit(
      env,
      {
        kind: 'wedge-game',
        index: 4,
        balls: 4,
        testBalls: [1, 2],
        showAfter: 'visit',
        restrapAfterBall: null,
        steps: [
          {
            fromBall: 1,
            clubId: gap.id,
            targetM: 50,
            showAfter: 'visit',
            wedgeTargetId: 'old',
          },
          {
            fromBall: 3,
            clubId: lob.id,
            targetM: 40,
            showAfter: 'ball',
            wedgeTargetId: 'new',
          },
        ],
      },
      null,
    );
    // the first ball's wedge and carry are in hand before it is hit
    expect(store.getState().activeClub?.id).toBe(gap.id);
    expect(store.getState().activeCall.targetM).toBe(50);
    for (const g of ['x-1', 'x-2', 'x-3', 'x-4']) {
      monitor.emit('shot', measuredFixture(g));
      await flush();
      if (g === 'x-2') {
        expect(store.getState().activeClub?.id).toBe(lob.id);
        expect(store.getState().activeCall.targetM).toBe(40);
      }
    }
    const shots = [...store.getState().sessionShots].reverse();
    expect(
      shots.map((x) => [
        x.clubId,
        x.callTargetM,
        x.showAfter,
        x.wedgeTargetId,
        x.testBall,
      ]),
    ).toEqual([
      [gap.id, 50, 'visit', 'old', true],
      [gap.id, 50, 'visit', 'old', true],
      [lob.id, 40, 'ball', 'new', false],
      [lob.id, 40, 'ball', 'new', false],
    ]);
    expect(store.getState().session).toBeNull();
    // the golfer's own call is back once the visit ends
    expect(store.getState().activeCall).toEqual(own);
  });

  it('a stepped visit started over another still hands back the golfer’s own call', async () => {
    const { data, store } = build();
    await withActiveIron(store);
    const gap = await createWedge(data, '52° Wedge', 52);
    const own = { height: 'low' as const, targetM: null };
    store.getState().setActiveCall(own);
    const visit = (index: number, targetM: number) => ({
      kind: 'wedge-game' as const,
      index,
      balls: 4,
      testBalls: [],
      showAfter: 'visit' as const,
      restrapAfterBall: null,
      steps: [
        {
          fromBall: 1,
          clubId: gap.id,
          targetM,
          showAfter: 'ball' as const,
          wedgeTargetId: `t${index}`,
        },
      ],
    });
    await store.getState().startVisit(env, visit(4, 45), null);
    await store.getState().startVisit(env, visit(5, 60), null);
    expect(store.getState().activeCall.targetM).toBe(60);
    await store.getState().endSession();
    expect(store.getState().activeCall).toEqual(own);
  });

  it('a work visit keeps your own call, records its cue, and shows ball 1 after the visit', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    const iron = store.getState().activeClub;
    if (!iron) throw new Error('no iron');
    store.getState().setActiveCall({ height: 'low', targetM: 140 });
    await store.getState().startVisit(
      env,
      {
        kind: 'work',
        index: 2,
        balls: 5,
        testBalls: [1],
        showAfter: 'visit',
        restrapAfterBall: null,
        steps: [
          {
            fromBall: 1,
            clubId: iron.id,
            targetM: null,
            showAfter: 'visit',
            wedgeTargetId: null,
          },
          {
            fromBall: 2,
            clubId: iron.id,
            targetM: null,
            showAfter: 'ball',
            wedgeTargetId: null,
          },
        ],
        cue: { id: 'cue-1', text: 'swing to right field' },
      },
      iron.id,
    );
    expect(store.getState().session?.cueId).toBe('cue-1');
    for (const g of ['w-1', 'w-2']) {
      monitor.emit('shot', measuredFixture(g));
      await flush();
    }
    const [two, one] = store.getState().sessionShots;
    expect([one.showAfter, one.testBall, one.callTargetM]).toEqual([
      'visit',
      true,
      140,
    ]);
    expect([
      two.showAfter,
      two.testBall,
      two.callTargetM,
      two.callHeight,
    ]).toEqual(['ball', false, 140, 'low']);
    expect(store.getState().activeCall).toEqual({
      height: 'low',
      targetM: 140,
    });
  });

  it('a ball hit with another club than the step’s is not hit at its target', async () => {
    const { monitor, data, store } = build();
    await withActiveIron(store);
    const gap = await createWedge(data, '52° Wedge', 52);
    const iron = store.getState().activeClub;
    await store.getState().startVisit(
      env,
      {
        kind: 'wedge-game',
        index: 4,
        balls: 2,
        testBalls: [],
        showAfter: 'visit',
        restrapAfterBall: null,
        steps: [
          {
            fromBall: 1,
            clubId: gap.id,
            targetM: 50,
            showAfter: 'ball',
            wedgeTargetId: 't',
          },
        ],
      },
      null,
    );
    if (!iron) throw new Error('no iron');
    await store.getState().selectClub(iron.id);
    monitor.emit('shot', measuredFixture('y-1'));
    await flush();
    expect(store.getState().sessionShots[0].wedgeTargetId).toBeNull();
  });

  it('a session started by the first ball is no planned visit', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    monitor.emit('shot', measuredFixture('q-1'));
    await flush();
    expect(store.getState().session?.visitKind).toBeNull();
    expect(store.getState().sessionShots[0]).toMatchObject({
      visitBall: null,
      testBall: false,
    });
  });

  it('starting the next session clears the last visit off the screen', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    await store.getState().startVisit(env, { ...check, balls: 1 }, null);
    monitor.emit('shot', measuredFixture('a-1'));
    await flush();
    expect(store.getState().sessionShots).toHaveLength(1);
    await store.getState().startVisit(env, { ...check, index: 2 }, null);
    expect(store.getState().sessionShots).toHaveLength(0);
  });
});

describe('createFairwayStore — visit length and count (§12, 18 December)', () => {
  const env = { altitudeM: 1981, temperatureC: null, presetName: null };
  const check = {
    kind: 'check' as const,
    index: 1,
    balls: 10,
    testBalls: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    showAfter: 'visit' as const,
    restrapAfterBall: 5,
  };
  const MIN = 60_000;
  let clock = 0;
  beforeEach(() => {
    clock = new Date(2026, 11, 18, 6).getTime();
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
  });
  afterEach(() => jest.restoreAllMocks());

  it('times a visit from the sensor connecting, before the tap', async () => {
    const wrist = new FakeWrist();
    const { data, store } = build({ wrist });
    await withActiveIron(store);
    wrist.emit('connection', 'connected');
    await flush();
    const connectedAt = clock;
    clock += 2 * MIN;
    await store.getState().startVisit(env, check, null);
    expect(data.sessions[0].firstSeenAt).toBe(connectedAt);
  });

  it('with nothing seen yet, starts the clock at the first swing or shot', async () => {
    const { data, monitor, store } = build();
    await withActiveIron(store);
    await store.getState().startVisit(env, check, null);
    expect(data.sessions[0].firstSeenAt).toBeNull();
    clock += MIN;
    monitor.emit('shot', measuredFixture('t-1'));
    await flush();
    expect(data.sessions[0].firstSeenAt).toBe(clock);
  });

  it('a second visit in the same trip starts its clock where the first ended', async () => {
    const { data, monitor, store } = build();
    await withActiveIron(store);
    await store.getState().startVisit(env, { ...check, balls: 1 }, null);
    monitor.emit('shot', measuredFixture('t-1'));
    await flush();
    const firstEnded = data.sessions[0].endedAt;
    clock += 2 * MIN;
    await store.getState().startVisit(env, { ...check, index: 2 }, null);
    expect(data.sessions[1].firstSeenAt).toBe(firstEnded);
  });

  it('a visit closes after 10 minutes with no swing or shot, at its last ball', async () => {
    const { data, monitor, store } = build();
    await withActiveIron(store);
    await store.getState().startVisit(env, check, null);
    monitor.emit('shot', measuredFixture('t-1'));
    await flush();
    const lastBall = clock;
    clock += 9 * MIN;
    expect(await store.getState().closeIdleVisit(clock, 10 * MIN)).toBe(false);
    clock += MIN;
    expect(await store.getState().closeIdleVisit(clock, 10 * MIN)).toBe(true);
    expect(data.sessions[0].endedAt).toBe(lastBall);
    expect(store.getState().session).toBeNull();
  });

  it('a session started by the first ball is no visit, and never closed for being idle', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    monitor.emit('shot', measuredFixture('q-1'));
    await flush();
    clock += 60 * MIN;
    expect(await store.getState().closeIdleVisit(clock, 10 * MIN)).toBe(false);
    expect(store.getState().session).not.toBeNull();
  });

  it('a check carried on keeps its numbering: test balls, the re-strap and its end', async () => {
    const { monitor, store } = build();
    await withActiveIron(store);
    await store.getState().startVisit(env, { ...check, firstBall: 4 }, null);
    for (const g of ['c-4', 'c-5']) {
      monitor.emit('shot', measuredFixture(g));
      await flush();
    }
    expect(
      [...store.getState().sessionShots].reverse().map((s) => s.visitBall),
    ).toEqual([4, 5]);
    for (let b = 6; b <= 10; b += 1) {
      monitor.emit('shot', measuredFixture(`c-${b}`));
      await flush();
    }
    // ended by ball 10, six balls into this trip
    expect(store.getState().session).toBeNull();
    expect(store.getState().sessionShots).toHaveLength(7);
  });
});
