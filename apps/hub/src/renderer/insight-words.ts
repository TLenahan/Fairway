import type {
  CertificationStatus,
  FailureMode,
  InsightMetricKey,
} from '@golf/insights';
import type { TrainingBlockWire } from '@golf/program';

import { fmt } from './format';

/** Engine keys are never shown raw — these maps are the whole UI vocabulary. */
export const METRIC_WORDS: Record<InsightMetricKey, string> = {
  smash: 'smash factor',
  ballSpeedMs: 'ball speed',
  clubSpeedMs: 'club speed',
  launchDeg: 'launch angle',
  launchDirDeg: 'launch direction',
  backspinRpm: 'backspin',
  sidespinRpm: 'sidespin',
  carryM: 'carry',
  offlineM: 'offline',
  curveM: 'curve',
  apexM: 'apex height',
  strikeHMm: 'strike heel-to-toe',
  strikeVMm: 'strike low-to-high',
  wristExtTop: 'wrist extension at top',
  wristExtImpact: 'wrist extension at impact',
  wristExtPeakDown: 'peak wrist extension in transition',
  clubPathDeg: 'club path',
  faceAngleDeg: 'face angle at impact',
  faceToPathDeg: 'face-to-path',
  attackAngleDeg: 'attack angle',
  dynamicLoftDeg: 'dynamic loft',
  spinLoftDeg: 'spin loft',
};

export const FAILURE_WORDS: Record<FailureMode, string> = {
  pull: 'pulls',
  push: 'pushes',
  'over-curve': 'over-curves',
  'under-curve': 'under-curves',
  'low-smash': 'low-smash strikes',
  short: 'short misses',
  long: 'long misses',
};

/**
 * Units for the metrics a tolerance band can sit on. The leading space is
 * part of the unit ("8.2 m/s" but "8.2°"), and an absent entry means the
 * metric reads fine bare — smash is a ratio, and nothing here should invent a
 * unit it isn't sure of.
 */
const UNITS: Partial<Record<InsightMetricKey, string>> = {
  ballSpeedMs: ' m/s',
  clubSpeedMs: ' m/s',
  launchDeg: '°',
  launchDirDeg: '°',
  backspinRpm: ' rpm',
  sidespinRpm: ' rpm',
  carryM: ' m',
  offlineM: ' m',
  curveM: ' m',
  apexM: ' m',
  strikeHMm: ' mm',
  strikeVMm: ' mm',
  wristExtTop: '°',
  wristExtImpact: '°',
  wristExtPeakDown: '°',
  clubPathDeg: '°',
  faceAngleDeg: '°',
  faceToPathDeg: '°',
  attackAngleDeg: '°',
  dynamicLoftDeg: '°',
  spinLoftDeg: '°',
};

/**
 * A block's `failure_mode` / `target_metric` / `tolerance.metric` cross the
 * wire as plain strings — it is a serialized payload, not the engine's unions
 * — so they are looked up defensively rather than asserted back onto a union.
 * An unrecognised key degrades to null (caller falls back) instead of
 * rendering a raw engine id.
 */
export function words(
  map: Record<string, string | undefined>,
  key: string | null,
): string | null {
  return key === null ? null : (map[key] ?? null);
}

const unitFor = (metric: string): string => words(UNITS, metric) ?? '';

export const CERTIFICATION_WORDS: Record<CertificationStatus, string> = {
  certified: 'certified',
  'contact-before-shapes': 'contact before shapes',
  uncertified: 'uncertified',
};

export const certificationClass = (status: CertificationStatus): string =>
  status === 'certified' ? 'good' : status === 'uncertified' ? 'dim' : 'warn';

/**
 * What a block is training, in the same vocabulary the Insights panel uses —
 * e.g. "peak wrist extension in transition on low-smash strikes". Program
 * blocks carry no finding, so they fall back to the drill's own summary.
 */
export function blockTargets(block: TrainingBlockWire): string {
  const metric = words(METRIC_WORDS, block.target_metric);
  const failure = words(FAILURE_WORDS, block.failure_mode);
  if (metric !== null && failure !== null) return `${metric} on ${failure}`;
  if (metric !== null) return metric;
  if (failure !== null) return failure;
  return block.drill_summary;
}

/**
 * "target 8.2° ± 3.1°". The band comes from the user's own great shots at
 * issue time (§6.10), so it is shown as-is — never re-derived here.
 */
export function toleranceWords(
  tolerance: TrainingBlockWire['tolerance'],
): string | null {
  if (tolerance === null) return null;
  const unit = unitFor(tolerance.metric);
  return `target ${fmt(tolerance.center)}${unit} ± ${fmt(tolerance.half_width)}${unit}`;
}
