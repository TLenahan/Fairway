/**
 * The practice day's visits (training design section 1 and section 12).
 *
 * The first 10 practice days are the baseline: a 10-ball 7-iron check hit as
 * two halves of 5 with a wrist-sensor re-strap between, a 10-ball driver
 * check, 5 balls with a third club in rotation, two 6-ball wedge-game visits
 * and a free visit. After them, until a focus is chosen, the day keeps the
 * plain baseline layout (section 12, Baselines) without the re-strap.
 *
 * Pure: the hub gives it the day number and the clubs, it gives the visits.
 */

import type { VisitKind } from '@golf/types';

export type { VisitKind };

export interface PlannedVisit {
  /** 1-based order in the day; the free visit comes last */
  index: number;
  kind: VisitKind;
  /** the club hit; null for the wedge game (its wedge and targets come from the experiment) */
  clubId: string | null;
  /** balls in the visit; null for the free visit (any number) */
  balls: number | null;
  /** ball numbers that are test balls: stock call, no cue, every one counts */
  testBalls: number[];
  /** when the visit's numbers show; a free visit follows the golfer's own setting */
  showAfter: 'ball' | 'visit';
  /** after this ball the golfer re-straps and recalibrates the wrist sensor */
  restrapAfterBall: number | null;
  /** false while the piece that runs it isn't built: the wedge game comes with the experiments */
  available: boolean;
}

export type DayPhase = 'baseline' | 'plain';

export interface DayPlan {
  /** practice day number since the program started, 1-based */
  day: number;
  phase: DayPhase;
  visits: PlannedVisit[];
  /** once a week: one address photo from the tripod beside the baseline photo */
  setupPhoto: boolean;
}

/** Defaults Tim chose on 17 December; settings, not rules. */
export interface TrainingSettings {
  baselineDays: number;
  checkBalls: number;
  thirdClubBalls: number;
  wedgeGameBalls: number;
  /** the first balls of a wedge-game visit are test balls */
  wedgeGameTestBalls: number;
  /** minimum gap between visits, minutes */
  visitGapMin: number;
  /** a day may go this much over the largest day of the last 4 weeks */
  ballCountMargin: number;
  /** days looked back for the steady ball count */
  ballCountLookbackDays: number;
  /** main clubs, by name: the 7-iron and the driver */
  mainClubs: readonly [string, string];
  /** the baseline's third club, in rotation: full wedge, long iron or hybrid, fairway wood */
  thirdClubs: readonly string[];
}

export const TRAINING_DEFAULTS: TrainingSettings = {
  baselineDays: 10,
  checkBalls: 10,
  thirdClubBalls: 5,
  wedgeGameBalls: 6,
  wedgeGameTestBalls: 2,
  visitGapMin: 30,
  ballCountMargin: 0.1,
  ballCountLookbackDays: 28,
  mainClubs: ['7 Iron', 'Driver'],
  thirdClubs: ['Pitching Wedge', '4 Hybrid', '3 Wood'],
};

/** The clubs a plan names, as ids; null where the bag has no such club. */
export interface PlanClubs {
  iron: string | null;
  driver: string | null;
  /** in rotation order; missing clubs left out */
  third: readonly string[];
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function planDay(
  day: number,
  clubs: PlanClubs,
  settings: TrainingSettings = TRAINING_DEFAULTS,
): DayPlan {
  const phase: DayPhase = day <= settings.baselineDays ? 'baseline' : 'plain';
  const visits: PlannedVisit[] = [];
  const add = (v: Omit<PlannedVisit, 'index'>): void => {
    visits.push({ ...v, index: visits.length + 1 });
  };
  const check = (
    clubId: string,
    balls: number,
    restrap: number | null,
  ): Omit<PlannedVisit, 'index'> => ({
    kind: 'check',
    clubId,
    balls,
    testBalls: range(1, balls),
    showAfter: 'visit',
    restrapAfterBall: restrap,
    available: true,
  });

  if (clubs.iron !== null) {
    const half = Math.floor(settings.checkBalls / 2);
    add(
      check(
        clubs.iron,
        settings.checkBalls,
        phase === 'baseline' ? half : null,
      ),
    );
  }
  if (clubs.driver !== null)
    add(check(clubs.driver, settings.checkBalls, null));
  if (clubs.third.length > 0) {
    const third = clubs.third[(day - 1) % clubs.third.length];
    add(check(third, settings.thirdClubBalls, null));
  }
  for (let i = 0; i < 2; i += 1) {
    add({
      kind: 'wedge-game',
      clubId: null,
      balls: settings.wedgeGameBalls,
      testBalls: range(1, settings.wedgeGameTestBalls),
      showAfter: 'visit',
      restrapAfterBall: null,
      available: false,
    });
  }
  add({
    kind: 'free',
    clubId: null,
    balls: null,
    testBalls: [],
    showAfter: 'ball',
    restrapAfterBall: null,
    available: true,
  });
  return { day, phase, visits, setupPhoto: (day - 1) % 5 === 0 };
}

/**
 * Steady ball count (section 12): no day goes more than 10% over the
 * largest day of the last 4 weeks, rounded up to a whole ball. Null with no
 * history to go on.
 */
export function ballLimit(
  recentDayBalls: readonly number[],
  settings: TrainingSettings = TRAINING_DEFAULTS,
): number | null {
  if (recentDayBalls.length === 0) return null;
  const largest = Math.max(...recentDayBalls);
  if (largest === 0) return null;
  return Math.ceil(largest * (1 + settings.ballCountMargin) - 1e-9);
}

/**
 * The practice day number of `today` (YYYY-MM-DD), given the days that
 * already had a planned visit: its place among them, or the next one.
 */
export function programDayOf(
  today: string,
  plannedDays: readonly string[],
): number {
  const days = [...new Set(plannedDays)].sort();
  const at = days.indexOf(today);
  return at >= 0 ? at + 1 : days.filter((d) => d < today).length + 1;
}

/** A visit's ball `ball` (1-based) is a test ball. */
export const isTestBall = (visit: PlannedVisit, ball: number): boolean =>
  visit.testBalls.includes(ball);
