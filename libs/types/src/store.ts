import { z } from 'zod';

import { Club } from './club';
import { DiscoveredDevice } from './device';
import { DrillPlan, DrillRepFeedback, DrillRung } from './drill';
import {
  CallHeight,
  ConnectionState,
  GuessDepth,
  GuessSide,
  ShotIntent,
  ShowAfter,
  VisitKind,
} from './enums';
import { Environment, Session } from './session';
import { MeasuredShot, ShotRecord } from './shot';
import { WristConnectionState, WristDevice, WristHold } from './wrist';

/* ───────────────────────── store (zustand) — shapes only ───────────────────────── */
export interface ConnectionSlice {
  connection: z.infer<typeof ConnectionState>;
  device: DiscoveredDevice | null;
  startDiscovery(): void;
  connect(ip: string): Promise<void>;
  disconnect(): void;
}
export interface LiveSlice {
  ballReady: boolean;
  lastShot: MeasuredShot | null;
  sessionShots: ShotRecord[]; // shots in the active session, newest first
}
/**
 * From one ball of a planned visit on: the club, the called carry and when
 * the numbers show, and the wedge-game target the balls are hit at. A
 * wedge-game visit has two: yesterday's target's test balls, then today's.
 */
export interface VisitStep {
  fromBall: number;
  clubId: string;
  /** the carry the ball is called at; null leaves the golfer's own call */
  targetM: number | null;
  showAfter: ShowAfter;
  wedgeTargetId: string | null;
}

/** A planned visit being hit (training design §1). */
export interface ActiveVisit {
  kind: VisitKind;
  /** its place in the day */
  index: number;
  /** the visit ends itself after this many balls; null = any number */
  balls: number | null;
  /** ball numbers that are test balls: stamped as a stock call */
  testBalls: readonly number[];
  /** when its balls' numbers show */
  showAfter: ShowAfter;
  /** after this ball the wrist sensor is re-strapped and recalibrated */
  restrapAfterBall: number | null;
  /** ball by ball, where the visit sets club, call and showing itself */
  steps?: readonly VisitStep[];
  /** a work visit's cue: its balls after the test balls are hit humming it */
  cue?: { id: string; text: string } | null;
  /**
   * The number of the visit's first ball here: a check left unfinished
   * carries on at the next trip that day with its numbering (section 12,
   * Visit length and count). 1 when absent.
   */
  firstBall?: number;
}

/** Balls of the active visit hit so far, earlier trips' included. */
export function visitBallsHit(
  visit: ActiveVisit,
  sessionShots: readonly { discarded: boolean }[],
): number {
  return (
    (visit.firstBall ?? 1) - 1 + sessionShots.filter((s) => !s.discarded).length
  );
}

/** The step a visit's ball falls in; null when the visit has none. */
export function visitStepFor(
  visit: ActiveVisit,
  ball: number,
): VisitStep | null {
  let found: VisitStep | null = null;
  for (const step of visit.steps ?? []) {
    if (step.fromBall <= ball) found = step;
  }
  return found;
}

export interface StartSessionOptions {
  defaultIntent?: ShotIntent;
  /** the day plan's visit this session is; active from its first ball */
  visit?: ActiveVisit;
  /**
   * Declares the session a focused block on this club, and activates it.
   * Omitted = a mixed session on whatever club is in hand.
   */
  focusClubId?: string;
}

/** The rest of the call stamped on each incoming ball; `activeIntent` is its
    shape. A target carry of null = no target called. */
export interface ActiveCall {
  height: CallHeight;
  targetM: number | null;
}

/** The ball in use, stamped on each shot; null = not said. */
export interface BallInUse {
  model: string | null;
  tempC: number | null;
}

/** The ball every shot is tagged with unless changed (decision 11). */
export const DEFAULT_BALL_MODEL = 'Pro V1x Left Dash';

