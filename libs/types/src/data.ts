import { AnalysisRecord } from './analysis';
import { Clip, ClipSync, ImpactFrames } from './clip';
import { Club } from './club';
import { DrillRep } from './drill';
import {
  CallHeight,
  GuessDepth,
  GuessSide,
  ShotIntent,
  VisitKind,
  ShowAfter,
} from './enums';
import { FlightResult } from './flight';
import { Experiment, Prediction, WedgeTarget } from './experiment';
import { CueInHead, Focus, FocusCue } from './focus';
import { Environment, Session } from './session';
import { MeasuredShot, ShotRecord } from './shot';
import { WristShot, WristSwingRecord } from './wrist';

/** A practice day (local date) the golfer ended. */
export interface PracticeDay {
  day: string;
  endedAt: number | null;
}

/** What is stamped on a shot at capture, beyond the measurement. Every field
    is optional; an absent one takes its stored default. */
export interface ShotCaptureTags {
  intent?: ShotIntent;
  warmup?: boolean;
  callHeight?: CallHeight;
  callTargetM?: number | null;
  showAfter?: ShowAfter;
  ballModel?: string | null;
  ballTempC?: number | null;
  visitBall?: number | null;
  testBall?: boolean;
  wedgeTargetId?: string | null;
}

/* ───────────────────────── persistence — WP2 public API ───────────────────────── */
/** A shot with video, and what decides whether it may be shown yet. */
export interface CapturedShotRef {
  shotId: string;
  capturedAt: number;
  showAfter: ShowAfter;
}

