import {
  CarrySample,
  classifyRep,
  computeDrillPlan,
  DRILL_FLOOR_CARRY_M,
  swingMetrics,
} from '@golf/drill';
import {
  ActiveCall,
  ActiveVisit,
  ActiveSessionSlice,
  BallInUse,
  Club,
  ConnectionSlice,
  DataStore,
  DEFAULT_BALL_MODEL,
  DrillPlan,
  DrillRep,
  DrillRung,
  DrillSlice,
  DrillState,
  Environment,
  FlightModel,
  GuessDepth,
  GuessSide,
  LaunchConditions,
  LiveSlice,
  MeasuredShot,
  MonitorService,
  practiceDayOf,
  ShotIntent,
  ShotRecord,
  ShowAfter,
  StartSessionOptions,
  WristService,
  WristShot,
  WristSlice,
  visitBallsHit,
  visitStepFor,
} from '@golf/types';
import { createStore } from 'zustand/vanilla';

/** Wrist swings and launch-monitor shots ride independent, unsynced device
    clocks, so they can only be joined on host arrival time. Nearest-neighbour
    within this window; buffered events older than PRUNE_MS are dropped. */
const JOIN_WINDOW_MS = 1500;
const PRUNE_MS = 5000;

export type FairwayState = ConnectionSlice &
  LiveSlice &
  ActiveSessionSlice &
  WristSlice &
  DrillSlice;

export interface FairwayStoreDeps {
  monitor: MonitorService;
  data: DataStore;
  flightModel: FlightModel;
  /** optional wrist sensor; when present, its swings are joined onto shots */
  wrist?: WristService;
  /** current environment for implicit quick sessions — read at shot time */
  getDefaultEnvironment(): Environment;
  /** non-fatal pipeline errors (e.g. persist failure) — surface, don't swallow */
  onError(err: Error): void;
  /**
   * A trip to the mat starts with the first thing seen after this long with
   * nothing seen (section 12, Visit length and count). Default 10 minutes.
   */
  tripGapMs?: number;
}

export type FairwayStore = ReturnType<typeof createFairwayStore>;

/** What the flight model needs from a measured shot. */
export const launchConditionsFrom = (m: MeasuredShot): LaunchConditions => ({
  ballSpeedMs: m.ball.speedMs,
  launchAngleDeg: m.ball.launchAngleDeg,
  launchDirectionDeg: m.ball.launchDirectionDeg,
  backspinRpm: m.ball.backspinRpm,
  sidespinRpm: m.ball.sidespinRpm,
  rollspinRpm: m.ball.rollspinRpm,
});

/**
 * The one cross-domain wiring point outside the app: subscribes to
 * MonitorService events, persists shots via DataStore, attaches FlightModel
 * results, and exposes the three CONTRACTS slices to the UI.
 */
