// Type-only on purpose: the renderer imports this module, and neither the
// engine nor the drill library may ever be pulled into the browser bundle
// (@golf/program validates its content at module load — a cost, and a crash
// surface, that belongs in the hub process alone). `import type` is erased,
// so this file stays a pure contract.
import type { StrikeGuess } from '@golf/analytics';
import type { InsightsWire } from '@golf/insights';
import type {
  DayPhase,
  FocusNeed,
  PlannedVisit,
  StrapOnVerdict,
  Verdict,
  VisitStats,
} from '@golf/training';
import type { CalibrationProgress } from '@golf/wrist';
import {
  ActiveCall,
  AnalysisVerdict,
  BallInUse,
  CallHeight,
  CueInHead,
  Club,
  DiscoveredDevice,
  DrillOutcome,
  DrillRepFeedback,
  DrillRung,
  DrillRungPlan,
  Environment,
  GuessDepth,
  GuessSide,
  Move,
  Prediction,
  Session,
  ShotIntent,
  ShowAfter,
  TargetFrom,
  WristDevice,
} from '@golf/types';

/**
 * Wire contract between the hub process and its localhost web UI (and later
 * the phone capture clients). Snapshots are full-state pushes — small enough
 * at session scale that diffing isn't worth the complexity.
 */

/**
 * What `GET /api/insights` returns: the engine wire over the whole history,
 * or `held` while today has visits and hasn't been ended — Insights wait for
 * the day's last visit (training design §10 row 11).
 */
export type HubInsightsPayload =
  { held: true } | { held: false; insights: InsightsWire };

/** One stored coach recap, flattened for the UI. */
export interface RecapWire {
  session_id: string;
  session_started_at_ms: number;
  created_at_ms: number;
  model: string;
  narrative: string;
  verdict: AnalysisVerdict;
  /**
   * Drill id → display name, for the ids the verdict references. The coach
   * names drills by id (that is what links a recap to the re-measure loop),
   * but an id is not what a person should read over breakfast — and the
   * renderer cannot resolve it itself without bundling the drill library.
   */
  drill_names: Record<string, string>;
}

/**
 * What `GET /api/recaps` returns.
 *
 * `status` describes the recap generation happening RIGHT NOW, not the stored
 * ones: a coach run is a managed-agent session that takes minutes, so an empty
 * `recaps` after a session ends is ambiguous on its own. The status resolves
 * it — 'running' means one is being written, 'error' (with `error`) means the
 * run failed and no recap is coming. Silence would read as "nothing happened".
 */
export interface RecapsPayload {
  status: 'idle' | 'running' | 'error';
  error: string | null;
  recaps: RecapWire[];
}

/** One shot row trimmed for the UI — no trajectory samples over the wire. */
export interface ShotRowDto {
  id: string;
  clubId: string;
  clubName: string;
  capturedAt: number;
  discarded: boolean;
  ballSpeedMs: number | null;
  /** ball launch, measured on every shot (degrees; direction − = left) */
  launchAngleDeg: number;
  launchDirectionDeg: number;
  /** measured spin components (rpm; sidespin + = right) */
  backspinRpm: number;
  sidespinRpm: number;
  clubSpeedMs: number | null;
  smashFactor: number | null;
  carryM: number | null;
  totalM: number | null;
  offlineM: number | null;
  curveM: number | null;
  apexM: number | null;
  /** landing angle from the flight model (degrees), computed like carry */
  descentDeg: number | null;
  /** club delivery (degrees, device sign convention). On the EYE MINI every
      club channel needs the stickers. Null = not measured, never 0. */
  clubPathDeg: number | null;
  faceAngleDeg: number | null;
  faceToPathDeg: number | null;
  attackAngleDeg: number | null;
  dynamicLoftDeg: number | null;
  strikeHMm: number | null;
  strikeVMm: number | null;
  /** Face estimated from start line and path (@golf/analytics estimateFace).
      Display only — never a measurement, never fed to the engine. */
  estFaceDeg: number | null;
  /** Whether the spin agrees with that estimate; 'heel' / 'toe' = it clearly
      does not, with the side gear effect points to. */
  estStrike: StrikeGuess | null;
  hasWrist: boolean;
  intent: ShotIntent;
  warmup: boolean;
  callHeight: CallHeight;
  callTargetM: number | null;
  guessSide: GuessSide | null;
  guessDepth: GuessDepth | null;
  showAfter: ShowAfter;
  ballModel: string | null;
  ballTempC: number | null;
  visitBall: number | null;
  testBall: boolean;
}

/** waiting: can't start yet, its note says why */
export type VisitStatus = 'done' | 'now' | 'next' | 'later' | 'waiting';

