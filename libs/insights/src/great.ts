import { ShotIntent } from '@golf/types';

import { IntentCorridor, InsightsConfig } from './config';
import { GreatShotResult, InsightShot, UnfilteredBucket } from './types';
import { median, metricSeries, sampleSd } from './stats';

/**
 * Great-shot classification (BUILD_SPEC §6.2; limits per training design
 * §10 row 7).
 *
 * A shot is "great" iff every EVALUABLE criterion passes. A criterion whose
 * input data is missing is simply absent from `criteria` — it is not a
 * failure and does not block the verdict.
 *
 * Limits come from the golfer's own shots of the same club and called shape
 * once the bucket holds `ownBaselineMinShots`:
 * - smash: at least the bucket's median smash;
 * - strike: no further from the face centre than the bucket's median strike;
 * - start line: within one of the bucket's start-line SDs of the call's
 *   line (the target for stock, the bucket's own median start for a draw
 *   or fade, which must still curve the called way);
 * - carry: within one carry SD of the bucket's median carry.
 * Until then the fixed limits in config judge it, and `provisional` says so.
 *
 * Dispersion/median inputs are always drawn from the full
 * `UnfilteredBucket.shots` — never re-filtered by quality — per the
 * cardinal-sin guard in types.ts.
 */

type TaggedIntent = Exclude<ShotIntent, 'untagged'>;

/** The limits one bucket's shots are judged against. */
interface GreatLimits {
  provisional: boolean;
  smashAtLeast: (shot: InsightShot) => number;
  strikeWithinMm: number | null;
  startLine: (shot: InsightShot) => [number, number];
  curveDirection: (shot: InsightShot) => IntentCorridor['curveDirection'];
  carry: [number, number] | null;
}

/** Mirror a right-handed-convention corridor for a left-handed shot. */
function corridorForHandedness(
  corridor: IntentCorridor,
  handedness: InsightShot['handedness'],
): IntentCorridor {
  if (handedness === 'right') return corridor;
  const [lo, hi] = corridor.startLineDeg;
  const mirroredDirection: IntentCorridor['curveDirection'] =
    corridor.curveDirection === 'either'
      ? 'either'
      : corridor.curveDirection === 'left'
        ? 'right'
        : 'left';
  return { startLineDeg: [-hi, -lo], curveDirection: mirroredDirection };
}

const strikeDistance = (shot: InsightShot): number | null =>
  shot.strikeHMm === null || shot.strikeVMm === null
    ? null
    : Math.hypot(shot.strikeHMm, shot.strikeVMm);

const present = (xs: readonly (number | null)[]): number[] =>
  xs.filter((x): x is number => x !== null);

function provisionalLimits(
  intent: TaggedIntent,
  shots: readonly InsightShot[],
  config: InsightsConfig,
): GreatLimits {
  const g = config.greatShot;
  const carries = metricSeries(shots, 'carryM');
  const carryMedian = carries.length >= 5 ? median(carries) : null;
  return {
    provisional: true,
    smashAtLeast: (shot) => g.smashCeiling[shot.clubCategory] * g.smashFactor,
    strikeWithinMm: g.strikeRadiusMm,
    startLine: (shot) =>
      corridorForHandedness(g.corridors[intent], shot.handedness).startLineDeg,
    curveDirection: (shot) =>
      corridorForHandedness(g.corridors[intent], shot.handedness)
        .curveDirection,
    carry:
      carryMedian === null
        ? null
        : [
            carryMedian * (1 - g.carryWindowPct),
            carryMedian * (1 + g.carryWindowPct),
          ],
  };
}

