import { Handedness, ShotIntent } from '@golf/types';
import { z } from 'zod';

/**
 * @golf/insights — the analytics engine's contract (BUILD_SPEC §6).
 *
 * Everything in this lib is a pure, deterministic function over InsightShot
 * arrays + InsightsConfig. No I/O, no Date.now(), no randomness. The LLM
 * layer NEVER computes here; this engine NEVER narrates.
 *
 * Design philosophy enforced in types:
 * - There are no per-swing scores anywhere. Outputs are windowed stats,
 *   counts, and classifications.
 * - The dispersion baseline is computed over UNFILTERED buckets only —
 *   see UnfilteredBucket's brand. Filtering bad shots out of dispersion is
 *   the cardinal sin of the codebase.
 */

type Handed = z.infer<typeof Handedness>;

/** Engine-facing projection of a persisted shot. Null = not measured. */
export interface InsightShot {
  id: string;
  sessionId: string;
  /**
   * The local calendar date the shot was hit on (YYYY-MM-DD). Rules count
   * practice days, never sessions: a practice day is six short visits, and
   * each visit is its own session (training design, section 10 rows 3, 12).
   */
  practiceDay: string;
  clubId: string;
  clubCategory: 'driver' | 'wood' | 'hybrid' | 'iron' | 'wedge' | 'putter';
  intent: ShotIntent;
  warmup: boolean;
  discarded: boolean;
  ts: number;
  handedness: Handed;
  smash: number | null;
  ballSpeedMs: number;
  clubSpeedMs: number | null;
  launchDeg: number;
  launchDirDeg: number; // negative = left
  backspinRpm: number;
  sidespinRpm: number; // positive = right
  carryM: number | null;
  totalM: number | null;
  apexM: number | null;
  offlineM: number | null; // negative = left of target line
  curveM: number | null; // signed perpendicular from start-line ray, + = right
  /** strike location when available (sensor or CV) — optional field, §1 */
  strikeHMm: number | null;
  strikeVMm: number | null;
  /** wrist-sourced release flags/metrics when a swing was joined */
  flipFlag: boolean | null;
  wristExtTop: number | null;
  wristExtImpact: number | null;
  wristExtPeakDown: number | null;
  /**
   * Club delivery at impact (EYE MINI club data). Path and attack angle come
   * with the bare club; face angle, loft and strike only with club stickers on
   * the face — the device reports assurance 0 without them, which decodes to
   * null. Signs are the device's, right-handed: path negative = out-to-in,
   * face negative = closed to target, attack negative = descending.
   */
  clubPathDeg: number | null;
  faceAngleDeg: number | null;
  /** face − path: the curve-maker. Null unless both were measured. */
  faceToPathDeg: number | null;
  attackAngleDeg: number | null;
  /** loft presented at impact (the Mini's loft channel, sticker-gated) */
  dynamicLoftDeg: number | null;
  /** dynamic loft − attack angle: drives spin and compression */
  spinLoftDeg: number | null;
}

/** Bucket key — the unit of every baseline and finding (§6.1). */
export interface BucketKey {
  clubId: string;
  intent: ShotIntent;
}

/**
 * The type-level cardinal-sin guard (§6.3): dispersion statistics accept
 * ONLY this branded collection, and the ONLY constructor is
 * `collectBucket`, which filters exclusively on bucket membership, warmup,
 * and discarded — never on quality. There is no other way to mint the brand.
 */
export interface UnfilteredBucket {
  readonly kind: 'unfiltered-bucket';
  readonly key: BucketKey;
  readonly shots: readonly InsightShot[];
}

/** The only brand mint. `untagged` intent is quarantine: callers may build
    its bucket for retro-tagging UIs, but baseline/trend functions must skip
    it (they check `key.intent !== 'untagged'`). */
export function collectBucket(
  shots: readonly InsightShot[],
  key: BucketKey,
): UnfilteredBucket {
  return {
    kind: 'unfiltered-bucket',
    key,
    shots: shots.filter(
      (s) =>
        s.clubId === key.clubId &&
        s.intent === key.intent &&
        !s.warmup &&
        !s.discarded,
    ),
  };
}

/* ── great-shot classification (§6.2) ── */

