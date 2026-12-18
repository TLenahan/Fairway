/**
 * e_engine.ts — re-check of two claims about the EXISTING insights / prescription engine.
 *
 * CLAIM 1  "The engine almost never prescribes. 180 simulated golfers who never improve,
 *           40 sessions of 20 shots each, got one drill prescribed between them."
 * CLAIM 2  "Graduation is close to luck. With realistic day-to-day wobble, evaluateBlock passed
 *           34% of golfers who learned nothing and 58% of those whose spread really fell 30%."
 *
 * CODE UNDER TEST (read-only checkout
 * /Users/tim/Documents/Fairway/.claude/worktrees/fairway-training-design-45c42d, commit fd42de5):
 *   analyzeShots               libs/insights/src/engine.ts:49        history -> report
 *   detectFindings             libs/insights/src/findings.ts:175     (inside analyzeShots)
 *   labelFailureModes          libs/insights/src/findings.ts:104     which miss a ball carries
 *   classifyBiasVariance       libs/insights/src/bias-variance.ts:107 (inside analyzeShots, and direct)
 *   computeReferenceBaseline   libs/insights/src/baselines.ts:107    (inside analyzeShots, and direct)
 *   generateSyntheticShots     libs/insights/src/synthetic.ts:189    the repo's own synthetic golfer
 *   planTrainingBlocks         libs/program/src/session-plan.ts:164  report + history -> blocks, verdicts
 *   prescribe                  libs/program/src/prescribe.ts:99      (inside planTrainingBlocks, and direct)
 *   evaluateBlock              libs/program/src/prescribe.ts:215     (inside planTrainingBlocks, and direct)
 *   deriveTolerance            libs/program/src/library.ts:136       (inside prescribe)
 *   drill library              libs/program/content/drills.json      6 drills, libraryVersion 1
 * The hub's own driver, runProgramLoop (apps/hub/src/program-runner.ts:35), does
 * analyzeShots -> planTrainingBlocks -> persist; `runLoop` below repeats those steps on an
 * in-memory block list. The database and the stored-shot projection (toInsightShots) are not driven.
 *
 * WHAT IT DOES
 *  Claim 1: drives that loop for groups of 180 golfers who never change (ten groups with no real
 *    link between a delivery number and the left-right miss, five smaller groups with one), counts
 *    the drills prescribed, and shows which gate stops the findings.
 *  Claim 2: forces a block onto every golfer, plays the sessions that fill its re-measure window
 *    with either nothing changed or the trained spread cut by 30%, and counts how often
 *    evaluateBlock graduates it.
 *
 * ASSUMPTIONS (all repeated in the output file)
 *  - Every golfer plays right-handed 'stock' shots, 40 sessions of 20 shots, and never changes.
 *  - The loop runs once after every session (the hub runs it at session end and on each
 *    insights request). `now` is one millisecond after the session's last shot.
 *  - To keep the run to about two minutes, a session's engine pass is skipped when the plan is
 *    certain to be empty (no variance driver in any bucket and no active block; see runLoop).
 *    The first VERIFY_GOLFERS_PER_ARM golfers of every arm are also run with a pass at every
 *    session; the run stops with an error if the rule or the resulting blocks ever differ.
 *  - Golfer models: (R) the repo's generator, with the acceptance-spec values and with
 *    mid-handicap spreads; (D) a mid-handicap 7-iron built directly as InsightShot rows, because
 *    the repo's generator cannot express day-to-day wobble or a start line outside the corridor;
 *    (E) the golfer from the earlier run's scripts (scratchpad/branch/null-sim.ts, grad.ts).
 *  - Day-to-day wobble w: each session shifts every cause's mean by Normal(0, w x ball-to-ball
 *    SD), independently per cause; with w > 0 each session's spread is multiplied by
 *    exp(Normal(0, 0.17)), independently per cause. w = 0.6 is the headline; 0.3 and 1.0 are shown.
 *  - Claim 2 forces the block because the engine itself almost never issues one. It goes through
 *    the repo's prescribe(), so the drill and the band are derived exactly as in production.
 *    "Spread fell 30%" = the ball-to-ball SD of the trained cause is x0.7 in the shots after issue.
 *  - Fixed seeds (mulberry32 from synthetic.ts); no clock, no Math.random. Output is reproducible.
 *  - The script throws, and writes nothing, if any of its cross-checks fails: the skip rule, the
 *    gate breakdown against the real prescribe(), the gate correlation against the engine's own
 *    classification, or a direct evaluateBlock verdict against planTrainingBlocks' verdict.
 *
 * BUILD (repo toolchain not used; zod resolves from /Users/tim/Documents/Fairway/node_modules):
 *   W=/Users/tim/Documents/Fairway/.claude/worktrees/fairway-training-design-45c42d
 *   /Users/tim/Documents/Fairway/node_modules/.bin/esbuild e_engine.ts --bundle --platform=node \
 *     --format=cjs --alias:@golf/insights=$W/libs/insights/src/index.ts \
 *     --alias:@golf/program=$W/libs/program/src/index.ts \
 *     --alias:@golf/types=$W/libs/types/src/index.ts --outfile=e_engine.cjs
 * RUN (about two minutes, one core; timings go to stderr):  node e_engine.cjs > e_engine.out
 */
import {
  BucketKey,
  DEFAULT_INSIGHTS_CONFIG,
  FailureMode,
  Finding,
  InsightMetricKey,
  InsightShot,
  InsightsReport,
  ReferenceBaseline,
  SyntheticBucketSpec,
  analyzeShots,
  classifyBiasVariance,
  collectBucket,
  computeReferenceBaseline,
  generateSyntheticShots,
  labelFailureModes,
  median,
  metricSeries,
  metricValue,
  mulberry32,
  pearson,
} from '@golf/insights';
import {
  Drill,
  deriveTolerance,
  drillById,
  drillsForFailureMode,
  evaluateBlock,
  planTrainingBlocks,
  prescribe,
} from '@golf/program';
import { TrainingBlock } from '@golf/types';

const CONFIG = DEFAULT_INSIGHTS_CONFIG;

const SESSIONS = 40;
const SHOTS_PER_SESSION = 20;
const GOLFERS_PER_ARM = 180;
const TS_BASE = 1_750_000_000_000;
const DAY_MS = 86_400_000;
const SHOT_GAP_MS = 45_000;
const LOG_SPREAD_SD = 0.17;
const WOBBLES: readonly number[] = [0, 0.3, 0.6, 1.0];
const HEADLINE_WOBBLE = 0.6;
const TIGHTER = 0.7;
const CLAIM2_GOLFERS = 1000;
const EARLIER_GOLFERS = 1000;
const LINK_GOLFERS = 60;
/** golfers per arm that are also run with an engine pass at every session (see runLoop) */
const VERIFY_GOLFERS_PER_ARM = 5;

type ClubCategory = InsightShot['clubCategory'];
type CategoryMap = ReadonlyMap<string, ClubCategory>;

/* ── output ──────────────────────────────────────────────────────────────── */

const RULE_WIDTH = 112;
const lines: string[] = [];
const out = (line = ''): void => {
  lines.push(line);
};
/** A sentence, word-wrapped at the rule width; every line starts with `indent`. */
function outWrapped(indent: string, text: string): void {
  const width = RULE_WIDTH - indent.length;
  let line = '';
  for (const word of text.split(' ')) {
    if (line.length > 0 && line.length + 1 + word.length > width) {
      out(indent + line);
      line = word;
    } else {
      line = line.length === 0 ? word : `${line} ${word}`;
    }
  }
  if (line.length > 0) out(indent + line);
}
const progress = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

const pct = (part: number, whole: number, digits = 0): string =>
  whole === 0 ? 'n/a' : `${((100 * part) / whole).toFixed(digits)}%`;
const left = (text: string, width: number): string => text.padEnd(width);
const right = (text: string, width: number): string => text.padStart(width);
const meanOf = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
const maxOf = (values: readonly number[]): number =>
  values.reduce((a, b) => (b > a ? b : a), 0);

/* ── random numbers ──────────────────────────────────────────────────────── */

type Uniform = () => number;
type Normal = () => number;

/** Box-Muller, one value per two uniforms: the transform synthetic.ts and the
    earlier run's scripts use, so their streams can be replayed exactly. */