export interface PlannedVisitWire extends PlannedVisit {
  clubName: string | null;
  status: VisitStatus;
  /** why it can't start yet; null when it can */
  note: string | null;
  /** the ball it starts at: a check left unfinished carries on (§12) */
  firstBall: number;
}

/**
 * An off morning (§12): the screen says so, with the drop. Nothing else
 * changes; it still counts in every rule.
 */
export interface OffMorningWire {
  /** how far below the club's usual, mph */
  dropMph: number;
  measure: 'club' | 'ball';
}

/** One of the day's two wedge-game visits, as it would start now. */
export interface WedgeSlotWire {
  slot: number;
  balls: number;
  testBalls: number;
  /** today's target for it has had its practice balls */
  done: boolean;
}

/**
 * The wedge game and its experiment (training design §5). Running results
 * are never here: only how many pairs are in, and the verdict once all are.
 */
export interface WedgeGameWire {
  /** predict: the next question waits for your guess; running; verdict: all
      pairs in, read it; plain: no question left to run, targets only */
  stage: 'predict' | 'running' | 'verdict' | 'plain';
  question: { number: number; ask: string; a: string; b: string } | null;
  prediction: Prediction | null;
  pairsDone: number;
  pairsNeeded: number;
  verdict: Verdict | null;
  ready: boolean;
  notReady: string | null;
  slots: WedgeSlotWire[];
  /** your full carry with each wedge; null until it has its full swings */
  wedges: { clubName: string; fullCarryM: number | null }[];
}

/** What the next ball of a visit is hit at, when the visit sets it. */
export interface VisitStepWire {
  clubName: string;
  targetM: number | null;
  test: boolean;
  /** the practice option's way of showing numbers */
  showAfter: ShowAfter;
}

export type WarmUpMeasure = 'clubSpeed' | 'ballSpeed' | 'smash' | 'startLine';

/** How many balls it takes to warm up, for one number (Tim, 17 December). */
export interface WarmUpWire {
  measure: WarmUpMeasure;
  label: string;
  /** the 7-iron and driver checks together */
  warmedBy: number | null;
  enough: boolean;
  /** each early ball's gap from warmed up, in spreads; positive = worse */
  gaps: { ball: number; gap: number }[];
  byClub: { clubName: string; warmedBy: number | null; enough: boolean }[];
}

/** The day plan as the UI shows it (training design §1). */
export interface TrainingDayWire {
  /** practice day number since the program started */
  day: number;
  phase: DayPhase;
  baselineDays: number;
  /** practice days with planned visits that are over */
  baselineDaysDone: number;
  visits: PlannedVisitWire[];
  setupPhoto: boolean;
  /** the next visit may start from here (half an hour after the last); null = any time */
  nextFrom: number | null;
  /** steady ball count: today's limit, null with no history */
  ballLimit: number | null;
  ballsToday: number;
  /** balls the free visit may still take: it stops before the day goes over
      the limit, and planned visits are never cut; null with no limit */
  freeBallsLeft: number | null;
  /** this morning's check sat well below its club's usual: an off morning */
  offMorning: OffMorningWire | null;
  /** off mornings over the last 10 practice days */
  offMorningsInWindow: number;
  /** the wrist sensor's strap-on test (§12, Wrist sensor) */
  strapOn: StrapOnVerdict;
  /** your usual visit length and visits a day, over the last 10 days */
  visitStats: VisitStats;
  /** work visits a day: 3, or 2 once you chose the shorter day */
  workVisits: number;
  /** the review offers the day with two work visits (§12) */
  offerTwoWorkVisits: boolean;
  /** tomorrow's plan, shown once today is ended */
  tomorrow: { day: number; visits: PlannedVisitWire[] } | null;
  /** from the end of the baseline on; null before */
  warmUp: WarmUpWire[] | null;
}

/** The planned visit being hit, ball by ball. */
export interface ActiveVisitWire {
  index: number;
  kind: PlannedVisit['kind'];
  balls: number | null;
  /** balls hit so far (discarded ones don't count) */
  ballsHit: number;
  /** the next ball is a test ball: stock call, no cue */
  nextIsTest: boolean;
  /** take the wrist sensor off, strap it on again and recalibrate now */
  restrapNow: boolean;
  /** the next ball's club and target, where the visit sets them */
  next: VisitStepWire | null;
  /** a work visit's cue: balls after ball 1 are hit humming it */
  cue: string | null;
  /** a wedge-game practice ball's swing from the wedge ladder */
  ladder: LadderHelpWire | null;
  /** how the last ball's swing matched its angle, when its numbers show */
  ladderVerdict: LadderVerdictWire | null;
}