function ownLimits(
  intent: TaggedIntent,
  shots: readonly InsightShot[],
  config: InsightsConfig,
): GreatLimits {
  const min = config.greatShot.ownBaselineMinShots;
  const smashes = present(shots.map((s) => s.smash));
  const strikes = present(shots.map(strikeDistance));
  const starts = shots.map((s) => s.launchDirDeg);
  const carries = metricSeries(shots, 'carryM');
  // The fixed corridor only lends its curve direction: which way a draw or
  // fade curves is the call itself, not a limit.
  const shape = config.greatShot.corridors[intent];
  const startCentre = intent === 'stock' ? 0 : median(starts);
  const startSd = sampleSd(starts);
  const smashFloor = smashes.length >= min ? median(smashes) : null;
  const provisional = provisionalLimits(intent, shots, config);
  return {
    // any limit still lent by the fixed set (too few readings of it) keeps
    // the whole judgement provisional
    provisional:
      smashFloor === null || strikes.length < min || carries.length < min,
    smashAtLeast:
      smashFloor === null ? provisional.smashAtLeast : () => smashFloor,
    strikeWithinMm:
      strikes.length >= min ? median(strikes) : provisional.strikeWithinMm,
    startLine: () => [startCentre - startSd, startCentre + startSd],
    curveDirection: (shot) =>
      corridorForHandedness(shape, shot.handedness).curveDirection,
    carry:
      carries.length >= min
        ? [
            median(carries) - sampleSd(carries),
            median(carries) + sampleSd(carries),
          ]
        : provisional.carry,
  };
}

function lowSmashCause(
  shot: InsightShot,
  config: InsightsConfig,
): GreatShotResult['lowSmashCause'] {
  const dist = strikeDistance(shot);
  if (dist === null) return 'ambiguous';
  if (dist > config.greatShot.strikeContactMm) return 'contact';
  if (shot.flipFlag === true) return 'delivery';
  return 'ambiguous';
}

function classifyOne(
  shot: InsightShot,
  limits: GreatLimits,
  config: InsightsConfig,
): GreatShotResult {
  if (shot.clubCategory === 'putter') {
    return {
      shotId: shot.id,
      great: false,
      criteria: {},
      lowSmashCause: null,
      provisional: limits.provisional,
    };
  }

  const criteria: GreatShotResult['criteria'] = {};

  if (shot.smash !== null) {
    criteria.smash = shot.smash >= limits.smashAtLeast(shot);
  }

  const dist = strikeDistance(shot);
  if (dist !== null && limits.strikeWithinMm !== null) {
    criteria.strike = dist <= limits.strikeWithinMm;
  }

  const [lo, hi] = limits.startLine(shot);
  criteria.startLine = shot.launchDirDeg >= lo && shot.launchDirDeg <= hi;

  if (shot.curveM !== null) {
    const direction = limits.curveDirection(shot);
    criteria.curveDirection =
      direction === 'either'
        ? true
        : direction === 'left'
          ? shot.curveM < 0
          : shot.curveM > 0;
  }

  if (shot.carryM !== null && limits.carry !== null) {
    const [low, high] = limits.carry;
    criteria.carryWindow = shot.carryM >= low && shot.carryM <= high;
  }

  const great = Object.values(criteria).every((v) => v === true);
  const cause = criteria.smash === false ? lowSmashCause(shot, config) : null;

  return {
    shotId: shot.id,
    great,
    criteria,
    lowSmashCause: cause,
    provisional: limits.provisional,
  };
}

/** Classifies every shot in the bucket (§6.2). `untagged` buckets are
    quarantine: every shot comes back great=false with empty criteria. */
export function classifyGreatShots(
  bucket: UnfilteredBucket,
  config: InsightsConfig,
): GreatShotResult[] {
  if (bucket.key.intent === 'untagged') {
    return bucket.shots.map((shot) => ({
      shotId: shot.id,
      great: false,
      criteria: {},
      lowSmashCause: null,
      provisional: false,
    }));
  }

  const intent = bucket.key.intent;
  const limits =
    bucket.shots.length >= config.greatShot.ownBaselineMinShots
      ? ownLimits(intent, bucket.shots, config)
      : provisionalLimits(intent, bucket.shots, config);

  return bucket.shots.map((shot) => classifyOne(shot, limits, config));
}

/** The subset of the bucket's shots classified as great. */
export function greatShots(
  bucket: UnfilteredBucket,
  config: InsightsConfig,
): InsightShot[] {
  const results = classifyGreatShots(bucket, config);
  const greatIds = new Set(results.filter((r) => r.great).map((r) => r.shotId));
  return bucket.shots.filter((shot) => greatIds.has(shot.id));
}