export function createFairwayStore(deps: FairwayStoreDeps) {
  const { monitor, wrist, data, flightModel, getDefaultEnvironment, onError } =
    deps;

  // Distinguishes a user-initiated wrist disconnect from an unexpected drop, so
  // only real deaths raise the toast. Shared by disconnectWrist and the wrist
  // connection handler below (same closure).
  let wristUserDisconnecting = false;

  // Visit length and count (section 12, 18 December). A trip starts with the
  // first thing the hub sees (the sensor connecting, a swing or a shot)
  // after a quiet gap; a visit's clock starts there, or at the end of an
  // earlier visit in the same trip.
  const tripGapMs = deps.tripGapMs ?? 10 * 60_000;
  let lastSeenAt: number | null = null;
  let tripFrom: number | null = null;
  let lastVisitEndAt: number | null = null;
  // the last swing or shot: what keeps a visit open
  let lastSwingOrShotAt: number | null = null;
  // when the open session's last ball arrived
  let lastBallAt: number | null = null;

  /** When the visit starting now was first seen; null if nothing is yet. */
  const visitFirstSeen = (now: number): number | null =>
    lastSeenAt !== null && tripFrom !== null && now - lastSeenAt <= tripGapMs
      ? Math.max(tripFrom, lastVisitEndAt ?? tripFrom)
      : null;

  const store = createStore<FairwayState>()((set, get) => ({
    /* ── ConnectionSlice ── */
    connection: 'disconnected',
    device: null,
    startDiscovery() {
      monitor.startDiscovery();
    },
    async connect(ip: string) {
      await monitor.connect(ip);
    },
    disconnect() {
      monitor.disconnect();
    },

    /* ── LiveSlice ── */
    ballReady: false,
    lastShot: null,
    sessionShots: [],

    /* ── ActiveSessionSlice ── */
    session: null,
    activeClub: null,
    activeIntent: 'stock',
    activeCall: { height: 'stock', targetM: null },
    showAfter: 'ball',
    ball: { model: DEFAULT_BALL_MODEL, tempC: null },
    dayEndedAt: null,
    activeVisit: null,
    async startSession(env: Environment, opts: StartSessionOptions = {}) {
      const defaultIntent = opts.defaultIntent ?? 'stock';
      // A declared focus is ACTIVATED here, so the session's subject and the
      // club its first shots get stamped with agree. Undeclared = mixed.
      const club = opts.focusClubId
        ? await clubById(opts.focusClubId)
        : await ensureClub();
      await activateClub(club);
      // a session still open (a visit started over another) is ended first
      await get().endSession();
      const session = await data.createSession({
        name: null,
        notes: null,
        startedAt: Date.now(),
        environment: env,
        defaultIntent,
        focusClubId: opts.focusClubId ? club.id : null,
        visitKind: opts.visit?.kind ?? null,
        visitIndex: opts.visit?.index ?? null,
        cueId: opts.visit?.cue?.id ?? null,
      });
      await openPracticeDay(session.startedAt);
      lastBallAt = null;
      const firstSeen = opts.visit ? visitFirstSeen(session.startedAt) : null;
      if (firstSeen !== null) {
        await data.setSessionFirstSeen(session.id, firstSeen);
        session.firstSeenAt = firstSeen;
      }
      set({
        session,
        sessionShots: [],
        lastShot: null,
        // set with the session, so no ball can land between the two
        activeVisit: opts.visit ?? null,
        activeIntent: defaultIntent,
      });
    },
    async startVisit(
      env: Environment,
      visit: ActiveVisit,
      clubId: string | null,
    ) {
      // over another stepped visit, the golfer's own call is the one it saved
      const callBefore = callAfterVisit ?? get().activeCall;
      await get().startSession(env, {
        defaultIntent: 'stock',
        ...(clubId ? { focusClubId: clubId } : {}),
        visit,
      });
      // a visit that sets the call ball by ball hands the golfer's own back
      callAfterVisit = visit.steps?.some((s) => s.targetM !== null)
        ? callBefore
        : null;
      await applyStep(visit, 1);
    },
    async endSession(at?: number) {
      const current = get().session;
      if (!current) return;
      const endedAt = at ?? Date.now();
      await data.endSession(current.id, endedAt);
      if (current.visitKind !== null) lastVisitEndAt = endedAt;
      // only a planned visit ends on a ball whose swing is still to come
      justEnded =
        current.visitKind !== null ? { id: current.id, at: Date.now() } : null;
      if (callAfterVisit) {
        set({ activeCall: callAfterVisit });
        callAfterVisit = null;
      }
      // A planned visit's balls stay on screen until the next session
      // starts: their numbers may only show now that it has ended.
      if (current.visitKind !== null) {
        set({ session: null, activeVisit: null });
      } else {
        set({
          session: null,
          activeVisit: null,
          sessionShots: [],
          lastShot: null,
        });
      }
    },
    async closeIdleVisit(now: number, idleMs: number) {
      const session = get().session;
      if (!session || session.visitKind === null) return false;
      const last = Math.max(
        session.firstSeenAt ?? session.startedAt,
        lastSwingOrShotAt ?? 0,
      );
      if (now - last < idleMs) return false;
      // over at its last ball; with none, when it was last seen
      await get().endSession(lastBallAt ?? last);
      return true;
    },
    async selectClub(clubId: string) {
      const club = await clubById(clubId);
      await activateClub(club);
      // The golfer may always change clubs; leaving a focused block's club
      // makes the session mixed, so its recap stops calling it a block.
      // Drill mode keeps its focus: the wedge ladder IS a club sweep.
      const session = get().session;
      if (
        session?.focusClubId &&
        session.focusClubId !== clubId &&
        get().drill === null
      ) {
        set({ session: await data.clearSessionFocus(session.id) });
      }
    },
    async createClub(input: Omit<Club, 'id' | 'createdAt' | 'sensorMode'>) {
      const club = await data.createClub(input);
      await activateClub(club);
      return club;
    },
    setActiveIntent(intent: ShotIntent) {
      set({ activeIntent: intent });
    },
    setActiveCall(call: ActiveCall) {
      set({ activeCall: call });
    },
    setShowAfter(showAfter: ShowAfter) {
      set({ showAfter });
    },
    setBall(ball: BallInUse) {
      set({ ball });
    },
    async setShotGuess(
      shotId: string,
      side: GuessSide | null,
      depth: GuessDepth | null,
    ) {
      await data.setShotGuess(shotId, side, depth);
      set({
        sessionShots: get().sessionShots.map((s) =>
          s.id === shotId ? { ...s, guessSide: side, guessDepth: depth } : s,
        ),
      });
    },
    async endPracticeDay() {
      // The day a visit started on, so a visit that runs past midnight ends
      // its own day, not the next one.
      const endedAt = Date.now();
      const day = practiceDayOf(get().session?.startedAt ?? endedAt);
      const known = await data.getPracticeDay(day);
      if (known?.endedAt != null) {
        set({ dayEndedAt: known.endedAt });
        return null;
      }
      // Marked before the session ends, so whatever reacts to the session
      // ending already sees the day as over.
      await data.setPracticeDayEnded(day, endedAt);
      set({ dayEndedAt: endedAt });
      await get().endSession();
      return day;
    },
    async restoreDay() {
      // No session is live when the store starts: one left open by a crash
      // or restart is over, so it can't stand as today's visit "now".
      for (const open of (await data.listSessions()).filter(
        (x) => x.endedAt === null,
      )) {
        // over at its last ball, not now
        const last = Math.max(
          open.startedAt,
          ...(await data.listShots(open.id)).map((shot) => shot.capturedAt),
        );
        await data.endSession(open.id, last);
      }
      const today = await data.getPracticeDay(practiceDayOf(Date.now()));
      const sessions = [...(await data.listSessions())].sort(
        (a, b) => b.startedAt - a.startedAt,
      );
      let ballModel: string | null = DEFAULT_BALL_MODEL;
      for (const session of sessions) {
        const shots = await data.listShots(session.id);
        if (shots.length === 0) continue;
        const last = shots.reduce((a, b) =>
          b.capturedAt > a.capturedAt ? b : a,
        );
        ballModel = last.ballModel ?? DEFAULT_BALL_MODEL;
        break;
      }
      set({
        dayEndedAt: today?.endedAt ?? null,
        ball: { model: ballModel, tempC: null },
      });
    },
    async setShotIntent(shotId: string, intent: ShotIntent) {
      await data.setShotIntent(shotId, intent);
      set({
        sessionShots: get().sessionShots.map((s) =>
          s.id === shotId ? { ...s, intent } : s,
        ),
      });
    },
    async setShotWarmup(shotId: string, warmup: boolean) {
      await data.setShotWarmup(shotId, warmup);
      set({
        sessionShots: get().sessionShots.map((s) =>
          s.id === shotId ? { ...s, warmup } : s,
        ),
      });
    },

    /* ── WristSlice ── */
    wristConnection: wrist?.getState() ?? 'disconnected',
    wristDevice: null,
    wristBatteryPercent: null,
    wristHold: null,
    wristAlert: null,
    startWristScan() {
      wrist?.startScan();
    },
    stopWristScan() {
      wrist?.stopScan();
    },
    async connectWrist(deviceId: string) {
      if (!wrist) throw new Error('No wrist sensor configured');
      await wrist.connect(deviceId);
    },
    disconnectWrist() {
      wristUserDisconnecting = true;
      wrist?.disconnect();
    },
    dismissWristAlert() {
      set({ wristAlert: null });
    },

    /* ── DrillSlice ── */
    drill: null,
    async startDrill(wedgeClubIds: string[]) {
      const clubs = await data.listClubs({ includeArchived: true });
      const wedges = wedgeClubIds.map((id) => {
        const club = clubs.find((c) => c.id === id);
        if (!club) throw new Error(`Unknown club: ${id}`);
        return club;
      });
      drillWedges = wedges;
      drillReps = await data.listDrillReps(wedgeClubIds);
      const repShots = new Set(drillReps.map((r) => r.shotId));
      drillExtra = new Map();
      for (const w of wedges) {
        const shots = await data.listShotsByClub(w.id);
        drillExtra.set(
          w.id,
          shots.flatMap((shot) =>
            shot.wrist &&
            shot.flight &&
            !shot.discarded &&
            !repShots.has(shot.id)
              ? [
                  {
                    topAngleDeg: swingMetrics(shot.wrist).topAngleDeg,
                    carryM: shot.flight.carryM,
                  },
                ]
              : [],
          ),
        );
      }
      set({
        drill: {
          plan: drillPlanNow(),
          active: null,
          lastRep: null,
        },
      });
    },
    endDrill() {
      drillWedges = [];
      drillReps = [];
      drillExtra = new Map();
      repBySwing.clear();
      set({ drill: null });
    },
    async selectDrillRung(clubId: string, rung: DrillRung) {
      if (!get().drill) return;
      // Re-tags subsequent shots. Wedges are all sensor-mode 'iron', so the
      // underlying selectClub costs no device round-trip between rungs.
      await get().selectClub(clubId);
      const drill = get().drill;
      if (!drill) return;
      set({ drill: { ...drill, active: { clubId, rung } } });
    },
  }));

  async function clubById(clubId: string): Promise<Club> {
    const clubs = await data.listClubs({ includeArchived: true });
    const club = clubs.find((c) => c.id === clubId);
    if (!club) throw new Error(`Unknown club: ${clubId}`);
    return club;
  }

  /** re-tag is free; only a sensor-mode change costs a device round-trip */
  async function activateClub(club: Club): Promise<void> {
    const previous = get().activeClub;
    if (previous?.sensorMode !== club.sensorMode) {
      await monitor.setClub(club.sensorMode);
    }
    set({ activeClub: club });
  }

  const { getState: get, setState: set } = store;

  async function ensureSession() {
    const existing = get().session;
    if (existing) return existing;
    // Implicit "quick session" (BUILD_SPEC F2): never lose a shot because no
    // session was started. Nobody declared a focus, so it is mixed. The club
    // is resolved first: after a restart it comes from the last shot hit,
    // which the new, empty session would hide.
    await ensureClub();
    const session = await data.createSession({
      name: 'Quick session',
      notes: null,
      startedAt: Date.now(),
      environment: getDefaultEnvironment(),
      focusClubId: null,
    });
    await openPracticeDay(session.startedAt);
    set({ session, sessionShots: [] });
    return session;
  }

  /**
   * A session starting on a day re-opens that day if it was ended: the day's
   * last visit is the last one hit, not the last one ended.
   */
  async function openPracticeDay(at: number): Promise<void> {
    const day = await data.getPracticeDay(practiceDayOf(at));
    if (day?.endedAt != null) await data.setPracticeDayEnded(day.day, null);
    set({ dayEndedAt: null });
  }

  async function ensureClub(): Promise<Club> {
    const active = get().activeClub;
    if (active) return active;
    const clubs = await data.listClubs();
    // Nothing picked since the hub started: carry on with the club of the
    // last shot hit, not the first in the bag. A restart mid-practice
    // otherwise files the next shots under the Driver without a word, which
    // corrupts two buckets' statistics at once (seen live, 2026-12-17).
    const latest = (await data.listSessions()).sort(
      (a, b) => b.startedAt - a.startedAt,
    )[0];
    const lastShot = latest
      ? (await data.listShots(latest.id)).sort(
          (a, b) => b.capturedAt - a.capturedAt,
        )[0]
      : undefined;
    const lastClubId = lastShot?.clubId ?? latest?.focusClubId;
    const fallback = clubs.find((club) => club.id === lastClubId) ?? clubs[0];
    if (!fallback) throw new Error('No clubs exist — seed defaults first');
    set({ activeClub: fallback });
    return fallback;
  }

  // Wrist↔shot correlation buffers (only used when a wrist service is wired).
  const pendingSwings: { swing: WristShot; at: number }[] = [];
  const pendingShots: { record: ShotRecord; at: number }[] = [];
  // Swings that fired before any session existed. The session's FIRST swing
  // routinely lands here (the wrist event beats the MINI record that lazily
  // creates the quick session) — if it went unlogged, the coach export would
  // lose a real swing from wrist_coverage AND lose the ambiguity that guards
  // its one-to-one pairing. Flushed into wrist_swings by the shot handler
  // right after ensureSession; pruned on the same horizon as the join.
  const preSessionSwings: { swing: WristShot; at: number }[] = [];
  // The session that just ended, and when: a visit ends on its last ball, and
  // that ball's swing finishes after it, so a swing within the join horizon
  // of the end still belongs to it.
  let justEnded: { id: string; at: number } | null = null;
  // The golfer's call from before a visit that set it ball by ball.
  let callAfterVisit: ActiveCall | null = null;

  // Drill-mode closure state. drillReps mirrors the persisted rows for the
  // drill's wedges (SQLite stays the source of truth); repBySwing lets the
  // wrist↔shot join late-attach a carry to the rep created for that swing.
  let drillWedges: Club[] = [];
  let drillReps: DrillRep[] = [];
  // the wedges' other swings with a wrist reading and a carry: points for
  // the angle↔carry fit, never reps (training design §12)
  let drillExtra = new Map<string, CarrySample[]>();
  const repBySwing = new Map<WristShot, string>();
  const drillPlanNow = (): DrillPlan =>
    computeDrillPlan(drillWedges, drillReps, DRILL_FLOOR_CARRY_M, drillExtra);

  function nearestWithin(times: { at: number }[], target: number): number {
    let best = -1;
    let bestDelta = JOIN_WINDOW_MS;
    times.forEach((entry, i) => {
      const delta = Math.abs(entry.at - target);
      if (delta <= bestDelta) {
        bestDelta = delta;
        best = i;
      }
    });
    return best;
  }

  function prune(now: number): void {
    while (pendingSwings.length && now - pendingSwings[0].at > PRUNE_MS) {
      pendingSwings.shift();
    }
    while (pendingShots.length && now - pendingShots[0].at > PRUNE_MS) {
      pendingShots.shift();
    }
  }

  async function attachWrist(
    record: ShotRecord,
    swing: WristShot,
  ): Promise<void> {
    await data.attachWrist(record.id, swing);
    set({
      sessionShots: get().sessionShots.map((s) =>
        s.id === record.id ? { ...s, wrist: swing } : s,
      ),
    });

    const repId = repBySwing.get(swing);
    if (!repId) {
      // a drill wedge swung outside the rungs still feeds its fit
      const drill = get().drill;
      const extra = drillExtra.get(record.clubId);
      if (!drill || !extra || !record.flight || record.discarded) return;
      extra.push({
        topAngleDeg: swingMetrics(swing).topAngleDeg,
        carryM: record.flight.carryM,
      });
      set({ drill: { ...drill, plan: drillPlanNow() } });
      return;
    }
    repBySwing.delete(swing);
    // No flight ⇒ no carry to learn from (putter guard; wedges always fly).
    if (!record.flight) return;
    await data.setDrillRepCarry(repId, record.id, record.flight.carryM);
    const rep = drillReps.find((r) => r.id === repId);
    if (rep) {
      rep.shotId = record.id;
      rep.carryM = record.flight.carryM;
    }
    const drill = get().drill;
    if (drill) {
      set({
        drill: { ...drill, plan: drillPlanNow() },
      });
    }
  }

  /** Something seen on the mat: the sensor connecting, a swing or a shot. */
  async function noteSeen(at: number, swingOrShot: boolean): Promise<void> {
    if (lastSeenAt === null || at - lastSeenAt > tripGapMs) tripFrom = at;
    lastSeenAt = at;
    if (swingOrShot) lastSwingOrShotAt = at;
    // a visit started before anything was seen starts its clock now
    const session = get().session;
    if (session && session.visitKind !== null && session.firstSeenAt === null) {
      await data.setSessionFirstSeen(session.id, at);
      set({ session: { ...session, firstSeenAt: at } });
    }
  }

  async function handleShot(measured: MeasuredShot): Promise<void> {
    // Monitor already dedups; this guards the store against replays across
    // reconnects within one session.
    if (get().sessionShots.some((s) => s.shotGuid === measured.shotGuid)) {
      return;
    }
    await noteSeen(Date.now(), true);
    const session = await ensureSession();
    lastBallAt = Date.now();
    // flush swings that beat the session into existence — the first ball's
    // own swing routinely does — dropping any beyond the join horizon
    const flushAt = Date.now();
    for (const held of preSessionSwings.splice(0)) {
      if (flushAt - held.at <= PRUNE_MS) {
        await logWristSwing(session.id, held.swing);
      }
    }
    const club = await ensureClub();
    // Flight simulation is meaningless for putts (no ballistic flight).
    const flight =
      club.category === 'putter'
        ? null
        : flightModel.simulate(
            launchConditionsFrom(measured),
            session.environment,
          );
    // Stamp the active intent at capture (Insights §6.1). Nothing is tagged
    // warmup: a visit is five or six balls, and its first balls are the data
    // (training design, section 10 row 2). The tag stays re-taggable by hand.
    const { activeIntent, activeCall, showAfter, ball, activeVisit } = get();
    // In a planned visit: the ball's number, and a test ball's stock call
    // (training design §1: on test balls the call is always your stock shot).
    const visitBall = activeVisit
      ? visitBallsHit(activeVisit, get().sessionShots) + 1
      : null;
    const step =
      activeVisit && visitBall !== null
        ? visitStepFor(activeVisit, visitBall)
        : null;
    const testBall =
      activeVisit !== null &&
      visitBall !== null &&
      activeVisit.testBalls.includes(visitBall);
    const record = await data.insertShot(
      session.id,
      club.id,
      measured,
      flight,
      {
        intent: testBall ? 'stock' : activeIntent,
        callHeight: testBall ? 'stock' : activeCall.height,
        callTargetM: step?.targetM ?? activeCall.targetM,
        // a free visit is anything you like, the golfer's own setting too
        showAfter: step
          ? step.showAfter
          : activeVisit && activeVisit.kind !== 'free'
            ? activeVisit.showAfter
            : showAfter,
        // only a ball hit with the target's wedge is hit at it
        wedgeTargetId:
          step && step.clubId === club.id ? step.wedgeTargetId : null,
        ballModel: ball.model,
        ballTempC: ball.tempC,
        visitBall,
        testBall,
      },
    );
    set({
      lastShot: measured,
      sessionShots: [record, ...get().sessionShots],
    });

    if (wrist) {
      const arrivalAt = Date.now();
      prune(arrivalAt);
      const idx = nearestWithin(pendingSwings, arrivalAt);
      if (idx >= 0) {
        const [{ swing }] = pendingSwings.splice(idx, 1);
        await attachWrist(record, swing);
      } else {
        pendingShots.push({ record, at: arrivalAt });
      }
    }

    // The visit's last ball ends it; otherwise the next ball's step is set.
    if (
      activeVisit?.balls != null &&
      visitBall !== null &&
      visitBall >= activeVisit.balls
    ) {
      await get().endSession();
    } else if (activeVisit && visitBall !== null) {
      await applyStep(activeVisit, visitBall + 1);
    }
  }

  /** Put the club and call of a visit's ball in hand, where its step sets
      them, so the screen shows what to hit next. */
  async function applyStep(visit: ActiveVisit, ball: number): Promise<void> {
    const step = visitStepFor(visit, ball);
    if (!step) return;
    if (get().activeClub?.id !== step.clubId) {
      await get().selectClub(step.clubId);
    }
    if (step.targetM !== null) {
      set({ activeCall: { ...get().activeCall, targetM: step.targetM } });
    }
  }

  /** Judge a swing against the active rung, persist it as a DrillRep, and
      publish the recomputed plan + lastRep feedback. Runs BEFORE the
      wrist↔shot join so the rep is in repBySwing by the time attachWrist
      fires for a shot that arrived first. */
  async function recordDrillRep(
    drill: DrillState,
    active: { clubId: string; rung: DrillRung },
    swing: WristShot,
  ): Promise<void> {
    const metrics = swingMetrics(swing);
    const rungPlan = drill.plan.wedges
      .find((w) => w.club.id === active.clubId)
      ?.rungs.find((r) => r.rung === active.rung);
    const targetAngleDeg = rungPlan?.targetAngleDeg ?? null;
    const outcome = classifyRep(
      metrics.topAngleDeg,
      targetAngleDeg,
      rungPlan?.toleranceDeg ?? 0,
    );
    const rep = await data.insertDrillRep({
      clubId: active.clubId,
      rung: active.rung,
      shotId: null,
      tMs: swing.tImpactMs,
      topAngleDeg: metrics.topAngleDeg,
      topExtensionDeg: metrics.topExtensionDeg,
      backswingMs: metrics.backswingMs,
      downswingMs: metrics.downswingMs,
      targetAngleDeg,
      outcome,
      carryM: null,
    });
    drillReps.push(rep);
    repBySwing.set(swing, rep.id);
    set({
      drill: {
        plan: drillPlanNow(),
        active,
        lastRep: {
          repId: rep.id,
          clubId: active.clubId,
          rung: active.rung,
          outcome,
          topAngleDeg: metrics.topAngleDeg,
          targetAngleDeg,
          deltaDeg:
            targetAngleDeg === null
              ? null
              : metrics.topAngleDeg - targetAngleDeg,
          at: Date.now(),
        },
      },
    });
  }

  /** Log a validated swing for the coach export's coverage. Isolated
      failure: a DB hiccup here must not cost the drill rep or the join. */
  async function logWristSwing(
    sessionId: string,
    swing: WristShot,
  ): Promise<void> {
    await data
      .insertWristSwing({
        sessionId,
        tImpactMs: swing.tImpactMs,
        // the live wrist service always attaches a coach result; a missing
        // one means extraction never ran — integrity unknown, glitch
        coach: swing.coach ?? { status: 'dropped', reason: 'glitch' },
      })
      .catch((err: Error) => onError(err));
  }

  async function handleSwing(swing: WristShot): Promise<void> {
    await noteSeen(Date.now(), true);
    // Log EVERY validated swing — including practice swings the join below
    // will never match (they'd otherwise age out of the buffer without a
    // trace). With no session yet, hold the swing for the shot handler to
    // flush once its ensureSession runs.
    const session = get().session;
    const recent =
      justEnded && swing.tImpactMs - justEnded.at <= PRUNE_MS
        ? justEnded
        : null;
    if (session) {
      await logWristSwing(session.id, swing);
    } else if (recent) {
      await logWristSwing(recent.id, swing);
    } else {
      while (
        preSessionSwings.length &&
        swing.tImpactMs - preSessionSwings[0].at > PRUNE_MS
      ) {
        preSessionSwings.shift();
      }
      preSessionSwings.push({ swing, at: swing.tImpactMs });
    }
    const drill = get().drill;
    if (drill?.active) {
      await recordDrillRep(drill, drill.active, swing);
    }
    prune(swing.tImpactMs);
    const idx = nearestWithin(pendingShots, swing.tImpactMs);
    if (idx >= 0) {
      const [{ record }] = pendingShots.splice(idx, 1);
      await attachWrist(record, swing);
    } else {
      // Practice swings fire the wrist unit but produce no shot — they simply
      // age out of the buffer unmatched.
      pendingSwings.push({ swing, at: swing.tImpactMs });
    }
  }

  monitor.on('connection', (connection) => set({ connection }));
  monitor.on('device', (device) => set({ device }));
  monitor.on('ballDetected', (_mode, exists) => set({ ballReady: exists }));
  monitor.on('shot', (measured) => {
    void handleShot(measured).catch((err: Error) => onError(err));
  });
  wrist?.on('connection', (wristConnection) => {
    const wasConnected = get().wristConnection === 'connected';
    const dropped =
      wristConnection === 'disconnected' ||
      wristConnection === 'error' ||
      wristConnection === 'poweredOff';
    // A drop from a live connection that the user didn't ask for is a death.
    const died = wasConnected && dropped && !wristUserDisconnecting;
    if (wristConnection === 'connected' || wristConnection === 'disconnected') {
      wristUserDisconnecting = false;
    }
    if (wristConnection === 'connected' && !wasConnected) {
      void noteSeen(Date.now(), false).catch((err: Error) => onError(err));
    }
    set(
      wristConnection === 'connected'
        ? { wristConnection, wristAlert: null }
        : {
            wristConnection,
            wristHold: null,
            wristAlert: died
              ? 'HackMotion disconnected — wrist data paused. Reconnect to resume.'
              : get().wristAlert,
          },
    );
  });
  wrist?.on('device', (wristDevice) => set({ wristDevice }));
  wrist?.on('battery', (wristBatteryPercent) => set({ wristBatteryPercent }));
  wrist?.on('hold', (wristHold) => set({ wristHold }));
  wrist?.on('swing', (swing) => {
    void handleSwing(swing).catch((err: Error) => onError(err));
  });

  return store;
}
