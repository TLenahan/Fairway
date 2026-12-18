/**
 * The practice day's visits (training design section 1 and section 12).
 *
 * The first 10 practice days are the baseline: a 10-ball 7-iron check hit as
 * two halves of 5 with a wrist-sensor re-strap between, a 10-ball driver
 * check, 5 balls with a third club in rotation, two 6-ball wedge-game visits
 * and a free visit. After them, until a focus is chosen, the day keeps the
 * plain baseline layout (section 12, Baselines) without the re-strap.
 * With a focus the day is its club's check, three 5-ball work visits, the
 * two wedge-game visits and the free visit; on two practice days a week the
 * last work visit is a 5-ball check with the other main club.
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
}

export type DayPhase = 'baseline' | 'plain' | 'focus';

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
  /** a visit closes after this long with no swing or shot, minutes */
  visitIdleMin: number;
  /** practice days the visit length and count are read over */
  visitStatsDays: number;
  /** a day may go this much over the largest day of the last 4 weeks */
  ballCountMargin: number;
  /** days looked back for the steady ball count */
  ballCountLookbackDays: number;
  /** main clubs, by name: the 7-iron and the driver */
  mainClubs: readonly [string, string];
  /** the baseline's third club, in rotation: full wedge, long iron or hybrid, fairway wood */
  thirdClubs: readonly string[];
  workVisits: number;
  workBalls: number;
  otherClubBalls: number;
  /** which days of each 5-practice-day week of a focus are other-club days */
  otherClubDays: readonly number[];
  /** swing clips are kept for this many practice days, check visits' always */
  clipKeepPracticeDays: number;
}

export const TRAINING_DEFAULTS: TrainingSettings = {
  baselineDays: 10,
  checkBalls: 10,
  thirdClubBalls: 5,
  wedgeGameBalls: 6,
  wedgeGameTestBalls: 2,
  visitGapMin: 30,
  visitIdleMin: 10,
  visitStatsDays: 10,
  ballCountMargin: 0.1,
  ballCountLookbackDays: 28,
  mainClubs: ['7 Iron', 'Driver'],
  thirdClubs: ['Pitching Wedge', '4 Hybrid', '3 Wood'],
  workVisits: 3,
  workBalls: 5,
  otherClubBalls: 5,
  otherClubDays: [2, 4],
  clipKeepPracticeDays: 10,
};

/** The focus a day is planned around. */
export interface PlanFocus {
  clubId: string;
  /** the other main club, checked on other-club days; null if not in the bag */
  otherClubId: string | null;
  /** the focus's own practice day: 1 is its first */
  day: number;
}

/** Day `day` of a focus is an other-club day. */
export const isOtherClubDay = (
  day: number,
  settings: TrainingSettings = TRAINING_DEFAULTS,
): boolean => settings.otherClubDays.includes(((day - 1) % 5) + 1);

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
  focus: PlanFocus | null = null,
  /**
   * The morning check is hit as two halves with a re-strap between them
   * until 10 days count for the strap-on test, past the first baseline if
   * need be, whichever club is the morning club (§12, Wrist sensor).
   */
  restrapMorning: boolean = day <= settings.baselineDays,
): DayPlan {
  const phase: DayPhase =
    day <= settings.baselineDays ? 'baseline' : focus ? 'focus' : 'plain';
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
  });

  const half = Math.floor(settings.checkBalls / 2);
  const restrap = restrapMorning ? half : null;
  if (phase === 'focus' && focus) {
    add(check(focus.clubId, settings.checkBalls, restrap));
    const otherDay =
      focus.otherClubId !== null && isOtherClubDay(focus.day, settings);
    for (let w = 1; w <= settings.workVisits; w += 1) {
      if (otherDay && w === settings.workVisits && focus.otherClubId) {
        add(check(focus.otherClubId, settings.otherClubBalls, null));
        continue;
      }
      add({
        kind: 'work',
        clubId: focus.clubId,
        balls: settings.workBalls,
        // ball 1 is hit with no cue: does the change turn up on its own?
        testBalls: [1],
        showAfter: 'visit',
        restrapAfterBall: null,
      });
    }
  } else if (clubs.iron !== null) {
    add(check(clubs.iron, settings.checkBalls, restrap));
  }
  if (phase !== 'focus') {
    if (clubs.driver !== null)
      add(check(clubs.driver, settings.checkBalls, null));
    if (clubs.third.length > 0) {
      const third = clubs.third[(day - 1) % clubs.third.length];
      add(check(third, settings.thirdClubBalls, null));
    }
  }
  for (let i = 0; i < 2; i += 1) {
    add({
      kind: 'wedge-game',
      clubId: null,
      balls: settings.wedgeGameBalls,
      testBalls: range(1, settings.wedgeGameTestBalls),
      showAfter: 'visit',
      restrapAfterBall: null,
    });
  }
  add({
    kind: 'free',
    clubId: null,
    balls: null,
    testBalls: [],
    showAfter: 'ball',
    restrapAfterBall: null,
  });
  return { day, phase, visits, setupPhoto: (day - 1) % 5 === 0 };
}

/**
 * Steady ball count (section 12): the largest day the free visit may take
 * the day to, 10% over the largest day of the last 4 weeks, rounded up to a
 * whole ball. Null with no history to go on.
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
 * Balls the free visit may still take (section 12, 18 December): it stops
 * before the day goes over the limit, and planned visits are never cut, so
 * the balls they still need are held back for them. Null with no limit.
 */
export function freeVisitBalls(
  limit: number | null,
  /** balls hit today in every visit, the free visit's included */
  ballsToday: number,
  /** balls the day's unfinished planned visits still need */
  plannedLeft: number,
): number | null {
  if (limit === null) return null;
  return Math.max(0, limit - ballsToday - plannedLeft);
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

/** One past practice day's visits, for the visit length and count. */
export interface DayVisits {
  /** planned visits the day had, the free visit left out */
  planned: number;
  /** planned visits started with at least one ball */
  had: number;
  /** each visit's length in ms, first seen to last ball or tap */
  lengthsMs: readonly number[];
}

export interface VisitStats {
  /** median visit length, minutes; null with no timed visit */
  usualMin: number | null;
  /** average visits a day over the days read */
  perDay: number | null;
  /** days read that had fewer visits than planned */
  shortDays: number;
  days: number;
}

const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Your usual visit length and visits per day (section 12, Visit length and
 * count), over the practice days given (the last 10, newest last).
 */
export function visitStats(days: readonly DayVisits[]): VisitStats {
  const lengths = days.flatMap((d) => d.lengthsMs);
  const usual = median(lengths);
  return {
    usualMin: usual === null ? null : usual / 60_000,
    perDay:
      days.length === 0
        ? null
        : days.reduce((n, d) => n + d.had, 0) / days.length,
    shortDays: days.filter((d) => d.had < d.planned).length,
    days: days.length,
  };
}

/**
 * From the first focus on, when most of the last 10 practice days had fewer
 * visits than planned, the review offers the day with two work visits
 * (section 12; section 1, "Fewer, if you need it"). Only on a day already
 * running three, and only once 10 practice days are there to read.
 */
export function offerTwoWorkVisits(
  stats: VisitStats,
  hasFocus: boolean,
  workVisits: number,
  settings: TrainingSettings = TRAINING_DEFAULTS,
): boolean {
  return (
    hasFocus &&
    workVisits > 2 &&
    stats.days >= settings.visitStatsDays &&
    stats.shortDays * 2 > stats.days
  );
}
