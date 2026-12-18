import type { VisitStep, WedgeTarget } from '@golf/types';

import {
  EXPERIMENT_DEFAULTS,
  ExperimentSettings,
  practiceShowAfter,
  ScoredPair,
  targetScore,
} from './experiment';

/** What was hit at one target: practice balls, and the test balls' carries
    in the order hit. */
export interface TargetBalls {
  practice: number;
  testCarriesM: readonly number[];
}

const NONE: TargetBalls = { practice: 0, testCarriesM: [] };

const practised = (balls: TargetBalls, settings: ExperimentSettings): boolean =>
  balls.practice >= settings.practisedMin;

/**
 * The targets to test today, by slot: the last earlier practice day's pair,
 * when both were practised. A pair with one target unpractised is dropped
 * (§12: a pair counts only if both were practised and tested), so nothing is
 * tested. A missed day just waits: the last day with targets is still last.
 */
export function targetsToTest(
  today: string,
  targets: readonly WedgeTarget[],
  balls: ReadonlyMap<string, TargetBalls>,
  settings: ExperimentSettings = EXPERIMENT_DEFAULTS,
): Map<number, WedgeTarget> {
  const earlier = targets.filter((t) => t.day < today);
  if (earlier.length === 0) return new Map();
  const lastDay = earlier.reduce((d, t) => (t.day > d ? t.day : d), '');
  const pair = earlier.filter((t) => t.day === lastDay);
  if (
    pair.length !== 2 ||
    !pair.every((t) => practised(balls.get(t.id) ?? NONE, settings))
  ) {
    return new Map();
  }
  return new Map(pair.map((t) => [t.slot, t]));
}

/**
 * An experiment's scored pairs, oldest first: each day whose two targets
 * were both practised and both tested with their full test balls. The
 * difference is option A's score less option B's (positive: B left the
 * smaller error).
 */
export function scoredPairs(
  experimentId: string,
  targets: readonly WedgeTarget[],
  balls: ReadonlyMap<string, TargetBalls>,
  settings: ExperimentSettings = EXPERIMENT_DEFAULTS,
): ScoredPair[] {
  const days = [
    ...new Set(
      targets.filter((t) => t.experimentId === experimentId).map((t) => t.day),
    ),
  ].sort();
  const out: ScoredPair[] = [];
  for (const day of days) {
    const pair = targets.filter(
      (t) => t.experimentId === experimentId && t.day === day,
    );
    const a = pair.find((t) => t.option === 'A');
    const b = pair.find((t) => t.option === 'B');
    if (!a || !b) continue;
    const score = (t: WedgeTarget): number | null => {
      const hit = balls.get(t.id) ?? NONE;
      if (!practised(hit, settings)) return null;
      if (hit.testCarriesM.length < settings.testBalls) return null;
      return targetScore(
        hit.testCarriesM.slice(0, settings.testBalls),
        t.carryM,
      );
    };
    const sa = score(a);
    const sb = score(b);
    if (sa !== null && sb !== null) out.push({ day, diff: sa - sb });
  }
  return out;
}

/**
 * A wedge-game visit ball by ball: first the test balls at yesterday's
 * target for this slot (cold, no help, numbers after the visit), then the
 * practice balls at today's, shown as its option says.
 */
export function wedgeVisitSteps(
  test: WedgeTarget | null,
  practice: WedgeTarget,
  question: number | null,
  settings: ExperimentSettings = EXPERIMENT_DEFAULTS,
  /** test balls still to hit at `test`: fewer after a visit ended part way */
  testsNeeded: number = settings.testBalls,
): { steps: VisitStep[]; balls: number; testBalls: number[] } {
  const steps: VisitStep[] = [];
  const testBalls: number[] = [];
  if (test && testsNeeded > 0) {
    steps.push({
      fromBall: 1,
      clubId: test.clubId,
      targetM: test.carryM,
      showAfter: 'visit',
      wedgeTargetId: test.id,
    });
    for (let b = 1; b <= testsNeeded; b += 1) testBalls.push(b);
  }
  steps.push({
    fromBall: testBalls.length + 1,
    clubId: practice.clubId,
    targetM: practice.carryM,
    showAfter: practiceShowAfter(question, practice.option),
    wedgeTargetId: practice.id,
  });
  return {
    steps,
    balls: testBalls.length + settings.practiceBalls,
    testBalls,
  };
}
