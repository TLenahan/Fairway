import type {
  CertificationStatus,
  FailureMode,
  InsightMetricKey,
} from '@golf/insights';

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

export const CERTIFICATION_WORDS: Record<CertificationStatus, string> = {
  certified: 'certified',
  'contact-before-shapes': 'contact before shapes',
  uncertified: 'uncertified',
};

export const certificationClass = (status: CertificationStatus): string =>
  status === 'certified' ? 'good' : status === 'uncertified' ? 'dim' : 'warn';