/** A rung's hum: backswing beats, then the impact beat, timed to your swing. */
export interface HumWire {
  rung: DrillRung;
  beats: number;
  backswingMs: number;
  downswingMs: number;
}

/** The wedge ladder's swing for one ball's carry (§12). */
export interface LadderHelpWire {
  /** lead-wrist angle at the top; null until the wedge's fit is learned */
  angleDeg: number | null;
  toleranceDeg: number;
  /** null when this target's option goes without it (the cue question) */
  hum: HumWire | null;
}

export interface LadderVerdictWire {
  shotId: string;
  outcome: DrillOutcome;
  topAngleDeg: number;
  targetAngleDeg: number;
}

/** The ladder drill in the free visit: nine rungs, three wedges. */
export interface DrillWire {
  wedges: { clubId: string; clubName: string; rungs: DrillRungPlan[] }[];
  active: { clubId: string; rung: DrillRung } | null;
  lastRep: DrillRepFeedback | null;
}

/** A cue as the focus card shows it. */
export interface CueWire {
  id: string;
  text: string;
  role: 'pick' | 'work';
  decidedOn: string;
  reason: string | null;
}

/** A move a miss's good and bad balls back, in shown units. */
export interface MoveOfferWire {
  move: Move;
  label: string;
  unit: string;
  baseline: number;
  target: number;
  spread: number;
}

/** One miss priced (§3): strokes a round, its range, the share back in 10 days. */
export interface MissWire {
  id: string;
  clubId: string;
  clubName: string;
  label: string;
  kind: 'average' | 'spread';
  /** how far off it is now: the average off the call, or the spread (§3) */
  now: number;
  unit: string;
  cost: number;
  costRange: [number, number];
  share: number;
  value: number;
  balls: number;
  moves: MoveOfferWire[];
}

/** What to work on next: shown while no focus is open (§3, §12). */
export interface StrokesWire {
  /** baseline days still to play before a focus can start */
  daysLeft: number;
  /** the ranking has been worked out; false while it is under way */
  ranking: boolean;
  /** most valuable first */
  misses: MissWire[];
  /** the focus chosen today, starting tomorrow: its reasons stay on show */
  chosen: {
    clubId: string;
    missId: string | null;
    move: Move;
    startedDay: string;
  } | null;
  /** every move a coach can set a target for */
  allMoves: { move: Move; label: string; unit: string }[];
  cueMaxChars: number;
  /** a lesson pick waiting (§12) */
  lessonWaiting: LessonWaiting | null;
}

/** What a lesson's first focus waits for, and how many days more. */
export interface LessonWaiting {
  date: string;
  needed: number;
  /** 10 mornings after the lesson, or the wrist sensor's strap-on test */
  waitingFor: 'mornings' | 'strap-on';
}

/** A coach's lesson as entered (§12): its amount in shown units. */
export interface LessonWire {
  /** YYYY-MM-DD */
  date: string;
  /** which way the coach wants the move's number to go */
  direction: 1 | -1;
  amount: number | null;
  rebuild: boolean;
}

/** The focus at work: its move, its cue and the proof steps (§2, §5, §12). */
export interface FocusWire {
  clubName: string;
  moveLabel: string;
  unit: string;
  /** shown units */
  baseline: number;
  target: number;
  spread: number;
  /** the agreed change, in spreads */
  agreed: number;
  startedDay: string;
  /** chosen today: it starts on `startedDay` */
  waiting: boolean;
  /** what set the target: your good balls, or the coach's lesson */
  targetFrom: TargetFrom;
  /** a rebuild, or two spreads or more: it runs as a big change (§4) */
  bigChange: boolean;
  /** the focus's own practice day today */
  day: number;
  cues: CueWire[];
  pick: {
    status: 'running' | 'picked' | 'your-choice';
    /** each pick cue's counted balls, of 12 */
    counted: { cueId: string; balls: number }[];
    chance: number | null;
    decidedOn: string | null;
  };
  /** the cue today's work visits use, and the practice day it was decided */
  workCue: { id: string; text: string; decidedOn: string } | null;
  /** a cue decided today: the work visits use it from tomorrow */
  nextCue: string | null;
  step1: {
    status: 'waiting' | 'running' | 'passed';
    counted: number;
    of: number;
    blocks: {
      cueText: string;
      day: string;
      status: 'passed' | 'failed';
      pastHalfway: number;
      tooFar: boolean;
    }[];
  };
  step2: {
    status: 'waiting' | 'running' | 'passed';
    counted: number;
    of: number;
    /** each block's average, in shown units */
    blocks: { day: string; status: 'passed' | 'failed'; average: number }[];
  };
  step3: {
    status: 'waiting' | 'not-yet' | 'passed';
    /** the last look's chance that half the change is there */
    chance: number | null;
    mornings: number;
    /** mornings in the window */
    window: number;
    /** the focus day of the next weekly look; null once passed */
    nextLook: number | null;
  };
  learning: {
    /** 80% sure you get halfway in this many practice days */
    halfway: [number, number];
    /** share of the gain expected in the next 10 practice days */
    shareNext10: number;
    /** the estimate's change so far, shown units */
    changeSoFar: number;
    /** whether that change is toward the target */
    towardTarget: boolean;
  };
  need: FocusNeed | null;
  /** the last work visit's after-visit tap, waiting for an answer */
  afterVisit: { sessionId: string; cueText: string | null } | null;
}