export interface ActiveSessionSlice {
  session: Session | null;
  activeClub: Club | null;
  /** intent stamped onto every incoming shot (Insights §6.1); starts at the
      session's defaultIntent, changeable mid-session via setActiveIntent */
  activeIntent: ShotIntent;
  activeCall: ActiveCall;
  /** when each new ball's numbers show: straight away, or after its visit */
  showAfter: ShowAfter;
  ball: BallInUse;
  startSession(env: Environment, opts?: StartSessionOptions): Promise<void>;
  /**
   * Start one of the day's planned visits: a session on `clubId` (the club
   * in hand when null), tagged with the visit. Each ball gets its number in
   * the visit; test balls are stamped as a stock call; the visit's own
   * show-after applies; after its last ball the visit ends itself, leaving
   * its balls on screen until the next session starts.
   */
  startVisit(
    env: Environment,
    visit: ActiveVisit,
    clubId: string | null,
  ): Promise<void>;
  /** the planned visit being hit; null outside one */
  activeVisit: ActiveVisit | null;
  /** `at`: when it ended, its last ball or tap; defaults to now */
  endSession(at?: number): Promise<void>;
  /**
   * Visit length and count (section 12): a planned visit closes after
   * `idleMs` with no swing or shot, at its last ball (or when it was last
   * seen, with no ball). True when it closed one.
   */
  closeIdleVisit(now: number, idleMs: number): Promise<boolean>;
  /**
   * Re-tags; reconfigures the sensor only if the mode changes. Allowed at any
   * time: switching away from a focused session's club makes it mixed
   * (drill mode keeps its focus; the wedge ladder spans clubs by design).
   */
  selectClub(clubId: string): Promise<void>;
  // quick-add mid-session
  createClub(
    input: Omit<Club, 'id' | 'createdAt' | 'sensorMode'>,
  ): Promise<Club>;
  setActiveIntent(intent: ShotIntent): void;
  /** per-shot override / warmup re-tag — persists, then patches sessionShots */
  setShotIntent(shotId: string, intent: ShotIntent): Promise<void>;
  setShotWarmup(shotId: string, warmup: boolean): Promise<void>;
  setActiveCall(call: ActiveCall): void;
  setShowAfter(showAfter: ShowAfter): void;
  setBall(ball: BallInUse): void;
  /** the golfer's guess for a ball, before its numbers show */
  setShotGuess(
    shotId: string,
    side: GuessSide | null,
    depth: GuessDepth | null,
  ): Promise<void>;
  /**
   * End today's practice (training design §10 row 11): ends the session and
   * marks the day ended, which is what releases the coach recap and the
   * Insights panel. Returns the day ended (YYYY-MM-DD): the open visit's
   * day, else today. Null when that day was already ended, so nothing runs
   * twice. A session started later that day opens it again.
   */
  endPracticeDay(): Promise<string | null>;
  /**
   * After a restart: today's tag and whether it was ended, from the store,
   * and the ball of the last shot hit (its temperature is today's to set).
   */
  restoreDay(): Promise<void>;
  /** when today was ended in this run of the store; null while it's open */
  dayEndedAt: number | null;
}

/** Wrist sensor connection, mirrored into the store like ConnectionSlice.
    When no wrist service is wired, state stays 'disconnected', the scan
    actions no-op, and connectWrist rejects. */
export interface WristSlice {
  wristConnection: z.infer<typeof WristConnectionState>;
  wristDevice: WristDevice | null;
  wristBatteryPercent: number | null;
  /** live address-hold progress — the drill's "hold still… GO" countdown;
      null when nothing is holding or the sensor is disconnected */
  wristHold: WristHold | null;
  /** set when the wrist drops UNEXPECTEDLY (BLE/battery), never on a user
      disconnect — drives the dismissable "HackMotion disconnected" toast so a
      silent mid-session death can't quietly ruin a capture. Cleared on
      dismiss or reconnect. */
  wristAlert: string | null;
  startWristScan(): void;
  stopWristScan(): void;
  connectWrist(deviceId: string): Promise<void>;
  disconnectWrist(): void;
  dismissWristAlert(): void;
}

export interface DrillState {
  plan: DrillPlan;
  /** the rung swings are currently judged against; null = observe only */
  active: { clubId: string; rung: DrillRung } | null;
  /** latest judged swing — the UI's sound/haptic trigger */
  lastRep: DrillRepFeedback | null;
}

/** Wedge distance-control drill mode. Orthogonal to the practice pipeline:
    shots keep flowing into the active session; drill mode additionally judges
    each wrist swing against the active rung's learned target. */
export interface DrillSlice {
  drill: DrillState | null; // null = drill mode off
  startDrill(wedgeClubIds: string[]): Promise<void>;
  endDrill(): void;
  /** picks the live target; also activates that wedge so shots re-tag */
  selectDrillRung(clubId: string, rung: DrillRung): Promise<void>;
}