function plainNormal(uniform: Uniform): Normal {
  return () => {
    const u1 = 1 - uniform();
    const u2 = uniform();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

/** Box-Muller keeping both values of each pair (half the work). */
function pairedNormal(uniform: Uniform): Normal {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const radius = Math.sqrt(-2 * Math.log(1 - uniform()));
    const angle = 2 * Math.PI * uniform();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

function seedOf(stream: number, golfer: number, part = 0): number {
  return (stream * 1_000_003 + golfer * 7_919 + part * 104_729) >>> 0;
}

/* ── golfer model R: the repo's own generator ────────────────────────────── */

type RepoClub = Omit<SyntheticBucketSpec, 'seed' | 'sessions' | 'shotsPerSession'>;

/** The iron bucket of libs/insights/src/acceptance.spec.ts (CLEAN_SPEC). */
const REPO_ACCEPTANCE_IRON: RepoClub = {
  clubId: 'i7',
  clubCategory: 'iron',
  intent: 'stock',
  carryMeanM: 150,
  carrySdM: 4.5,
  smashMean: 1.35,
  smashSd: 0.02,
  offlineSdM: 6,
};

const REPO_MID_IRON: RepoClub = {
  clubId: 'i7',
  clubCategory: 'iron',
  intent: 'stock',
  carryMeanM: 135,
  carrySdM: 8,
  smashMean: 1.33,
  smashSd: 0.05,
  offlineSdM: 10,
};

/** Same golfer with the acceptance spec's planted fault: 15% of shots are
    low-smash and carry +1.5 SD of lead-wrist extension on the way down. */
const REPO_MID_IRON_FAULT: RepoClub = {
  ...REPO_MID_IRON,
  planted: {
    failureFraction: 0.15,
    failureMode: 'low-smash',
    affectedMetric: 'wristExtPeakDown',
    shiftSigma: 1.5,
  },
};

const REPO_MID_BAG: readonly RepoClub[] = [
  { clubId: 'dr', clubCategory: 'driver', intent: 'stock', carryMeanM: 200, carrySdM: 15, smashMean: 1.44, smashSd: 0.05, offlineSdM: 20 },
  { clubId: 'h4', clubCategory: 'hybrid', intent: 'stock', carryMeanM: 170, carrySdM: 12, smashMean: 1.39, smashSd: 0.05, offlineSdM: 15 },
  REPO_MID_IRON,
  { clubId: 'pw', clubCategory: 'wedge', intent: 'stock', carryMeanM: 100, carrySdM: 7, smashMean: 1.21, smashSd: 0.05, offlineSdM: 7 },
];

function repoSessions(
  clubs: readonly RepoClub[],
  stream: number,
  golfer: number,
): InsightShot[][] {
  const perClub = SHOTS_PER_SESSION / clubs.length;
  const sessions: InsightShot[][] = Array.from({ length: SESSIONS }, () => []);
  clubs.forEach((club, clubIndex) => {
    const shots = generateSyntheticShots({
      ...club,
      sessions: SESSIONS,
      shotsPerSession: perClub,
      seed: seedOf(stream, golfer, clubIndex),
    });
    shots.forEach((shot, index) => {
      sessions[Math.floor(index / perClub)].push(shot);
    });
  });
  return sessions;
}

/* ── golfer model D: mid-handicap 7-iron built directly ──────────────────── */

interface Cause {
  mean: number;
  /** ball-to-ball SD */
  sd: number;
}

interface GolferModel {
  clubId: string;
  clubCategory: ClubCategory;
  clubSpeed: Cause;
  smash: Cause;
  smashCap: number;
  launch: Cause;
  backspin: Cause;
  dir: Cause;
  curve: Cause;
  wristTop: Cause;
  wristImpact: Cause;
  wristPeakDown: Cause;
  carryMeanM: number;
  carryPerBallSpeed: number;
  carryPerLaunchDeg: number;
  carryResidSdM: number;
  apexPerCarry: number;
  apexSdM: number;
}

/**
 * Independent causes, with carry and offline derived from them:
 *   ball speed = club speed x smash
 *   carry      = 135 + 3.3 x (ball speed - mean) + 0.8 x (launch - mean) + residual   (SD about 8 m)
 *   offline    = carry x sin(start direction) + curve                              (SD about 9 m)
 * Wrist means/SDs, apex and sidespin follow the repo generator's constants.
 */
const MID_7_IRON: GolferModel = {
  clubId: 'i7',
  clubCategory: 'iron',
  clubSpeed: { mean: 36, sd: 1.0 },
  smash: { mean: 1.33, sd: 0.05 },
  smashCap: 1.45,
  launch: { mean: 18, sd: 2 },
  backspin: { mean: 6200, sd: 700 },
  dir: { mean: 0, sd: 3 },
  curve: { mean: 0, sd: 6 },
  wristTop: { mean: 22, sd: 4 },
  wristImpact: { mean: -4, sd: 3 },
  wristPeakDown: { mean: -14, sd: 4 },
  carryMeanM: 135,
  carryPerBallSpeed: 3.3,
  carryPerLaunchDeg: 0.8,
  carryResidSdM: 3,
  apexPerCarry: 0.18,
  apexSdM: 1.5,
};

const CAUSES = [
  'clubSpeed',
  'smash',
  'launch',
  'backspin',
  'dir',
  'curve',
  'wristTop',
  'wristImpact',
  'wristPeakDown',
  'carryResid',
] as const;
type CauseKey = (typeof CAUSES)[number];
type PerCause = Record<CauseKey, number>;

function perCause(value: (cause: CauseKey) => number): PerCause {
  return {
    clubSpeed: value('clubSpeed'),
    smash: value('smash'),
    launch: value('launch'),
    backspin: value('backspin'),
    dir: value('dir'),
    curve: value('curve'),
    wristTop: value('wristTop'),
    wristImpact: value('wristImpact'),
    wristPeakDown: value('wristPeakDown'),
    carryResid: value('carryResid'),
  };
}

const SLOT: PerCause = perCause((cause) => CAUSES.indexOf(cause));
const APEX_SLOT = CAUSES.length;
const SIDESPIN_SLOT = CAUSES.length + 1;
const DRAWS_PER_SHOT = CAUSES.length + 2;

/** One session's raw standard-normal draws, so the same session can be
    rebuilt under different "what if" settings from identical luck. */
interface SessionDraws {
  level: PerCause;
  logSpread: PerCause;
  perShot: Float64Array;
  shots: number;
}

function drawSession(normal: Normal, shots: number): SessionDraws {
  const level = perCause(() => normal());
  const logSpread = perCause(() => normal());
  const perShot = new Float64Array(shots * DRAWS_PER_SHOT);
  for (let k = 0; k < perShot.length; k += 1) perShot[k] = normal();
  return { level, logSpread, perShot, shots };
}

interface Play {
  /** session-mean SD, in units of each cause's ball-to-ball SD */
  wobble: number;
  /** SD of ln(session spread multiplier) */
  logSpreadSd: number;
  /** correlation of lead-wrist extension at impact with start direction and with curve */
  link: number;
  /** multiplier on the ball-to-ball SD of a cause (absent = 1) */
  spreadScale: Partial<PerCause>;
  /** multiplier on the session-mean SD of a cause (absent = 1) */
  wobbleScale: Partial<PerCause>;
}

function steadyPlay(wobble: number, link = 0): Play {
  return {
    wobble,
    logSpreadSd: wobble === 0 ? 0 : LOG_SPREAD_SD,
    link,
    spreadScale: {},
    wobbleScale: {},
  };
}

function buildSession(
  model: GolferModel,
  draws: SessionDraws,
  play: Play,
  sessionIndex: number,
  idPrefix: string,
  slotOffset = 0,
): InsightShot[] {
  const level = perCause(
    (cause) => play.wobble * (play.wobbleScale[cause] ?? 1) * draws.level[cause],
  );
  const spread = perCause(
    (cause) =>
      (play.spreadScale[cause] ?? 1) *
      Math.exp(play.logSpreadSd * draws.logSpread[cause]),
  );
  const unlinked = Math.sqrt(1 - play.link ** 2);
  const ballSpeedMean = model.clubSpeed.mean * model.smash.mean;

  const shots: InsightShot[] = [];
  for (let i = 0; i < draws.shots; i += 1) {
    const at = i * DRAWS_PER_SHOT;
    /** deviation of one cause on this ball, in units of its ball-to-ball SD */
    const x = (cause: CauseKey): number =>
      level[cause] + spread[cause] * draws.perShot[at + SLOT[cause]];

    const clubSpeedMs = model.clubSpeed.mean + model.clubSpeed.sd * x('clubSpeed');
    const smash = Math.min(model.smashCap, model.smash.mean + model.smash.sd * x('smash'));
    const ballSpeedMs = clubSpeedMs * smash;
    const launchDeg = model.launch.mean + model.launch.sd * x('launch');
    const wrist = x('wristImpact');
    const launchDirDeg =
      model.dir.mean + model.dir.sd * (play.link * wrist + unlinked * x('dir'));
    const curveM =
      model.curve.mean + model.curve.sd * (play.link * wrist + unlinked * x('curve'));
    const carryM =
      model.carryMeanM +
      model.carryPerBallSpeed * (ballSpeedMs - ballSpeedMean) +
      model.carryPerLaunchDeg * (launchDeg - model.launch.mean) +
      model.carryResidSdM * x('carryResid');

    shots.push({
      id: `${idPrefix}-${sessionIndex}-${i}`,
      sessionId: `s${sessionIndex}`,
      clubId: model.clubId,
      clubCategory: model.clubCategory,
      intent: 'stock',
      warmup: false,
      discarded: false,
      ts: TS_BASE + sessionIndex * DAY_MS + (slotOffset + i) * SHOT_GAP_MS,
      handedness: 'right',
      smash,
      ballSpeedMs,
      clubSpeedMs,
      launchDeg,
      launchDirDeg,
      backspinRpm: model.backspin.mean + model.backspin.sd * x('backspin'),
      sidespinRpm: 45 * curveM + 30 * draws.perShot[at + SIDESPIN_SLOT],
      carryM,
      totalM: carryM + 4,
      apexM: model.apexPerCarry * carryM + model.apexSdM * draws.perShot[at + APEX_SLOT],
      offlineM: carryM * Math.sin((launchDirDeg * Math.PI) / 180) + curveM,
      curveM,
      strikeHMm: null,
      strikeVMm: null,
      flipFlag: null,
      wristExtTop: model.wristTop.mean + model.wristTop.sd * x('wristTop'),
      wristExtImpact: model.wristImpact.mean + model.wristImpact.sd * wrist,
      wristExtPeakDown: model.wristPeakDown.mean + model.wristPeakDown.sd * x('wristPeakDown'),
    });
  }
  return shots;
}

function directClubIds(model: GolferModel, clubs: number): string[] {
  return Array.from({ length: clubs }, (_, club) =>
    clubs === 1 ? model.clubId : `${model.clubId}-${club + 1}`,
  );
}

/** 40 sessions; the 20 shots of a session are split evenly over `clubs`
    statistically identical irons, each its own (club, intent) bucket. */
function directSessions(
  model: GolferModel,
  clubs: number,
  stream: number,
  golfer: number,
  play: Play,
): InsightShot[][] {
  const perClub = SHOTS_PER_SESSION / clubs;
  const ids = directClubIds(model, clubs);
  const sessions: InsightShot[][] = Array.from({ length: SESSIONS }, () => []);
  ids.forEach((clubId, club) => {
    const normal = pairedNormal(mulberry32(seedOf(stream, golfer, club)));
    const clubModel: GolferModel = { ...model, clubId };
    for (let s = 0; s < SESSIONS; s += 1) {
      const draws = drawSession(normal, perClub);
      const built = buildSession(clubModel, draws, play, s, `g${golfer}c${club}`, club * perClub);
      for (const shot of built) sessions[s].push(shot);
    }
  });
  return sessions;
}

/* ── golfer model E: the earlier run's golfer (scratchpad/branch/null-sim.ts) ── */

/**
 * Same seeds, same draw order and same formulas as the earlier script, so the
 * shots are identical to the ones it produced. That script ran against a
 * newer copy of the code whose InsightShot has six extra club-delivery fields
 * (clubPathDeg, attackAngleDeg, ...); this checkout has no such fields, so
 * path and attack angle are still drawn (to keep the stream aligned) but only
 * reach the shot through start direction, sidespin, curve and offline.
 */
function earlierRunSessions(
  seed0: number,
  golfer: number,
  dayScale: number,
  sessions: number,
  perSession: number,
): InsightShot[][] {
  const g = plainNormal(mulberry32((seed0 * 100003 + golfer * 7919) >>> 0));
  const basePath = 4 + 2 * g();
  const baseFace = 2 + 1.5 * g();
  const baseSpeed = 41.5 + 1 * g();
  const baseSmash = 1.38 + 0.02 * g();
  g(); // the golfer's attack angle: drawn, no field for it in this checkout

  const result: InsightShot[][] = [];
  let t = 1.75e12;
  let id = 0;
  for (let s = 0; s < sessions; s += 1) {
    t += 86_400_000;
    const dayPath = dayScale * 1.5 * g();
    const dayFace = dayScale * 2.2 * g();
    const daySpeed = dayScale * 1.4 * g();
    const daySmash = dayScale * 0.06 * g();
    g(); // the day's attack-angle shift: drawn, unused here
    const dayTop = dayScale * 5 * g();

    const session: InsightShot[] = [];
    for (let i = 0; i < perSession; i += 1) {
      t += 40_000;
      const path = basePath + dayPath + 1.5 * g();
      const face = baseFace + dayFace + 2.2 * g();
      const speed = baseSpeed + daySpeed + 1.4 * g();
      const smash = Math.min(1.5, baseSmash + daySmash + 0.06 * g());
      g(); // this ball's attack angle: drawn, unused here
      const dir = 0.75 * face + 0.25 * path;
      const ballSpeed = speed * smash;
      const side = 160 * (face - path) + 350 * g();
      const back = 4000 + 600 * g();
      const carry = 2.9 * ballSpeed + 6 * g();
      const curve = 0.012 * side * (carry / 175) + 1.5 * g();
      const offline = carry * Math.sin((dir * Math.PI) / 180) + curve;
      const launchDeg = 15 + 2.5 * g();
      const apexM = 27 + 3 * g();
      const wristExtTop = 20 + dayTop + 5 * g();
      const wristExtImpact = -4 + 3 * g();
      const wristExtPeakDown = -14 + 4 * g();
      session.push({
        id: `${golfer}-${id}`,
        sessionId: `s${s}`,
        clubId: 'c7',
        clubCategory: 'iron',
        intent: 'stock',
        warmup: false,
        discarded: false,
        ts: t,
        handedness: 'right',
        smash,
        ballSpeedMs: ballSpeed,
        clubSpeedMs: speed,
        launchDeg,
        launchDirDeg: dir,
        backspinRpm: back,
        sidespinRpm: side,
        carryM: carry,
        totalM: carry + 5,
        apexM,
        offlineM: offline,
        curveM: curve,
        strikeHMm: null,
        strikeVMm: null,
        flipFlag: null,
        wristExtTop,
        wristExtImpact,
        wristExtPeakDown,
      });
      id += 1;
    }
    result.push(session);
  }
  return result;
}

/* ── the loop (what apps/hub/src/program-runner.ts does, minus the database) ── */

type LoopMode = 'every-session' | 'skip-when-provably-empty';

interface IssuedBlock {
  session: number;
  /** shots of that club on file when the block was issued */
  clubShots: number;
  drillId: string;
  findingKey: string;
}

interface LoopOutcome {
  blocks: TrainingBlock[];
  issued: IssuedBlock[];
  finalReport: InsightsReport;
  enginePasses: number;
  /** sessions at which any delivery metric cleared the variance-driver bar */
  driverSessions: number;
  /** most shots a club had on file at such a session */
  largestBucketWithDriver: number;
}

function bucketKeysOf(shots: readonly InsightShot[]): BucketKey[] {
  const keys = new Map<string, BucketKey>();
  for (const shot of shots) {
    if (shot.intent === 'untagged') continue;
    keys.set(`${shot.clubId} ${shot.intent}`, { clubId: shot.clubId, intent: shot.intent });
  }
  return [...keys.values()];
}

/** Size of the largest bucket that holds a 'variance-driver' metric, 0 when
    no bucket does — computed with the repo's own classifyBiasVariance on the
    repo's own bucket, exactly what analyzeShots puts in the report. */
function largestDriverBucket(shots: readonly InsightShot[]): number {
  let largest = 0;
  for (const key of bucketKeysOf(shots)) {
    const bucket = collectBucket(shots, key);
    const entries = classifyBiasVariance(bucket, CONFIG);
    const hasDriver = entries.some((entry) => entry.classification === 'variance-driver');
    if (hasDriver && bucket.shots.length > largest) largest = bucket.shots.length;
  }
  return largest;
}

/**
 * Runs the engine and the planner after every session and keeps the blocks.
 *
 * 'skip-when-provably-empty' skips a session's engine pass only when the plan
 * is certain to be empty: prescribe() drops every finding whose metric is not
 * a variance driver of its bucket (prescribe.ts:114-116) and verdicts exist
 * only for active blocks (session-plan.ts:190-191). So with no variance
 * driver in any bucket and no active block there is nothing to prescribe and
 * nothing to judge. In 'every-session' mode that rule is asserted against the
 * real plan at every pass; runArm compares the two modes block for block.
 */
function runLoop(
  sessions: readonly (readonly InsightShot[])[],
  clubCategories: CategoryMap,
  mode: LoopMode,
): LoopOutcome {
  const shots: InsightShot[] = [];
  let blocks: TrainingBlock[] = [];
  const issued: IssuedBlock[] = [];
  let finalReport: InsightsReport | null = null;
  let enginePasses = 0;
  let driverSessions = 0;
  let largestBucketWithDriver = 0;

  for (let s = 0; s < sessions.length; s += 1) {
    let lastTs = 0;
    for (const shot of sessions[s]) {
      shots.push(shot);
      if (shot.ts > lastTs) lastTs = shot.ts;
    }
    const now = lastTs + 1;

    const driverBucket = largestDriverBucket(shots);
    if (driverBucket > 0) {
      driverSessions += 1;
      if (driverBucket > largestBucketWithDriver) largestBucketWithDriver = driverBucket;
    }
    const canAct = driverBucket > 0 || blocks.some((block) => block.status === 'active');
    const isLast = s === sessions.length - 1;
    if (mode === 'skip-when-provably-empty' && !canAct && !isLast) continue;

    const report = analyzeShots(shots);
    enginePasses += 1;
    const plan = planTrainingBlocks({ report, shots, clubCategories, existing: blocks, now });
    if (!canAct && (plan.prescribe.length > 0 || plan.verdicts.length > 0)) {
      throw new Error('skip rule violated: the plan was not empty');
    }

    // As program-runner.ts:62-85: new blocks are stored, and a verdict is
    // stored only once it is no longer 'active'.
    for (const { block, verdict } of plan.verdicts) {
      if (verdict.status === 'active') continue;
      blocks = blocks.map((existing) =>
        existing.id === block.id
          ? { ...existing, status: verdict.status, resolvedAt: now, resolutionNote: verdict.note }
          : existing,
      );
    }
    for (const prescribed of plan.prescribe) {
      blocks.push({ ...prescribed, id: `block-${blocks.length}`, createdAt: now });
      issued.push({
        session: s + 1,
        clubShots: shots.filter(
          (shot) => shot.clubId === prescribed.clubId && shot.intent === prescribed.intent,
        ).length,
        drillId: prescribed.drillId,
        findingKey: prescribed.findingKey ?? '',
      });
    }
    if (isLast) finalReport = report;
  }

  if (finalReport === null) throw new Error('a golfer needs at least one session');
  return { blocks, issued, finalReport, enginePasses, driverSessions, largestBucketWithDriver };
}

function sameBlocks(a: readonly TrainingBlock[], b: readonly TrainingBlock[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((block, index) => {
    const other = b[index];
    return (
      block.findingKey === other.findingKey &&
      block.drillId === other.drillId &&
      block.startedAt === other.startedAt &&
      block.status === other.status &&
      block.resolvedAt === other.resolvedAt
    );
  });
}

/* ── why a finding does or does not become a drill ───────────────────────── */

/** bias-variance.ts:29-43. Only DELIVERY metrics can ever be variance drivers. */
const OUTCOME_METRICS: readonly InsightMetricKey[] = ['launchDirDeg', 'offlineM', 'curveM'];
const DELIVERY_METRICS: readonly InsightMetricKey[] = [
  'smash',
  'clubSpeedMs',
  'launchDeg',
  'backspinRpm',
  'wristExtTop',
  'wristExtImpact',
  'wristExtPeakDown',
];

function assertMetricLists(report: InsightsReport): void {
  const expected = [...OUTCOME_METRICS, ...DELIVERY_METRICS].join(',');
  for (const bucket of report.buckets) {
    const actual = bucket.biasVariance.map((entry) => entry.metric).join(',');
    if (actual !== expected) {
      throw new Error(`bias-variance metric list is not the one this script assumes: ${actual}`);
    }
  }
}

/** The number the variance-driver gate compares with 0.4: |correlation|
    between how far a ball's metric is from its median and how far the same
    ball's offline is from its median (bias-variance.ts:73-105). */
function gateCorrelation(
  shots: readonly InsightShot[],
  metric: InsightMetricKey,
): number | null {
  const metricValues: number[] = [];
  const offlineValues: number[] = [];
  for (const shot of shots) {
    const value = metricValue(shot, metric);
    if (value !== null && shot.offlineM !== null) {
      metricValues.push(value);
      offlineValues.push(shot.offlineM);
    }
  }
  if (metricValues.length < CONFIG.biasVariance.minShots) return null;
  const metricMedian = median(metricValues);
  const offlineMedian = median(offlineValues);
  return Math.abs(
    pearson(
      metricValues.map((value) => Math.abs(value - metricMedian)),
      offlineValues.map((value) => Math.abs(value - offlineMedian)),
    ),
  );
}

type StopReason =
  | 'not a delivery metric (can never be a variance driver)'
  | 'delivery metric below the 0.4 link-to-offline bar'
  | 'no drill for that miss and club'
  | 'no band from the golfer\'s own great shots'
  | 'passes every gate (would be prescribed)';

const STOP_REASONS: readonly StopReason[] = [
  'not a delivery metric (can never be a variance driver)',
  'delivery metric below the 0.4 link-to-offline bar',
  'no drill for that miss and club',
  'no band from the golfer\'s own great shots',
  'passes every gate (would be prescribed)',
];

/** prescribe.ts:158-169 — targets-match first, then id. */
function chooseDrillAsPrescribeDoes(
  candidates: readonly Drill[],
  metric: InsightMetricKey,
): Drill {
  return [...candidates].sort((a, b) => {
    const aTargets = a.targets.includes(metric) ? 0 : 1;
    const bTargets = b.targets.includes(metric) ? 0 : 1;
    if (aTargets !== bTargets) return aTargets - bTargets;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

function stopReason(
  finding: Finding,
  report: InsightsReport,
  clubCategories: CategoryMap,
): StopReason {
  if (!DELIVERY_METRICS.includes(finding.metric)) {
    return 'not a delivery metric (can never be a variance driver)';
  }
  const bucket = report.buckets.find(
    (candidate) =>
      candidate.key.clubId === finding.key.clubId &&
      candidate.key.intent === finding.key.intent,
  );
  const entry = bucket?.biasVariance.find((candidate) => candidate.metric === finding.metric);
  if (bucket === undefined || entry === undefined || entry.classification !== 'variance-driver') {
    return 'delivery metric below the 0.4 link-to-offline bar';
  }
  const candidates = drillsForFailureMode(
    finding.failureMode,
    clubCategories.get(finding.key.clubId),
  );
  if (candidates.length === 0) return 'no drill for that miss and club';
  const drill = chooseDrillAsPrescribeDoes(candidates, finding.metric);
  if (bucket.reference === null || deriveTolerance(drill, bucket.reference) === null) {
    return 'no band from the golfer\'s own great shots';
  }
  return 'passes every gate (would be prescribed)';
}

/* ── claim 1: arms ───────────────────────────────────────────────────────── */

interface ArmSpec {
  label: string;
  golfers: number;
  clubCategories: CategoryMap;
  sessionsFor: (golfer: number) => InsightShot[][];
  /** how many times a session the loop runs: 1 = at session end only */
  looksPerSession: number;
}

/** Cuts every session into `looks` equal runs of shots, so the loop can be
    run part-way through a session as well as at its end. */
function splitIntoLooks(
  sessions: readonly (readonly InsightShot[])[],
  looks: number,
): InsightShot[][] {
  const pieces: InsightShot[][] = [];
  for (const session of sessions) {
    const size = session.length / looks;
    for (let look = 0; look < looks; look += 1) {
      pieces.push(session.slice(look * size, (look + 1) * size));
    }
  }
  return pieces;
}

interface ArmResult {
  label: string;
  golfers: number;
  /** golfers with at least one finding on file after session 40 */
  golfersWithFinding: number;
  findings: number;
  golfersPrescribed: number;
  blocks: number;
  byDrill: Map<string, number>;
  graduated: number;
  escalated: number;
  stillActive: number;
  issued: IssuedBlock[];
  stop: Map<StopReason, number>;
  findingTally: Map<string, number>;
  /** per golfer, at session 40: the highest gate correlation of any delivery metric */
  bestGate: number[];
  /** per golfer, at session 40: plain r squared of lead-wrist extension at impact vs offline */
  wristShare: number[];
  driverSessions: number;
  largestBucketWithDriver: number;
}

const emptyArm = (label: string): ArmResult => ({
  label,
  golfers: 0,
  golfersWithFinding: 0,
  findings: 0,
  golfersPrescribed: 0,
  blocks: 0,
  byDrill: new Map(),
  graduated: 0,
  escalated: 0,
  stillActive: 0,
  issued: [],
  stop: new Map(),
  findingTally: new Map(),
  bestGate: [],
  wristShare: [],
  driverSessions: 0,
  largestBucketWithDriver: 0,
});

/** How many golfers (and engine passes) were run in 'every-session' mode as
    well, to check the skip rule and the two modes against each other. */
const verification = { golfers: 0, passes: 0 };

function bump<K>(map: Map<K, number>, key: K, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

function runArm(spec: ArmSpec): ArmResult {
  const started = Date.now();
  const result = emptyArm(spec.label);
  result.golfers = spec.golfers;

  for (let golfer = 0; golfer < spec.golfers; golfer += 1) {
    const sessions = spec.sessionsFor(golfer);
    const looks =
      spec.looksPerSession === 1 ? sessions : splitIntoLooks(sessions, spec.looksPerSession);
    const outcome = runLoop(looks, spec.clubCategories, 'skip-when-provably-empty');
    if (golfer < VERIFY_GOLFERS_PER_ARM) {
      const full = runLoop(looks, spec.clubCategories, 'every-session');
      if (!sameBlocks(full.blocks, outcome.blocks)) {
        throw new Error(`${spec.label}: the two loop modes disagree for golfer ${golfer}`);
      }
      verification.golfers += 1;
      verification.passes += full.enginePasses;
    }

    const report = outcome.finalReport;
    assertMetricLists(report);
    const allShots = sessions.flat();

    if (report.findings.length > 0) result.golfersWithFinding += 1;
    result.findings += report.findings.length;

    let wouldPrescribe = 0;
    for (const finding of report.findings) {
      const reason = stopReason(finding, report, spec.clubCategories);
      bump(result.stop, reason);
      bump(result.findingTally, `${finding.failureMode} / ${finding.metric}`);
      if (reason === 'passes every gate (would be prescribed)') wouldPrescribe += 1;
    }
    // The gate breakdown re-derives prescribe()'s decisions; check it against
    // the real prescribe() on the same report with no blocks on file.
    const fresh = planTrainingBlocks({
      report,
      shots: allShots,
      clubCategories: spec.clubCategories,
      existing: [],
      now: 0,
    });
    if (fresh.prescribe.length !== wouldPrescribe) {
      throw new Error(`${spec.label}: gate breakdown disagrees with prescribe()`);
    }

    let best = 0;
    for (const bucket of report.buckets) {
      const bucketShots = collectBucket(allShots, bucket.key).shots;
      for (const metric of DELIVERY_METRICS) {
        const r = gateCorrelation(bucketShots, metric);
        if (r === null) continue;
        if (r > best) best = r;
        const entry = bucket.biasVariance.find((candidate) => candidate.metric === metric);
        const isDriver = entry !== undefined && entry.classification === 'variance-driver';
        const clearsBar = r >= CONFIG.biasVariance.minOutcomeCorrelation;
        if (isDriver !== clearsBar) {
          throw new Error(`${spec.label}: gate correlation disagrees with the engine`);
        }
      }
    }
    result.bestGate.push(best);
    const plain = pearson(
      metricSeries(allShots, 'wristExtImpact'),
      metricSeries(allShots, 'offlineM'),
    );
    result.wristShare.push(plain * plain);

    if (outcome.blocks.length > 0) result.golfersPrescribed += 1;
    result.blocks += outcome.blocks.length;
    for (const block of outcome.blocks) {
      bump(result.byDrill, block.drillId);
      if (block.status === 'graduated') result.graduated += 1;
      else if (block.status === 'escalated') result.escalated += 1;
      else if (block.status === 'active') result.stillActive += 1;
    }
    for (const entry of outcome.issued) {
      result.issued.push({ ...entry, session: Math.ceil(entry.session / spec.looksPerSession) });
    }
    result.driverSessions += outcome.driverSessions;
    if (outcome.largestBucketWithDriver > result.largestBucketWithDriver) {
      result.largestBucketWithDriver = outcome.largestBucketWithDriver;
    }
  }

  progress(`claim 1  ${spec.label}: ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return result;
}

function mergeArms(label: string, parts: readonly ArmResult[]): ArmResult {
  const merged = emptyArm(label);
  for (const part of parts) {
    merged.golfers += part.golfers;
    merged.golfersWithFinding += part.golfersWithFinding;
    merged.findings += part.findings;
    merged.golfersPrescribed += part.golfersPrescribed;
    merged.blocks += part.blocks;
    merged.graduated += part.graduated;
    merged.escalated += part.escalated;
    merged.stillActive += part.stillActive;
    merged.driverSessions += part.driverSessions;
    if (part.largestBucketWithDriver > merged.largestBucketWithDriver) {
      merged.largestBucketWithDriver = part.largestBucketWithDriver;
    }
    for (const [key, count] of part.byDrill) bump(merged.byDrill, key, count);
    for (const [key, count] of part.stop) bump(merged.stop, key, count);
    for (const [key, count] of part.findingTally) bump(merged.findingTally, key, count);
    for (const entry of part.issued) merged.issued.push(entry);
    for (const value of part.bestGate) merged.bestGate.push(value);
    for (const value of part.wristShare) merged.wristShare.push(value);
  }
  return merged;
}

const describeDrills = (byDrill: ReadonlyMap<string, number>): string =>
  byDrill.size === 0
    ? 'none'
    : [...byDrill.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([id, count]) => `${id} x${count}`)
        .join(', ');

function printArmHeader(): void {
  out(
    [
      left('arm', 4),
      left('golfers who never change (40 sessions x 20 shots)', 57),
      right('n', 5),
      right('withF', 6),
      right('F/glf', 6),
      right('gotRx', 6),
      right('drills', 7),
      right('gate', 6),
      right('gateMx', 7),
    ].join(' '),
  );
}

function printArmRow(code: string, arm: ArmResult): void {
  out(
    [
      left(code, 4),
      left(arm.label, 57),
      right(String(arm.golfers), 5),
      right(String(arm.golfersWithFinding), 6),
      right((arm.findings / arm.golfers).toFixed(1), 6),
      right(String(arm.golfersPrescribed), 6),
      right(String(arm.blocks), 7),
      right(meanOf(arm.bestGate).toFixed(2), 6),
      right(maxOf(arm.bestGate).toFixed(2), 7),
    ].join(' '),
  );
}

function printIssued(code: string, arm: ArmResult): void {
  const shown = arm.issued.slice(0, 6);
  for (const entry of shown) {
    out(
      `  ${left(code, 4)} session ${right(String(entry.session), 2)}, ` +
        `${right(String(entry.clubShots), 3)} shots of that club on file: ` +
        `${entry.drillId} for ${entry.findingKey}`,
    );
  }
  if (arm.issued.length > shown.length) {
    out(`  ${left(code, 4)} ... and ${arm.issued.length - shown.length} more`);
  }
}

function printStops(code: string, arm: ArmResult): void {
  out(`  ${code}  ${arm.label}: ${arm.findings} findings on file after session 40`);
  for (const reason of STOP_REASONS) {
    const count = arm.stop.get(reason) ?? 0;
    out(`        ${right(String(count), 6)}  ${right(pct(count, arm.findings), 4)}  ${reason}`);
  }
  const top = [...arm.findingTally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  outWrapped(
    '        ',
    `most common (miss / metric, count): ${
      top.length === 0 ? 'none' : top.map(([key, count]) => `${key} ${count}`).join('; ')
    }`,
  );
}

/* ── claim 2: forced blocks, judged by the real evaluateBlock ────────────── */

const EMPTY_REPORT: InsightsReport = { buckets: [], findings: [] };

interface Scenario {
  key: string;
  label: string;
  drillId: string;
  failureMode: FailureMode;
  /** the metric named in the forced finding key (not read by evaluateBlock) */
  findingMetric: InsightMetricKey;
  /** causes whose ball-to-ball SD is x0.7 after issue in the "tighter" cases */
  tightened: readonly CauseKey[];
  /** true when the tightened spread is the spread of the number the miss is defined on */
  direct: boolean;
}

const SCENARIOS: readonly Scenario[] = [
  {
    key: 'A',
    label: 'start-line gate, miss = push; start-direction spread -30%',
    drillId: 'start-line-gate',
    failureMode: 'push',
    findingMetric: 'wristExtImpact',
    tightened: ['dir'],
    direct: true,
  },
  {
    key: 'B',
    label: 'curve control, miss = over-curve; curve spread -30%',
    drillId: 'curve-control',
    failureMode: 'over-curve',
    findingMetric: 'wristExtImpact',
    tightened: ['curve'],
    direct: true,
  },
  {
    key: 'C',
    label: 'speed ladder, miss = short; ONLY club-speed spread -30% (carry spread then about -8%)',
    drillId: 'tempo-ladder',
    failureMode: 'short',
    findingMetric: 'clubSpeedMs',
    tightened: ['clubSpeed'],
    direct: false,
  },
  {
    key: 'D',
    label: 'speed ladder, miss = short; every cause of carry -30% (carry spread -30%)',
    drillId: 'tempo-ladder',
    failureMode: 'short',
    findingMetric: 'clubSpeedMs',
    tightened: ['clubSpeed', 'smash', 'launch', 'carryResid'],
    direct: true,
  },
];

type CaseKey = 'same' | 'tighter, day wobble unchanged' | 'tighter, day wobble shrinks too';
const CASES: readonly CaseKey[] = [
  'same',
  'tighter, day wobble unchanged',
  'tighter, day wobble shrinks too',
];

type ReadKey =
  | '20/session, end of 2nd session'
  | '20/session, the ball the window fills'
  | '10/session, end of 3rd session';
const READS: readonly ReadKey[] = [
  '20/session, end of 2nd session',
  '20/session, the ball the window fills',
  '10/session, end of 3rd session',
];

interface Layout {
  shotsPerSession: number;
  baselineSessions: number;
  evalSessions: number;
  reads: readonly { key: ReadKey; atFill: boolean }[];
  stream: number;
}

const LAYOUT_20: Layout = {
  shotsPerSession: 20,
  baselineSessions: 10,
  evalSessions: 2,
  reads: [
    { key: '20/session, end of 2nd session', atFill: false },
    { key: '20/session, the ball the window fills', atFill: true },
  ],
  stream: 500,
};

const LAYOUT_10: Layout = {
  shotsPerSession: 10,
  baselineSessions: 20,
  evalSessions: 3,
  reads: [{ key: '10/session, end of 3rd session', atFill: false }],
  stream: 600,
};

interface Tally {
  golfers: number;
  graduated: number;
  metricClauseFailed: number;
  beforeRate: number;
  afterRate: number;
}

const newTally = (): Tally => ({
  golfers: 0,
  graduated: 0,
  metricClauseFailed: 0,
  beforeRate: 0,
  afterRate: 0,
});

interface Judgment {
  graduated: boolean;
  metricClauseFailed: boolean;
  before: number;
  after: number;
}

/**
 * Judges one forced block two ways and requires them to agree:
 *  1. planTrainingBlocks, the repo's own composition (the report is not read
 *     on the judging half, so an empty one is passed);
 *  2. evaluateBlock called directly, with the before/after miss rates derived
 *     the way session-plan.ts:203-241 derives them.
 */
function judge(
  block: TrainingBlock,
  drill: Drill,
  key: BucketKey,
  failureMode: FailureMode,
  shots: readonly InsightShot[],
  clubCategories: CategoryMap,
): Judgment {
  const plan = planTrainingBlocks({
    report: EMPTY_REPORT,
    shots,
    clubCategories,
    existing: [block],
    now: block.startedAt,
  });
  if (plan.verdicts.length !== 1) throw new Error('expected exactly one verdict');
  const composed = plan.verdicts[0].verdict;

  const bucket = collectBucket(shots, key);
  const carries = metricSeries(bucket.shots, 'carryM');
  const carryMedian = carries.length >= 5 ? median(carries) : null;
  const before: InsightShot[] = [];
  const since: InsightShot[] = [];
  for (const shot of bucket.shots) {
    if (shot.ts > block.startedAt) since.push(shot);
    else before.push(shot);
  }
  const rate = (window: readonly InsightShot[]): number => {
    if (window.length === 0) return 0;
    let hits = 0;
    for (const shot of window) {
      if (labelFailureModes(shot, carryMedian, CONFIG).includes(failureMode)) hits += 1;
    }
    return hits / window.length;
  };
  const beforeRate = rate(before);
  const afterRate = rate(since);
  const direct = evaluateBlock({
    block,
    shotsSince: since,
    failureModeRateBefore: beforeRate,
    failureModeRateAfter: afterRate,
    drill,
  });
  if (direct.status !== composed.status || direct.note !== composed.note) {
    throw new Error('evaluateBlock called directly disagrees with planTrainingBlocks');
  }
  if (direct.status !== 'graduated' && direct.status !== 'escalated') {
    throw new Error(`expected a closed verdict, got ${direct.status}: ${direct.note}`);
  }
  return {
    graduated: direct.status === 'graduated',
    metricClauseFailed: direct.note.includes('metric did not move'),
    before: beforeRate,
    after: afterRate,
  };
}

/** Issues the block through the repo's prescribe(), with the finding and the
    variance-driver gate supplied by hand (the engine itself would not have).
    Null when the golfer's great shots give no band for the drill's metric. */
function forceBlock(
  reference: ReferenceBaseline,
  category: ClubCategory,
  scenario: Scenario,
  firstTs: number,
  now: number,
): TrainingBlock | null {
  const key = reference.key;
  const bucketId = `${key.clubId}|${key.intent}`;
  const forced: Finding = {
    key,
    failureMode: scenario.failureMode,
    metric: scenario.findingMetric,
    effectSize: 1,
    direction: 'higher',
    pApprox: 0.01,
    sessionsSeen: 2,
    counts: { bad: 8, great: 8, badBeyondGreatRange: 8 },
    firstSeenTs: firstTs,
    lastSeenTs: now - 1,
  };
  const prescribed = prescribe({
    findings: [forced],
    references: new Map([[bucketId, reference]]),
    varianceDrivers: new Map([[bucketId, [scenario.findingMetric]]]),
    clubCategories: new Map([[key.clubId, category]]),
    existing: [],
    now,
  });
  if (prescribed.length !== 1) return null;
  if (prescribed[0].drillId !== scenario.drillId) {
    throw new Error(`prescribe() chose ${prescribed[0].drillId}, expected ${scenario.drillId}`);
  }
  return { ...prescribed[0], id: 'forced-block', createdAt: now };
}

function scales(causes: readonly CauseKey[], factor: number): Partial<PerCause> {
  const result: Partial<PerCause> = {};
  for (const cause of causes) result[cause] = factor;
  return result;
}

const tallyKey = (scenario: string, wobble: number, caseKey: CaseKey, read: ReadKey): string =>
  `${scenario}|${wobble}|${caseKey}|${read}`;

function requireDrill(id: string): Drill {
  const drill = drillById(id);
  if (drill === null) throw new Error(`drill ${id} is not in the library`);
  return drill;
}

interface Claim2Options {
  model: GolferModel;
  layout: Layout;
  wobble: number;
  golfers: number;
  scenarios: readonly Scenario[];
  /** when set, only golfers whose history holds at least this many of the
      block's miss, spread over at least two sessions, are counted */
  minBaselineMisses: number | null;
}

/** Adds every verdict to `tallies`. Returns how many golfer-blocks had no
    band (too few great shots on file) and were therefore left out. */
function runClaim2(options: Claim2Options, tallies: Map<string, Tally>): number {
  const { model, layout, wobble } = options;
  const key: BucketKey = { clubId: model.clubId, intent: 'stock' };
  const clubCategories: CategoryMap = new Map([[model.clubId, model.clubCategory]]);
  const base = steadyPlay(wobble);
  let noBand = 0;

  for (let golfer = 0; golfer < options.golfers; golfer += 1) {
    const normal = pairedNormal(
      mulberry32(seedOf(layout.stream + Math.round(wobble * 10), golfer)),
    );
    const baseline: InsightShot[] = [];
    for (let s = 0; s < layout.baselineSessions; s += 1) {
      const draws = drawSession(normal, layout.shotsPerSession);
      for (const shot of buildSession(model, draws, base, s, 'b')) baseline.push(shot);
    }
    const evalDraws: SessionDraws[] = [];
    for (let e = 0; e < layout.evalSessions; e += 1) {
      evalDraws.push(drawSession(normal, layout.shotsPerSession));
    }
    const buildEval = (play: Play): InsightShot[] =>
      evalDraws.flatMap((draws, e) =>
        buildSession(model, draws, play, layout.baselineSessions + e, 'e'),
      );
    const now = baseline[baseline.length - 1].ts + 1;
    const evalSame = buildEval(base);
    const reference = computeReferenceBaseline(collectBucket(baseline, key), CONFIG);
    const baselineCarryMedian = median(metricSeries(baseline, 'carryM'));

    for (const scenario of options.scenarios) {
      if (options.minBaselineMisses !== null) {
        const missSessions = new Set<string>();
        let misses = 0;
        for (const shot of baseline) {
          if (labelFailureModes(shot, baselineCarryMedian, CONFIG).includes(scenario.failureMode)) {
            misses += 1;
            missSessions.add(shot.sessionId);
          }
        }
        if (misses < options.minBaselineMisses || missSessions.size < 2) continue;
      }

      const block =
        reference === null
          ? null
          : forceBlock(reference, model.clubCategory, scenario, baseline[0].ts, now);
      if (block === null) {
        noBand += 1;
        continue;
      }
      const drill = requireDrill(scenario.drillId);
      const tighter = scales(scenario.tightened, TIGHTER);
      const evalTighter = buildEval({ ...base, spreadScale: tighter });
      const evalTighterBoth =
        wobble === 0
          ? evalTighter
          : buildEval({ ...base, spreadScale: tighter, wobbleScale: tighter });
      const byCase: readonly [CaseKey, readonly InsightShot[]][] = [
        ['same', evalSame],
        ['tighter, day wobble unchanged', evalTighter],
        ['tighter, day wobble shrinks too', evalTighterBoth],
      ];

      for (const [caseKey, evalShots] of byCase) {
        for (const read of layout.reads) {
          const since = read.atFill ? evalShots.slice(0, block.remeasureShots) : evalShots;
          const judgment = judge(
            block,
            drill,
            key,
            scenario.failureMode,
            baseline.concat(since),
            clubCategories,
          );
          const id = tallyKey(scenario.key, wobble, caseKey, read.key);
          const tally = tallies.get(id) ?? newTally();
          tally.golfers += 1;
          if (judgment.graduated) tally.graduated += 1;
          if (judgment.metricClauseFailed) tally.metricClauseFailed += 1;
          tally.beforeRate += judgment.before;
          tally.afterRate += judgment.after;
          tallies.set(id, tally);
        }
      }
    }
  }
  return noBand;
}

/**
 * The earlier run's graduation script (scratchpad/branch/grad.ts), replayed
 * with the same seeds, draw order and formulas: a 7-iron golfer who starts
 * the ball 1.5 deg right on average (SD 2.7 deg), ten sessions on file, a
 * forced start-line-gate block for 'push', then whole sessions until the
 * block is judged. `shrink` = how much the start-direction spread truly fell.
 */
function earlierRunGraduation(
  golfers: number,
  dayScale: number,
  shrink: number,
  perSession: number,
): { graduated: number; escalated: number; undecided: number } {
  const drill = requireDrill('start-line-gate');
  const key: BucketKey = { clubId: 'c7', intent: 'stock' };
  const clubCategories: CategoryMap = new Map([['c7', 'iron']]);
  let graduated = 0;
  let escalated = 0;
  let undecided = 0;

  for (let golfer = 0; golfer < golfers; golfer += 1) {
    const g = plainNormal(mulberry32((7 * 100003 + golfer * 7919) >>> 0));
    const shots: InsightShot[] = [];
    let t = 1.75e12;
    const mean = 1.5 + 0.5 * g();
    const play = (s: number, spread: number): void => {
      t += 864e5;
      const day = dayScale * 2.7 * g();
      for (let i = 0; i < perSession; i += 1) {
        t += 4e4;
        const dir = mean + day + 2.7 * spread * g();
        const ballSpeed = 57 + 2.2 * g();
        const carry = 2.9 * ballSpeed + 5 * g();
        const curve = 6 * g();
        const smash = 1.38 + 0.05 * g();
        shots.push({
          id: `${s}-${i}`,
          sessionId: `s${s}`,
          clubId: 'c7',
          clubCategory: 'iron',
          intent: 'stock',
          warmup: false,
          discarded: false,
          ts: t,
          handedness: 'right',
          smash,
          ballSpeedMs: ballSpeed,
          clubSpeedMs: 41.5,
          launchDeg: 15,
          launchDirDeg: dir,
          backspinRpm: 4000,
          sidespinRpm: 0,
          carryM: carry,
          totalM: carry,
          apexM: 27,
          offlineM: carry * Math.sin((dir * Math.PI) / 180) + curve,
          curveM: curve,
          strikeHMm: null,
          strikeVMm: null,
          flipFlag: null,
          wristExtTop: null,
          wristExtImpact: null,
          wristExtPeakDown: null,
        });
      }
    };
    for (let s = 0; s < 10; s += 1) play(s, 1);

    const reference = computeReferenceBaseline(collectBucket(shots, key), CONFIG);
    const tolerance = reference === null ? null : deriveTolerance(drill, reference);
    if (tolerance === null) {
      undecided += 1;
      continue;
    }
    const block: TrainingBlock = {
      id: 'b',
      createdAt: t,
      source: 'finding',
      findingKey: 'c7|stock|push|launchDirDeg',
      drillId: drill.id,
      drillVersion: drill.version,
      clubId: 'c7',
      intent: 'stock',
      tolerance,
      remeasureShots: drill.graduation.remeasureShots,
      status: 'active',
      startedAt: t + 1,
      resolvedAt: null,
      resolutionNote: null,
    };
    let status: TrainingBlock['status'] = 'active';
    let s = 10;
    while (status === 'active' && s < 20) {
      play(s, 1 - shrink);
      s += 1;
      status = planTrainingBlocks({
        report: EMPTY_REPORT,
        shots,
        clubCategories,
        existing: [block],
        now: t + 1,
      }).verdicts[0].verdict.status;
    }
    if (status === 'graduated') graduated += 1;
    else if (status === 'escalated') escalated += 1;
    else undecided += 1;
  }
  return { graduated, escalated, undecided };
}

/* ── run: claim 1 ────────────────────────────────────────────────────────── */

const RULE = '='.repeat(RULE_WIDTH);

out('e_engine.out - produced by e_engine.cjs (built from e_engine.ts). Fixed seeds; a rerun gives the same file.');
out('Code under test: /Users/tim/Documents/Fairway/.claude/worktrees/fairway-training-design-45c42d');
out('(commit fd42de5), unmodified.');
out('');
out(RULE);
out('CLAIM 1  "The engine almost never prescribes. 180 simulated golfers who never improve, 40 sessions of 20 shots');
out('          each, got one drill prescribed between them."');
out(RULE);
out('CALL CHAIN, run after every session on all shots so far (what apps/hub/src/program-runner.ts:35 does):');
out('  analyzeShots (libs/insights/src/engine.ts:49) -> planTrainingBlocks (libs/program/src/session-plan.ts:164)');
out('  -> prescribe (libs/program/src/prescribe.ts:99) for new blocks, evaluateBlock (prescribe.ts:215) for open');
out('  ones.');
out('A finding becomes a drill only if ALL of these hold (prescribe.ts:108-129):');
out('  1 no block already covers it;');
out('  2 its metric is a "variance driver" for that club: one of 7 delivery numbers (smash, club speed, launch');
out('    angle, backspin, 3 lead-wrist angles) whose distance from typical tracks the same ball\'s left-right');
out('    distance from typical at |r| >= 0.4 (libs/insights/src/bias-variance.ts:73-105). This is tested against');
out('    left-right miss only, even when the finding is about distance (short / long);');
out('  3 the library has a drill for that miss and club;');
out('  4 the golfer\'s own great shots give a band for the drill\'s metric.');
out('');
out('ASSUMPTIONS');
out('  - Each golfer: right-handed, every shot tagged "stock", 40 sessions x 20 shots, true numbers never change.');
out('  - The loop runs once after each session; blocks and verdicts are kept between sessions the way the hub');
out('    stores them. The hub also runs the loop on every insights request: arm D6m repeats D6 with four looks a');
out('    session.');
out('  - A session\'s engine pass is skipped only when the plan is certain to be empty (no delivery number over');
out('    the bar for any club, and no open block). The first golfers of every arm were also run with a pass at');
out('    every session, and both ways gave the same blocks (counts at the end of this section).');
out('  - R = the repo\'s own generator (libs/insights/src/synthetic.ts:189). It has no day-to-day wobble, never');
out('    starts a ball outside the start-line corridor, and draws offline independently of every other number.');
out('      R1: carry 150 m SD 4.5, smash 1.35 SD 0.02, offline SD 6 m (the repo\'s own acceptance-spec iron).');
out('      R2: carry 135 m SD 8, smash 1.33 SD 0.05, offline SD 10 m (mid-handicap 7-iron).');
out('      R3: R2 plus the acceptance spec\'s planted fault: 15% of shots are low-smash and carry +1.5 SD of');
out('          lead-wrist extension on the way down. A real, detectable fault that never gets fixed.');
out('      R4: four clubs x 5 shots a session (driver, hybrid, 7-iron, wedge) at mid-handicap spreads.');
out('  - D = mid-handicap 7-iron built directly as InsightShot rows. Ball-to-ball SDs: club speed 36 m/s SD 1.0;');
out('    smash 1.33 SD 0.05; launch 18 deg SD 2; backspin 6200 SD 700; start direction 0 deg SD 3; curve 0 m SD 6;');
out('    lead wrist: top 22 SD 4, impact -4 SD 3, peak on the way down -14 SD 4 deg. Derived:');
out('    carry = 135 + 3.3 x ball-speed error + 0.8 x launch error + residual SD 3 (carry SD about 8 m);');
out('    offline = carry x sin(start direction) + curve (SD about 9 m). Nothing else is linked.');
out('  - Day-to-day wobble w: each session every cause\'s mean shifts by Normal(0, w x its ball-to-ball SD) and,');
out('    when w > 0, its spread is multiplied by exp(Normal(0, 0.17)); independent across causes and sessions.');
out('  - E = the golfer of the earlier run\'s script (scratchpad/branch/null-sim.ts, seed 7), same seeds and');
out('    formulas, 60 golfers at each of w = 0.3, 0.6, 1.0. That script ran on a NEWER copy of the code');
out('    (scratchpad/branch/libs = branch origin/claude/zealous-hopper-czsfk7: six extra club-delivery metrics,');
out('    five extra drills). Here the same golfers are judged by THIS checkout, which has no club-path or');
out('    attack-angle fields.');
out('  - L = D at w = 0.6 with lead-wrist extension at impact made to steer the face: its correlation with');
out('    start direction and with curve is set to the "link" shown. The only arms with a real link between a');
out('    delivery number and the left-right miss.');
out('');
out('COLUMNS  n = golfers; withF = golfers with at least one finding on file after session 40; F/glf = findings');
out('per golfer then; gotRx = golfers EVER prescribed a drill in the 40 sessions; drills = blocks prescribed in');
out('total; gate / gateMx = mean / highest across golfers of the best |r| any delivery number had at session 40');
out('(the bar is 0.40).');
out('');

const IRON_ONLY: CategoryMap = new Map([['i7', 'iron']]);
const EARLIER_ONLY: CategoryMap = new Map([['c7', 'iron']]);
const BAG_CATEGORIES: CategoryMap = new Map(
  REPO_MID_BAG.map((club): [string, ClubCategory] => [club.clubId, club.clubCategory]),
);
const TWO_IRONS: CategoryMap = new Map(
  directClubIds(MID_7_IRON, 2).map((id): [string, ClubCategory] => [id, 'iron']),
);

const repoArm = (label: string, clubs: readonly RepoClub[], stream: number): ArmResult =>
  runArm({
    label,
    golfers: GOLFERS_PER_ARM,
    clubCategories: clubs.length === 1 ? IRON_ONLY : BAG_CATEGORIES,
    sessionsFor: (golfer) => repoSessions(clubs, stream, golfer),
    looksPerSession: 1,
  });

interface DirectArmOptions {
  clubs?: number;
  link?: number;
  golfers?: number;
  looksPerSession?: number;
}

const directArm = (
  label: string,
  stream: number,
  wobble: number,
  options: DirectArmOptions = {},
): ArmResult => {
  const clubs = options.clubs ?? 1;
  const play = steadyPlay(wobble, options.link ?? 0);
  return runArm({
    label,
    golfers: options.golfers ?? GOLFERS_PER_ARM,
    clubCategories: clubs === 1 ? IRON_ONLY : TWO_IRONS,
    sessionsFor: (golfer) => directSessions(MID_7_IRON, clubs, stream, golfer, play),
    looksPerSession: options.looksPerSession ?? 1,
  });
};

const earlierArm = (dayScale: number): ArmResult =>
  runArm({
    label: `earlier run's golfer, wobble ${dayScale.toFixed(1)}`,
    golfers: GOLFERS_PER_ARM / 3,
    clubCategories: EARLIER_ONLY,
    sessionsFor: (golfer) => earlierRunSessions(7, golfer, dayScale, SESSIONS, SHOTS_PER_SESSION),
    looksPerSession: 1,
  });

const armR1 = repoArm('repo generator, its acceptance-spec iron values', [REPO_ACCEPTANCE_IRON], 11);
const armR2 = repoArm('repo generator, mid-handicap 7-iron spreads', [REPO_MID_IRON], 12);
const armR3 = repoArm('R2 + planted fault that is never fixed', [REPO_MID_IRON_FAULT], 13);
const armR4 = repoArm('repo generator, 4 clubs x 5 shots a session', REPO_MID_BAG, 14);
const armD0 = directArm('direct mid-handicap 7-iron, no wobble', 21, 0);
const armD3 = directArm('direct mid-handicap 7-iron, wobble 0.3', 22, 0.3);
const armD6 = directArm('direct mid-handicap 7-iron, wobble 0.6', 23, 0.6);
const armD10 = directArm('direct mid-handicap 7-iron, wobble 1.0', 24, 1.0);
const armD6b = directArm('as D6 but two irons x 10 shots a session', 25, 0.6, { clubs: 2 });
const armE = mergeArms(
  'earlier run\'s golfer, 60 each at wobble 0.3 / 0.6 / 1.0',
  [0.3, 0.6, 1.0].map((dayScale) => earlierArm(dayScale)),
);

const noLinkArms: readonly [string, ArmResult][] = [
  ['R1', armR1],
  ['R2', armR2],
  ['R3', armR3],
  ['R4', armR4],
  ['D0', armD0],
  ['D3', armD3],
  ['D6', armD6],
  ['D10', armD10],
  ['D6b', armD6b],
  ['E', armE],
];
const noLinkTotal = mergeArms('all ten arms', noLinkArms.map(([, arm]) => arm));
/** D6's own golfers (same seeds), with the loop run four times a session. Kept out of the totals. */
const armD6m = directArm('the D6 golfers, loop also run after every 5th shot', 23, 0.6, {
  looksPerSession: 4,
});

out('GOLFERS WITH NO REAL LINK between any delivery number and the left-right miss');
printArmHeader();
for (const [code, arm] of noLinkArms) printArmRow(code, arm);
out(
  [
    left('', 4),
    left('ALL TEN ARMS', 57),
    right(String(noLinkTotal.golfers), 5),
    right(String(noLinkTotal.golfersWithFinding), 6),
    right((noLinkTotal.findings / noLinkTotal.golfers).toFixed(1), 6),
    right(String(noLinkTotal.golfersPrescribed), 6),
    right(String(noLinkTotal.blocks), 7),
    right(meanOf(noLinkTotal.bestGate).toFixed(2), 6),
    right(maxOf(noLinkTotal.bestGate).toFixed(2), 7),
  ].join(' '),
);
out('');
out('Every drill those arms issued (first six per arm):');
for (const [code, arm] of noLinkArms) printIssued(code, arm);

const issuedSessions = noLinkTotal.issued.map((entry) => entry.session);
const issuedClubShots = noLinkTotal.issued.map((entry) => entry.clubShots);
const earliestIssue = issuedSessions.reduce((a, b) => (b < a ? b : a), SESSIONS);
out('');
outWrapped(
  '  ',
  `${noLinkTotal.golfersPrescribed} of ${noLinkTotal.golfers} golfers (${pct(noLinkTotal.golfersPrescribed, noLinkTotal.golfers, 1)}) ` +
    `were ever prescribed a drill: ${noLinkTotal.blocks} drills, ${(noLinkTotal.blocks / (noLinkTotal.golfers / 180)).toFixed(1)} per 180 golfers ` +
    `(per arm: ${noLinkArms.map(([code, arm]) => `${code} ${arm.blocks}`).join(', ')}).`,
);
outWrapped(
  '  ',
  `All ${noLinkTotal.blocks} were issued between session ${earliestIssue} and session ${maxOf(issuedSessions)}, ` +
    `with at most ${maxOf(issuedClubShots)} shots of that club on file; none later.`,
);
outWrapped(
  '  ',
  `A delivery number was over the 0.4 bar at ${noLinkTotal.driverSessions} of ${noLinkTotal.golfers * SESSIONS} ` +
    `golfer-sessions (${pct(noLinkTotal.driverSessions, noLinkTotal.golfers * SESSIONS, 1)}), never with more than ` +
    `${noLinkTotal.largestBucketWithDriver} shots of that club on file.`,
);
outWrapped(
  '  ',
  `By session 40 those ${noLinkTotal.blocks} blocks, all issued to golfers who never changed, had: graduated ` +
    `${noLinkTotal.graduated}, escalated ${noLinkTotal.escalated}, still open ${noLinkTotal.stillActive}.`,
);
const plantedKey = 'low-smash / wristExtPeakDown';
const plantedIssued = armR3.issued.filter((entry) =>
  entry.findingKey.endsWith('|low-smash|wristExtPeakDown'),
).length;
outWrapped(
  '  ',
  `R3: the planted fault's own finding (${plantedKey}) was on file for ` +
    `${armR3.findingTally.get(plantedKey) ?? 0} of ${armR3.golfers} golfers after session 40; drills issued for it: ${plantedIssued}.`,
);
out('');
out('LOOKING MORE OFTEN: the hub also runs the loop whenever the insights screen is asked for. The same 180 golfers');
out('as D6, with the loop run after every 5th shot (4 looks a session) instead of once a session:');
printArmHeader();
printArmRow('D6', armD6);
printArmRow('D6m', armD6m);
printIssued('D6m', armD6m);
out('');

out('WHERE THE FINDINGS STOP (each finding on file after session 40, by the first gate that rejects it)');
printStops('R2', armR2);
printStops('R3', armR3);
printStops('D6', armD6);
printStops('E ', armE);
out('');

out('WHAT IT TAKES TO GET A DRILL: D golfers at wobble 0.6 whose lead-wrist extension at impact steers the face.');
out(`${LINK_GOLFERS} golfers per row. "explains" = share of the left-right miss (offline) that this one wrist number`);
out('accounts for, as measured (plain r squared).');
out(
  [
    left('arm', 4),
    left('link', 5),
    right('explains', 9),
    right('n', 4),
    right('gotRx', 6),
    right('share', 6),
    right('drills', 7),
    right('gate', 6),
    right('gateMx', 7),
    '  verdicts by session 40',
  ].join(' '),
);
const LINKS: readonly number[] = [0.3, 0.4, 0.5, 0.6];
const linkArms: ArmResult[] = LINKS.map((link, index) =>
  directArm(`direct, wobble 0.6, link ${link.toFixed(1)}`, 31 + index, 0.6, {
    link,
    golfers: LINK_GOLFERS,
  }),
);
linkArms.forEach((arm, index) => {
  out(
    [
      left(`L${index + 1}`, 4),
      left(LINKS[index].toFixed(1), 5),
      right(pct(meanOf(arm.wristShare), 1), 9),
      right(String(arm.golfers), 4),
      right(String(arm.golfersPrescribed), 6),
      right(pct(arm.golfersPrescribed, arm.golfers), 6),
      right(String(arm.blocks), 7),
      right(meanOf(arm.bestGate).toFixed(2), 6),
      right(maxOf(arm.bestGate).toFixed(2), 7),
      `  graduated ${arm.graduated}, escalated ${arm.escalated}, open ${arm.stillActive}`,
    ].join(' '),
  );
});
linkArms.forEach((arm, index) => {
  outWrapped('  ', `L${index + 1} drills: ${describeDrills(arm.byDrill)}.`);
});
const linkTotal = mergeArms('all link arms', linkArms);
out('  The loop looks after every session, so a number that hovers near the bar gets many chances to cross it;');
out('  that is why golfers are prescribed in arms whose gate value at session 40 averages below 0.40.');
out('');
outWrapped(
  '',
  `CHECK OF THE SKIP RULE: ${verification.golfers} golfers (the first ${VERIFY_GOLFERS_PER_ARM} of every arm, D6m included) were also run ` +
    `with an engine pass at every look, ${verification.passes} passes; the plan was empty at every pass the rule ` +
    'would have skipped, and both ways ended with identical blocks.',
);
out('');

/* ── run: claim 2 ────────────────────────────────────────────────────────── */

out(RULE);
out('CLAIM 2  "Graduation is close to luck. With realistic day-to-day wobble, evaluateBlock passed 34% of golfers');
out('          who learned nothing and 58% of those whose spread really fell 30%."');
out(RULE);
out('WHAT evaluateBlock (libs/program/src/prescribe.ts:215-290) COMPARES. It never looks at spread. Once the club');
out('has remeasureShots balls on file since the block was issued (25, 27 or 30 depending on the drill; every ball');
out('since issue is used), it graduates the block only if BOTH hold, and otherwise escalates it:');
out('  (a) the MEDIAN of the drill\'s band metric since issue lies inside the band, or outside it by no more than');
out('      half of the band\'s half-width (curve control: 0.6 of it). The band is the median of the golfer\'s own');
out('      great shots at issue, plus or minus 1 x their interquartile range (libs/program/src/library.ts:136);');
out('  (b) the share of balls carrying the miss since issue is at least 25% (speed ladder, wedge ladder, flat');
out('      wrist) or 30% (start-line gate, curve control, strike) lower, in relative terms, than the share over');
out('      every ball before issue.');
out('The two shares come from libs/program/src/session-plan.ts:203-241 (labelFailureModes, findings.ts:104).');
out('');
out('ASSUMPTIONS');
out('  - Golfer: the D mid-handicap 7-iron above, 200 shots on file (10 sessions x 20, or 20 x 10). Then a block');
out('    is FORCED onto every golfer through the repo\'s prescribe() (finding and variance-driver gate supplied');
out('    by hand, since the engine itself almost never issues one); the band is the golfer\'s own, as in production.');
out('  - "same" = nothing changes after issue. "tighter" = the ball-to-ball SD of the trained cause is x0.7 after');
out('    issue. Two readings of "really fell 30%": the day-to-day wobble keeps its old size, or shrinks x0.7 too.');
out('    All three cases replay the same random draws, so differences between them are not sampling noise.');
out('  - Four blocks. A: start-line gate for "push", start direction tightened. B: curve control for');
out('    "over-curve", curve tightened. C: speed ladder for "short" with only its band metric, club speed,');
out('    tightened (carry spread then falls about 8%). D: speed ladder for "short" with every cause of carry');
out('    tightened (carry spread falls 30%). The wedge ladder has the same window and pass mark as the speed ladder.');
out('  - When the verdict is read: at the end of the first session after the window fills (20 shots a session =');
out('    40 balls over 2 sessions; 10 shots a session with that club = 30 balls over 3 sessions), or on the very');
out('    ball the window fills (27 or 30 balls; the hub also runs the loop on every insights request).');
out(`  - ${CLAIM2_GOLFERS} golfers per row (so each percentage is good to about +/- 3 points). Every verdict is computed`);
out('    twice, by planTrainingBlocks and by a direct evaluateBlock call, and the two must match (status and note).');
out('');

const tallies = new Map<string, Tally>();
let claim2Started = Date.now();
let noBand = 0;
for (const layout of [LAYOUT_20, LAYOUT_10]) {
  for (const wobble of WOBBLES) {
    noBand += runClaim2(
      { model: MID_7_IRON, layout, wobble, golfers: CLAIM2_GOLFERS, scenarios: SCENARIOS, minBaselineMisses: null },
      tallies,
    );
  }
}
progress(`claim 2  main grid: ${((Date.now() - claim2Started) / 1000).toFixed(1)}s`);

const tallyOf = (scenario: string, wobble: number, caseKey: CaseKey, read: ReadKey): Tally => {
  const tally = tallies.get(tallyKey(scenario, wobble, caseKey, read));
  if (tally === undefined || tally.golfers === 0) throw new Error('missing tally');
  return tally;
};
const passShare = (scenario: string, wobble: number, caseKey: CaseKey, read: ReadKey): number => {
  const tally = tallyOf(scenario, wobble, caseKey, read);
  return tally.graduated / tally.golfers;
};
const show = (share: number): string => `${(100 * share).toFixed(0)}%`;

out('PASS RATES = share of golfers whose block GRADUATED. Each cell reads:');
out('  changed nothing / spread -30%, day wobble unchanged / spread -30%, day wobble shrinks too');
out('"miss rate" = share of balls carrying the block\'s miss: over the balls on file before issue -> over the');
out('balls since issue when nothing changed; "if tighter" = since issue when the spread fell 30% (day wobble');
out('unchanged). All three are averages over golfers, for the end-of-2nd-session read.');
const PASS_TABLE_WIDTHS: readonly number[] = [2, 6, 17, 10, 19, 19, 19];
const passTableRow = (cells: readonly string[]): string =>
  cells
    .map((cell, index) => left(cell, PASS_TABLE_WIDTHS[index]))
    .join(' ')
    .trimEnd();
out(passTableRow(['', 'wobble', 'miss rate', 'if tighter', '20 a session,', '20 a session,', '10 a session,']));
out(
  passTableRow([
    '',
    '',
    'before -> since',
    '',
    'end of 2nd session',
    'ball window fills',
    'end of 3rd session',
  ]),
);
for (const scenario of SCENARIOS) {
  out(`${scenario.key}  ${scenario.label}`);
  for (const wobble of WOBBLES) {
    const sameTally = tallyOf(scenario.key, wobble, 'same', READS[0]);
    const tightTally = tallyOf(scenario.key, wobble, 'tighter, day wobble unchanged', READS[0]);
    const cells = READS.map((read) =>
      CASES.map((caseKey) => show(passShare(scenario.key, wobble, caseKey, read))).join(' / '),
    );
    out(
      passTableRow([
        '',
        wobble.toFixed(1),
        `${pct(sameTally.beforeRate, sameTally.golfers, 1)} -> ${pct(sameTally.afterRate, sameTally.golfers, 1)}`,
        pct(tightTally.afterRate, tightTally.golfers, 1),
        cells[0],
        cells[1],
        cells[2],
      ]),
    );
  }
}
if (noBand > 0) {
  out(`  (${noBand} golfer-blocks had too few great shots on file for a band and are left out.)`);
}
out('');

let metricFailed = 0;
let verdicts = 0;
for (const tally of tallies.values()) {
  metricFailed += tally.metricClauseFailed;
  verdicts += tally.golfers;
}
const sameMetricFailed = SCENARIOS.map((scenario) => {
  const tally = tallyOf(scenario.key, HEADLINE_WOBBLE, 'same', READS[0]);
  return `${scenario.key} ${pct(tally.metricClauseFailed, tally.golfers, 1)}`;
}).join(', ');
outWrapped(
  '',
  `Check (a), the band-metric median, failed in ${pct(metricFailed, verdicts, 1)} of the ${verdicts} verdicts above ` +
    `(changed nothing, wobble ${HEADLINE_WOBBLE}: ${sameMetricFailed}). ` +
    'So the verdict is decided almost entirely by check (b): a count of misses in 27 to 40 balls.',
);
out('');

out(`SENSITIVITY for block A at wobble ${HEADLINE_WOBBLE} (same three numbers per cell):`);
/** pass shares seen across the sensitivity rows, both read timings */
const sensitivityShares: Record<CaseKey, number[]> = {
  same: [],
  'tighter, day wobble unchanged': [],
  'tighter, day wobble shrinks too': [],
};
const sensitivity = (
  label: string,
  model: GolferModel,
  baselineSessions: number,
  minBaselineMisses: number | null,
  stream: number,
): void => {
  const local = new Map<string, Tally>();
  const layout: Layout = { ...LAYOUT_20, baselineSessions, stream };
  runClaim2(
    {
      model,
      layout,
      wobble: HEADLINE_WOBBLE,
      golfers: CLAIM2_GOLFERS,
      scenarios: [SCENARIOS[0]],
      minBaselineMisses,
    },
    local,
  );
  const cells = LAYOUT_20.reads.map((read) =>
    CASES.map((caseKey) => {
      const tally = local.get(tallyKey('A', HEADLINE_WOBBLE, caseKey, read.key));
      if (tally === undefined || tally.golfers === 0) return 'n/a';
      const share = tally.graduated / tally.golfers;
      sensitivityShares[caseKey].push(share);
      return show(share);
    }).join(' / '),
  );
  const first = local.get(tallyKey('A', HEADLINE_WOBBLE, 'same', READS[0]));
  const counted = first === undefined ? 0 : first.golfers;
  const before =
    first === undefined || first.golfers === 0 ? 'n/a' : pct(first.beforeRate, first.golfers, 1);
  out(
    `  ${left(label, 57)} ${left(cells[0], 17)} ${left(cells[1], 17)} ` +
      `${right(String(counted), 7)} ${right(before, 8)}`,
  );
};
claim2Started = Date.now();
out(
  `  ${left('', 57)} ${left('end of 2nd', 17)} ${left('ball window', 17)} ` +
    `${right('golfers', 7)} ${right('pushes', 8)}`,
);
out(
  `  ${left('', 57)} ${left('session', 17)} ${left('fills', 17)} ` +
    `${right('counted', 7)} ${right('before', 8)}`,
);
sensitivity('as above: 10 sessions (200 shots) on file, fresh seeds', MID_7_IRON, 10, null, 700);
sensitivity('3 sessions (60 shots) on file', MID_7_IRON, 3, null, 710);
sensitivity('40 sessions (800 shots) on file', MID_7_IRON, 40, null, 720);
sensitivity('3 sessions on file, only golfers with 8+ pushes on file', MID_7_IRON, 3, CONFIG.findings.minBadBucket, 730);
sensitivity('10 sessions on file, only golfers with 8+ pushes on file', MID_7_IRON, 10, CONFIG.findings.minBadBucket, 740);
sensitivity('golfer starts it 1.5 deg right on average (pushes often)', { ...MID_7_IRON, dir: { mean: 1.5, sd: 3 } }, 10, null, 750);
sensitivity('start-direction SD 4 deg instead of 3', { ...MID_7_IRON, dir: { mean: 0, sd: 4 } }, 10, null, 760);
sensitivity('start-direction SD 2.5 deg instead of 3', { ...MID_7_IRON, dir: { mean: 0, sd: 2.5 } }, 10, null, 770);
progress(`claim 2  sensitivity: ${((Date.now() - claim2Started) / 1000).toFixed(1)}s`);
out(`  ("golfers counted" below ${CLAIM2_GOLFERS} = the rest are left out: too few pushes on file, or too few great shots`);
out('  for a band. "8+ pushes on file", in at least 2 sessions, is the least the engine needs before it can raise');
out('  a "push" finding at all: findings.minBadBucket and minSessions in libs/insights/src/config.ts.)');
out('');

out('THE EARLIER RUN\'S OWN GOLFER (scratchpad/branch/grad.ts replayed on this checkout, same seeds and formulas):');
out('a 7-iron golfer who starts it 1.5 deg right on average, start-direction SD 2.7 deg, no session-spread wobble,');
out('ten sessions on file, a forced start-line-gate block for "push", judged at the end of the first session that');
out('fills the 30-ball window; the day wobble keeps its size when the spread shrinks.');
out(`${EARLIER_GOLFERS} golfers per cell.`);
out(`  ${left('wobble', 8)} ${left('shots a session', 16)} ${right('changed nothing', 16)} ${right('spread -30%', 12)}`);
claim2Started = Date.now();
const earlierCells: { wobble: number; perSession: number; same: number; tighter: number }[] = [];
for (const perSession of [20, 30]) {
  for (const wobble of WOBBLES) {
    const same = earlierRunGraduation(EARLIER_GOLFERS, wobble, 0, perSession);
    const tighter = earlierRunGraduation(EARLIER_GOLFERS, wobble, 0.3, perSession);
    if (same.undecided > 0 || tighter.undecided > 0) {
      throw new Error('the earlier-run replay left a block undecided');
    }
    const cell = {
      wobble,
      perSession,
      same: same.graduated / EARLIER_GOLFERS,
      tighter: tighter.graduated / EARLIER_GOLFERS,
    };
    earlierCells.push(cell);
    out(
      `  ${left(wobble.toFixed(1), 8)} ${left(String(perSession), 16)} ${right(show(cell.same), 16)} ` +
        `${right(show(cell.tighter), 12)}`,
    );
  }
}
progress(`claim 2  earlier golfer: ${((Date.now() - claim2Started) / 1000).toFixed(1)}s`);
out('');

const closedLink = linkTotal.graduated + linkTotal.escalated;
const closedNoLink = noLinkTotal.graduated + noLinkTotal.escalated;
out('CROSS-CHECK WITH BLOCKS THE ENGINE ISSUED ITSELF (claim 1 runs; every golfer there changed nothing, and each');
out('block was judged at the end of the first session that filled its window):');
outWrapped(
  '  ',
  `L arms (real link): ${linkTotal.graduated} of ${closedLink} judged blocks graduated (${pct(linkTotal.graduated, closedLink)}). ` +
    `No-link arms (blocks issued by chance): ${noLinkTotal.graduated} of ${closedNoLink} (${pct(noLinkTotal.graduated, closedNoLink)}).`,
);
out('');

/* ── measured summary ────────────────────────────────────────────────────── */

const rangeOver = (
  scenarioKeys: readonly string[],
  wobbles: readonly number[],
  cases: readonly CaseKey[],
): string => {
  let lo = 1;
  let hi = 0;
  for (const scenario of scenarioKeys) {
    for (const wobble of wobbles) {
      for (const caseKey of cases) {
        for (const read of READS) {
          const share = passShare(scenario, wobble, caseKey, read);
          if (share < lo) lo = share;
          if (share > hi) hi = share;
        }
      }
    }
  }
  return `${show(lo)} to ${show(hi)}`;
};
const directKeys = SCENARIOS.filter((scenario) => scenario.direct).map((scenario) => scenario.key);
const realWobbles = WOBBLES.filter((wobble) => wobble > 0);
const earlierHeadline = earlierCells.find(
  (cell) => cell.wobble === HEADLINE_WOBBLE && cell.perSession === SHOTS_PER_SESSION,
);
if (earlierHeadline === undefined) throw new Error('missing earlier-run headline cell');
const drillsPerArm = noLinkArms.map(([, arm]) => arm.blocks);
const fewestDrills = drillsPerArm.reduce((a, b) => (b < a ? b : a), drillsPerArm[0]);

out(RULE);
out('MEASURED SUMMARY');
out(RULE);
out('Claim 1');
outWrapped(
  '  ',
  `The earlier run's 180 golfers, judged by this checkout (arm E): ${armE.blocks} drills, to ${armE.golfersPrescribed} golfers. ` +
    `The other one-club groups of 180 at wobble 0 to 0.6: R1 ${armR1.blocks}, R2 ${armR2.blocks}, R3 ${armR3.blocks}, ` +
    `D0 ${armD0.blocks}, D3 ${armD3.blocks}, D6 ${armD6.blocks} drills. At wobble 1.0 (D10): ${armD10.blocks}. ` +
    `Two irons (D6b): ${armD6b.blocks}. Four clubs (R4): ${armR4.blocks}.`,
);
outWrapped(
  '  ',
  `All ten no-link arms: ${noLinkTotal.golfersPrescribed} of ${noLinkTotal.golfers} golfers ` +
    `(${pct(noLinkTotal.golfersPrescribed, noLinkTotal.golfers, 1)}) ever got a drill, ${noLinkTotal.blocks} drills in all, ` +
    `${fewestDrills} to ${maxOf(drillsPerArm)} per group of 180.`,
);
outWrapped(
  '  ',
  `Every drill came in sessions ${earliestIssue} to ${maxOf(issuedSessions)}, with at most ${maxOf(issuedClubShots)} shots of the club on file. ` +
    `After session 40, ${noLinkTotal.golfersWithFinding} of ${noLinkTotal.golfers} golfers had findings on file ` +
    `(${(noLinkTotal.findings / noLinkTotal.golfers).toFixed(1)} each on average) and none of those findings passed the gates: ` +
    `the best link-to-offline |r| averaged ${meanOf(noLinkTotal.bestGate).toFixed(2)}, highest ${maxOf(noLinkTotal.bestGate).toFixed(2)}, against a bar of 0.40.`,
);
outWrapped(
  '  ',
  `Looking four times a session instead of once (D6m, the D6 golfers): ${armD6m.blocks} drills to ${armD6m.golfersPrescribed} golfers, ` +
    `against ${armD6.blocks} to ${armD6.golfersPrescribed}.`,
);
outWrapped(
  '  ',
  `With a real link (L arms, ${LINK_GOLFERS} golfers each): when the wrist number explains ` +
    `${linkArms.map((arm) => pct(meanOf(arm.wristShare), 1)).join(' / ')} of the left-right miss, ` +
    `${linkArms.map((arm) => pct(arm.golfersPrescribed, arm.golfers)).join(' / ')} of golfers are prescribed a drill.`,
);
out('Claim 2');
outWrapped(
  '  ',
  `Earlier run's golfer (starts it 1.5 deg right, start-line gate for "push"), wobble ${HEADLINE_WOBBLE}, ${SHOTS_PER_SESSION} shots a session: passed ` +
    `${show(earlierHeadline.same)} of golfers who changed nothing and ${show(earlierHeadline.tighter)} of those whose spread fell 30%.`,
);
outWrapped(
  '  ',
  `D golfer, block A, wobble ${HEADLINE_WOBBLE}, 20 shots a session, read at the end of the 2nd session: passed ` +
    `${show(passShare('A', HEADLINE_WOBBLE, 'same', READS[0]))} of golfers who changed nothing and ` +
    `${show(passShare('A', HEADLINE_WOBBLE, 'tighter, day wobble unchanged', READS[0]))} of those whose spread fell 30% ` +
    `(${show(passShare('A', HEADLINE_WOBBLE, 'tighter, day wobble shrinks too', READS[0]))} if the day wobble shrank too).`,
);
out('  Lowest to highest over blocks A, B, D and the three read timings (D golfer):');
for (const wobble of realWobbles) {
  out(
    `    wobble ${wobble.toFixed(1)}: changed nothing ${rangeOver(directKeys, [wobble], ['same'])}; ` +
      `spread -30% ${rangeOver(directKeys, [wobble], ['tighter, day wobble unchanged'])} (wobble unchanged), ` +
      `${rangeOver(directKeys, [wobble], ['tighter, day wobble shrinks too'])} (shrinks too)`,
  );
}
outWrapped(
  '  ',
  `With no wobble at all: changed nothing ${rangeOver(directKeys, [0], ['same'])}; spread -30% ` +
    `${rangeOver(directKeys, [0], ['tighter, day wobble unchanged'])}.`,
);
const spanOf = (shares: readonly number[]): string =>
  `${show(shares.reduce((a, b) => (b < a ? b : a), 1))} to ${show(maxOf(shares))}`;
outWrapped(
  '  ',
  `Block A at wobble ${HEADLINE_WOBBLE} across the sensitivity rows (3 to 40 sessions on file, golfers who push more ` +
    `or less often): changed nothing ${spanOf(sensitivityShares.same)}; spread -30% ` +
    `${spanOf(sensitivityShares['tighter, day wobble unchanged'])} (wobble unchanged), ` +
    `${spanOf(sensitivityShares['tighter, day wobble shrinks too'])} (shrinks too).`,
);
outWrapped(
  '  ',
  `Block C (only the drill's own band metric, club speed, tightens 30%), wobble 0.3 to 1.0: changed nothing ` +
    `${rangeOver(['C'], realWobbles, ['same'])}; tightened ${rangeOver(['C'], realWobbles, ['tighter, day wobble unchanged', 'tighter, day wobble shrinks too'])}.`,
);
outWrapped(
  '  ',
  `Blocks the engine issued by itself to golfers who changed nothing: ${pct(linkTotal.graduated, closedLink)} graduated ` +
    `(${linkTotal.graduated} of ${closedLink}, L arms) and ${pct(noLinkTotal.graduated, closedNoLink)} (${noLinkTotal.graduated} of ${closedNoLink}, no-link arms).`,
);
out('');
out('NOT TESTED');
out('  - runProgramLoop itself, the database, and toInsightShots (stored shot -> engine shot).');
out('  - Real shot data; draw / fade intents; left-handers; strike-location data (always null here, as in the');
out('    repo generator, so the strike-centering drill can never get a band).');
out('  - The loop run more often than after every 5th shot (the hub runs it on every insights request).');
out('  - Graduation of the flat-wrist, wedge-ladder and strike drills (claim 2 simulates the start-line gate,');
out('    curve control and the speed ladder).');
out('  - The newer code copy the earlier figures were produced on (scratchpad/branch/libs: six extra club-delivery');
out('    metrics, five extra drills). This file measures the checkout named at the top.');

process.stdout.write(`${lines.join('\n')}\n`);