export interface HubSnapshot {
  connection: string;
  device: DiscoveredDevice | null;
  ballReady: boolean;
  session: Session | null;
  activeClubId: string | null;
  activeIntent: ShotIntent;
  activeCall: ActiveCall;
  showAfter: ShowAfter;
  ball: BallInUse;
  dayEndedAt: number | null;
  clubs: Club[];
  shots: ShotRowDto[];
  wristConnection: string;
  wristDevice: WristDevice | null;
  wristBatteryPercent: number | null;
  wristAlert: string | null;
  wristCandidates: WristDevice[];
  environment: Environment;
  /** null when the hub runs without a wrist sensor */
  wristCalibration: WristCalibrationWire | null;
  /** null until the plan is first worked out */
  trainingDay: TrainingDayWire | null;
  activeVisit: ActiveVisitWire | null;
  wedgeGame: WedgeGameWire | null;
  /** null with no focus open */
  focus: FocusWire | null;
  /** null while a focus is open */
  strokes: StrokesWire | null;
  /** why the last start-a-focus tap was refused; null when it wasn't */
  focusRefused: string | null;
  /** null while the ladder drill is off */
  drill: DrillWire | null;
  /** the wrist sensor holds still at address, armed: the hum's go */
  wristArmed: boolean;
  /** the hub has the three wedges the ladder needs */
  ladderWedges: boolean;
}

/** The wrist calibration as the UI shows it. */
export interface WristCalibrationWire {
  /** when the current strap-on was calibrated; null = not yet */
  calibratedAt: number | null;
  /** the capture on screen, or null when none is open */
  capture: CalibrationProgress | null;
}

export type HubCommand =
  | { cmd: 'startDiscovery' }
  | { cmd: 'connectMini'; ip: string }
  | { cmd: 'disconnectMini' }
  | { cmd: 'startSession'; intent?: ShotIntent; focusClubId?: string }
  | { cmd: 'endSession' }
  | { cmd: 'startVisit'; index: number }
  | { cmd: 'predictExperiment'; prediction: Prediction }
  | { cmd: 'closeExperiment' }
  | { cmd: 'chooseCue'; cueId: string }
  | { cmd: 'writeCue'; text: string }
  | { cmd: 'setCueInHead'; sessionId: string; answer: CueInHead }
  | {
      cmd: 'startFocus';
      clubId: string;
      missId: string;
      move: Move;
      /** the coach's lesson behind it; null takes the good balls' target */
      lesson: LessonWire | null;
      cues: [string, string];
    }
  | { cmd: 'endPracticeDay' }
  | { cmd: 'selectClub'; clubId: string }
  | { cmd: 'setActiveIntent'; intent: ShotIntent }
  | { cmd: 'setActiveCall'; call: ActiveCall }
  | { cmd: 'setWorkVisits'; count: 2 | 3 }
  /** you changed how the sensor goes on: measure the strap-on again */
  | { cmd: 'measureStrapOnAgain' }
  | { cmd: 'setShowAfter'; showAfter: ShowAfter }
  | { cmd: 'setBall'; ball: BallInUse }
  | {
      cmd: 'setShotGuess';
      shotId: string;
      side: GuessSide | null;
      depth: GuessDepth | null;
    }
  | { cmd: 'startWristScan' }
  | { cmd: 'stopWristScan' }
  | { cmd: 'connectWrist'; deviceId: string }
  | { cmd: 'disconnectWrist' }
  | { cmd: 'dismissWristAlert' }
  | { cmd: 'openWristCalibration' }
  | { cmd: 'wristInPosition' }
  | { cmd: 'restartWristCalibration' }
  | { cmd: 'closeWristCalibration' }
  | { cmd: 'startDrill' }
  | { cmd: 'endDrill' }
  | { cmd: 'selectDrillRung'; clubId: string; rung: DrillRung };

export interface SnapshotMessage {
  type: 'snapshot';
  snapshot: HubSnapshot;
}