export type GreatCriterion = 'smash' | 'strike' | 'startLine' | 'curveDirection' | 'carryWindow';

export interface GreatShotResult {
  shotId: string;
  great: boolean;
  /** criterion → pass/fail; absent = not evaluable (missing data) */
  criteria: Partial<Record<GreatCriterion, boolean>>;
  /** low smash disambiguation (§6.2): null when smash passed or unknown */
  lowSmashCause: 'contact' | 'delivery' | 'ambiguous' | null;
  /** true while the bucket is too small for limits from the golfer's own
      shots, so the provisional fixed limits judged it */
  provisional: boolean;
}

/* ── baselines (§6.3/6.4) ── */

export interface MetricStat {
  n: number;
  median: number;
  iqr: number;
}

export interface ReferenceBaseline {
  kind: 'reference';
  key: BucketKey;
  nGreat: number;
  perMetric: Partial<Record<InsightMetricKey, MetricStat>>;
}

export interface DispersionBaseline {
  kind: 'dispersion';
  key: BucketKey;
  nTotal: number;
  carrySigma: number | null;
  offlineSigma: number | null;
  smashSigma: number | null;
  strikeScatterMm: number | null;
  perMetric: Partial<Record<InsightMetricKey, number>>; // sigma per metric
}

export type CertificationStatus = 'uncertified' | 'certified' | 'contact-before-shapes';

export interface Certification {
  key: BucketKey;
  status: CertificationStatus;
  nGreat: number;
  nTotal: number;
  greatRate: number | null;
  sigmaStable: boolean | null; // null until enough shots to test
}

export type ChangepointVerdict = 'new-swing' | 'bad-day' | null;

export interface ChangepointResult {
  key: BucketKey;
  verdict: ChangepointVerdict;
  centerShifted: boolean;
  dispersionSpiked: boolean;
}

/* ── findings (§6.5) ── */

export type FailureMode =
  | 'pull'
  | 'push'
  | 'over-curve'
  | 'under-curve'
  | 'low-smash'
  | 'short'
  | 'long';

export interface Finding {
  key: BucketKey;
  failureMode: FailureMode;
  metric: InsightMetricKey;
  effectSize: number; // Cohen's d, bad vs great
  direction: 'higher' | 'lower'; // bad bucket relative to great bucket
  pApprox: number; // rank-sum normal approximation
  practiceDaysSeen: number;
  counts: { bad: number; great: number; badBeyondGreatRange: number };
  firstSeenTs: number;
  lastSeenTs: number;
}

/* ── bias vs variance (§6.6) ── */

export interface BiasVarianceEntry {
  metric: InsightMetricKey;
  classification: 'bias' | 'variance-driver' | 'neutral';
  meanOffset: number | null; // for bias: systematic offset
  sigma: number | null;
  outcomeCorrelation: number | null; // |r| vs outcome dispersion, variance path
}

/* ── carry decomposition (§6.7) ── */

export interface CarryDecomposition {
  key: BucketKey;
  n: number;
  r2: number | null;
  shares: { speed: number; smash: number; launchSpin: number } | null;
  dominant: 'speed' | 'smash' | 'launchSpin' | null;
}

/* ── dispersion index (§6.8) ── */

export interface DispersionIndex {
  key: BucketKey;
  n: number;
  value: number | null; // windowed composite; null below minimum n
  components: {
    carrySigmaPct: number | null;
    offlineSigmaM: number | null;
    smashSigma: number | null;
    strikeScatterMm: number | null;
  };
}

/** Metric keys findings/baselines mine over — accessor map in metrics.ts. */
export type InsightMetricKey =
  | 'smash'
  | 'ballSpeedMs'
  | 'clubSpeedMs'
  | 'launchDeg'
  | 'launchDirDeg'
  | 'backspinRpm'
  | 'sidespinRpm'
  | 'carryM'
  | 'offlineM'
  | 'curveM'
  | 'apexM'
  | 'strikeHMm'
  | 'strikeVMm'
  | 'wristExtTop'
  | 'wristExtImpact'
  | 'wristExtPeakDown'
  | 'clubPathDeg'
  | 'faceAngleDeg'
  | 'faceToPathDeg'
  | 'attackAngleDeg'
  | 'dynamicLoftDeg'
  | 'spinLoftDeg';