export interface DataStore {
  // clubs
  createClub(
    input: Omit<Club, 'id' | 'createdAt' | 'sensorMode'>,
  ): Promise<Club>;
  updateClub(id: string, patch: Partial<Club>): Promise<Club>;
  listClubs(opts?: { includeArchived?: boolean }): Promise<Club[]>;
  archiveClub(id: string): Promise<void>;
  // sessions — defaultIntent/focusClubId optional so callers predating them
  // keep compiling; both default to their unfocused/quarantine value
  createSession(
    input: Omit<
      Session,
      | 'id'
      | 'createdAt'
      | 'endedAt'
      | 'defaultIntent'
      | 'focusClubId'
      | 'visitKind'
      | 'visitIndex'
      | 'cueId'
      | 'cueInHead'
      | 'firstSeenAt'
    > & {
      defaultIntent?: ShotIntent;
      focusClubId?: string | null;
      visitKind?: VisitKind | null;
      visitIndex?: number | null;
      cueId?: string | null;
    },
  ): Promise<Session>;
  /** The after-visit tap on a work visit. */
  setCueInHead(sessionId: string, answer: CueInHead): Promise<void>;
  /** `at` defaults to now */
  endSession(id: string, at?: number): Promise<Session>;
  /** When the hub first saw the visit (section 12, Visit length and count). */
  setSessionFirstSeen(id: string, at: number): Promise<void>;
  /** A choice the golfer made, kept by name; null when never made. */
  getChoice(key: string): Promise<string | null>;
  setChoice(key: string, value: string): Promise<void>;
  /** The golfer changed clubs mid-session: the session is mixed from now on. */
  clearSessionFocus(id: string): Promise<Session>;
  /** Re-file a session's environment (re-flying its shots at the real altitude). */
  setSessionEnvironment(id: string, environment: Environment): Promise<void>;
  getSession(id: string): Promise<Session | null>;
  listSessions(): Promise<Session[]>;
  // shots — opts optional so pre-Insights callers keep compiling
  insertShot(
    sessionId: string,
    clubId: string,
    m: MeasuredShot,
    flight: FlightResult | null,
    opts?: ShotCaptureTags,
  ): Promise<ShotRecord>;
  attachFlight(shotId: string, flight: FlightResult): Promise<void>;
  /** Late-attach wrist mechanics once a swing is correlated to this shot. */
  attachWrist(shotId: string, wrist: WristShot): Promise<void>;
  setShotDiscarded(shotId: string, discarded: boolean): Promise<void>;
  /** Per-shot intent override (or warmup re-tag into a real bucket). */
  setShotIntent(shotId: string, intent: ShotIntent): Promise<void>;
  setShotWarmup(shotId: string, warmup: boolean): Promise<void>;
  /** The golfer's guess for a ball, before its numbers show. */
  setShotGuess(
    shotId: string,
    side: GuessSide | null,
    depth: GuessDepth | null,
  ): Promise<void>;
  /** Mark a practice day ended at `endedAt`; null reopens it. */
  setPracticeDayEnded(day: string, endedAt: number | null): Promise<void>;
  /** A practice day's record; null when nothing was ever set for it. */
  getPracticeDay(day: string): Promise<PracticeDay | null>;
  // experiments on the wedge game (training design §5)
  /** Start a question with the golfer's prediction, written once with it.
      Refused while the same question is already running. */
  createExperiment(
    question: number,
    prediction: Prediction,
  ): Promise<Experiment>;
  listExperiments(): Promise<Experiment[]>;
  endExperiment(id: string): Promise<void>;
  insertWedgeTarget(
    target: Omit<WedgeTarget, 'id' | 'drawnAt'>,
  ): Promise<WedgeTarget>;
  /** oldest first */
  listWedgeTargets(): Promise<WedgeTarget[]>;
  // the focus and its cues (training design §3, §5, §12)
  /** Refused while another focus is open. */
  createFocus(
    focus: Omit<Focus, 'id' | 'createdAt' | 'endedAt' | 'endReason'>,
  ): Promise<Focus>;
  /** oldest first */
  listFocuses(): Promise<Focus[]>;
  endFocus(id: string, reason: string): Promise<void>;
  createCue(cue: Omit<FocusCue, 'id' | 'createdAt'>): Promise<FocusCue>;
  /** oldest first */
  listCues(focusId: string): Promise<FocusCue[]>;
  listShots(sessionId: string): Promise<ShotRecord[]>;
  listShotsByClub(
    clubId: string,
    opts?: { sinceSessionId?: string },
  ): Promise<ShotRecord[]>;
  // wrist swings (every validated swing during a session, practice included,
  // so the coach export can count unpaired swings — the live join buffer
  // silently ages them out)
  insertWristSwing(
    input: Omit<WristSwingRecord, 'id' | 'createdAt'>,
  ): Promise<WristSwingRecord>;
  /** tImpactMs ascending. */
  listWristSwings(sessionId: string): Promise<WristSwingRecord[]>;
  // analyses
  saveAnalysis(a: AnalysisRecord): Promise<void>;
  listAnalyses(sessionId: string): Promise<AnalysisRecord[]>;
  // drill reps (wedge distance-control drill; targets are always recomputed
  // from reps by @golf/drill, never persisted)
  insertDrillRep(input: Omit<DrillRep, 'id' | 'createdAt'>): Promise<DrillRep>;
  /** Late-attach the joined shot's computed carry once the Mini reports. */
  setDrillRepCarry(
    repId: string,
    shotId: string,
    carryM: number,
  ): Promise<void>;
  /** All reps for these wedges across all time, createdAt ascending. */
  listDrillReps(clubIds: string[]): Promise<DrillRep[]>;
  // swing clips (Phase 2) — `shotId` is assigned by the capture request the
  // clip was uploaded against, never inferred from timing (see clip.ts)
  insertClip(input: Omit<Clip, 'id' | 'createdAt'>): Promise<Clip>;
  /** Locate impact once the clip has been analysed for it. */
  setClipImpactOffset(
    clipId: string,
    sync: ClipSync,
    impactOffsetMs: number,
  ): Promise<void>;
  getClip(id: string): Promise<Clip | null>;
  /** capturedAt ascending. */
  listClips(sessionId: string): Promise<Clip[]>;
  listClipsByShot(shotId: string): Promise<Clip[]>;
  /** Clips captured before this instant, capturedAt ascending. */
  listClipsBefore(capturedAt: number): Promise<Clip[]>;
  /** Drops a clip's row; its shot and the shot's data stay. */
  deleteClip(id: string): Promise<void>;
  // impact frames (EYE MINI) — assigned by capture request, like a clip
  insertImpactFrames(
    input: Omit<ImpactFrames, 'id' | 'createdAt'>,
  ): Promise<ImpactFrames>;
  getImpactFrames(id: string): Promise<ImpactFrames | null>;
  /** capturedAt ascending. */
  listImpactFrames(sessionId: string): Promise<ImpactFrames[]>;
  listImpactFramesByShot(shotId: string): Promise<ImpactFrames[]>;
  /** The shot with the newest clip or impact frames, any session; null if none. */
  latestCapturedShot(): Promise<CapturedShotRef | null>;
}
