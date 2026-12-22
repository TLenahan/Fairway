import { mean } from '@golf/insights';
import type {
  CueInHead,
  Focus,
  FocusCue,
  Move,
  Session,
  ShotRecord,
} from '@golf/types';
import { practiceDayOf } from '@golf/types';

import {
  DayReading,
  expectedShareInNext,
  halfwayRange80,
  learnedFraction,
  posteriorGrid,
} from './learning-model';
import {
  agreedChange,
  CUE_PICK_BALLS,
  CuePickVerdict,
  gainOf,
  isWeeklyLook,
  judgeCuePick,
  judgeStep1,
  judgeStep2,
  judgeStep3,
  morningScore,
  MoveScale,
  STEP1_BALLS,
  Step1Verdict,
  STEP2_BALLS,
  Step2Verdict,
  Step3Verdict,
} from './proof';

/**
 * A focus at work (training design §1, §2, §5 and §12): its mornings, its
 * work visits and their cues, and what the proof steps say about them.
 * Pure: the hub hands it the focus, its cues, the sessions and their shots.
 */

/* ── the move's number ───────────────────────────────────────────────────── */

export interface MoveInfo {
  label: string;
  unit: string;
  /** the ball's reading, raw units; null when it has none */
  read(shot: ShotRecord): number | null;
  /** raw units to the units shown */
  shown(raw: number): number;
  /** the units shown back to raw units */
  raw(shown: number): number;
}

export const MPH_PER_MS = 2.236936;

export const MOVES: Readonly<Record<Move, MoveInfo>> = {
  path: {
    label: 'Club path',
    unit: '°',
    read: (s) => s.measured.club.pathDeg,
    shown: (x) => x,
    raw: (x) => x,
  },
  attack: {
    label: 'Attack angle',
    unit: '°',
    read: (s) => s.measured.club.attackAngleDeg,
    shown: (x) => x,
    raw: (x) => x,
  },
  clubSpeed: {
    label: 'Club speed',
    unit: 'mph',
    read: (s) => s.measured.club.speedMs,
    shown: (x) => x * MPH_PER_MS,
    raw: (x) => x / MPH_PER_MS,
  },
  leadWrist: {
    label: 'Lead wrist at impact',
    unit: '°',
    // an uncalibrated reading isn't a wrist angle at all
    read: (s) =>
      s.wrist?.calibrated ? s.wrist.impact.angles.extensionDeg : null,
    shown: (x) => x,
    raw: (x) => x,
  },
};

/* ── the days of a focus ─────────────────────────────────────────────────── */

/** One work visit, as hit. */
export interface WorkVisit {
  /** its place among the day's work visits: 1, 2 or 3 */
  work: number;
  cueId: string | null;
  cueInHead: CueInHead | null;
  /** ball 1, the uncued test ball: its reading; null with none, or on a
      second go at the visit (not cold) */
  firstBall: number | null;
  /** the cued balls' readings, those that have one */
  cued: number[];
}

/** One morning: the readings of its uncued balls, and how many were hit. */
export interface Morning {
  values: number[];
  /** the balls the morning is scored against: at least the check's 10,
      11 with the work's first ball (§12: 7 readings needed); it stays 10
      when that ball was discarded or hit with another club */
  ballsHit: number;
  /** the work's first ball is in and counts: the morning has its 11 */
  complete: boolean;
  /** the day's work has its first ball, whatever became of it: the morning
      can't grow any more */
  closed: boolean;
}

export interface FocusDay {
  day: string;
  /** the focus's own practice day: 1 is its first */
  index: number;
  morning: Morning | null;
  work: WorkVisit[];
}

const playable = (shots: readonly ShotRecord[]): ShotRecord[] =>
  shots.filter((s) => !s.discarded);

/** The first ball hit of these, kept or not; null with none. */
const firstHit = (shots: readonly ShotRecord[]): ShotRecord | null =>
  shots.reduce<ShotRecord | null>(
    (a, b) => (a === null || b.capturedAt < a.capturedAt ? b : a),
    null,
  );

const readingsOf = (
  shots: readonly ShotRecord[],
  read: (s: ShotRecord) => number | null,
): number[] =>
  shots.flatMap((s) => {
    const v = read(s);
    return v === null ? [] : [v];
  });

/** One morning's uncued balls, as hit: the check's, then the work's first. */
export interface MorningBalls {
  day: string;
  /** kept balls of the club, oldest first */
  balls: ShotRecord[];
  /** the work's first ball is among them */
  complete: boolean;
  /** the day's work has its first ball: the morning can't grow */
  closed: boolean;
}

/**
 * A club's mornings, as balls: per practice day, the first go at its check
 * visit (10 balls), plus the first ball hit in the day's work visits when it
 * is the focus club's and kept (11 balls, §2). Only the first ball ever hit
 * counts: a re-hit after a discard is no longer cold. A day whose work began
 * before the check's first ball has no morning. Oldest first.
 */
export function morningBallsOf(
  clubId: string,
  sessions: readonly Session[],
  shots: ReadonlyMap<string, readonly ShotRecord[]>,
): MorningBalls[] {
  const byDay = new Map<string, Session[]>();
  for (const s of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    if (s.visitKind === null) continue;
    const day = practiceDayOf(s.startedAt);
    byDay.set(day, [...(byDay.get(day) ?? []), s]);
  }
  const out: MorningBalls[] = [];
  for (const [day, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    // the first check of the club with any ball hit (kept or not): one
    // ended with nothing hit and started again was no go at all
    const checks = list.filter(
      (s) => s.visitKind === 'check' && s.focusClubId === clubId,
    );
    const check =
      checks.find((s) => (shots.get(s.id) ?? []).length > 0) ?? checks[0];
    if (!check) continue;
    const work = list.filter((s) => s.visitKind === 'work');
    const first = firstHit(work.flatMap((s) => shots.get(s.id) ?? []));
    // work begun before the check's first ball: no cold morning to read
    const checkFirst = firstHit(shots.get(check.id) ?? []);
    if (
      work.length > 0 &&
      (!checkFirst ||
        work.some((s) => s.startedAt < checkFirst.capturedAt) ||
        (first !== null && first.capturedAt < checkFirst.capturedAt))
    )
      continue;
    // check balls hit once the work has begun aren't the morning's; a check
    // carried on at a later trip is the same check (§12, Visit length)
    const trips = checks.filter((s) => s.visitIndex === check.visitIndex);
    const balls = playable(
      trips
        .flatMap((s) => shots.get(s.id) ?? [])
        .sort((a, b) => a.capturedAt - b.capturedAt),
    ).filter(
      (s) =>
        s.clubId === clubId &&
        (first === null || s.capturedAt < first.capturedAt),
    );
    const ballOne =
      first && !first.discarded && first.clubId === clubId ? [first] : [];
    out.push({
      day,
      balls: [...balls, ...ballOne],
      complete: ballOne.length > 0,
      closed: first !== null,
    });
  }
  return out;
}

/** A club's mornings of a move's number (see `morningBallsOf`). */
export function morningsOf(
  clubId: string,
  move: Move,
  sessions: readonly Session[],
  shots: ReadonlyMap<string, readonly ShotRecord[]>,
  checkBalls = 10,
): { day: string; morning: Morning }[] {
  const read = MOVES[move].read;
  return morningBallsOf(clubId, sessions, shots).map((m) => ({
    day: m.day,
    morning: {
      values: readingsOf(m.balls, read),
      ballsHit: Math.max(m.balls.length, checkBalls + (m.complete ? 1 : 0)),
      complete: m.complete,
      closed: m.closed,
    },
  }));
}

/** The focus's practice days so far, from its first: mornings and work. */
export function focusDays(
  focus: Focus,
  sessions: readonly Session[],
  shots: ReadonlyMap<string, readonly ShotRecord[]>,
): FocusDay[] {
  const read = MOVES[focus.move].read;
  const planned = [...sessions]
    .filter(
      (s) =>
        s.visitKind !== null && practiceDayOf(s.startedAt) >= focus.startedDay,
    )
    .sort((a, b) => a.startedAt - b.startedAt);
  const days = [...new Set(planned.map((s) => practiceDayOf(s.startedAt)))];
  const mornings = new Map(
    morningsOf(focus.clubId, focus.move, planned, shots).map((m) => [
      m.day,
      m.morning,
    ]),
  );
  return days.map((day, i) => {
    const seen = new Set<number>();
    const work = planned
      .filter(
        (s) => s.visitKind === 'work' && practiceDayOf(s.startedAt) === day,
      )
      .map((s): WorkVisit => {
        const balls = playable(shots.get(s.id) ?? []).filter(
          (b) => b.clubId === focus.clubId,
        );
        const index = s.visitIndex ?? 0;
        const firstGo = !seen.has(index);
        seen.add(index);
        // only the visit's first ball hit is cold: a re-hit after a
        // discard is not
        const head = firstHit(shots.get(s.id) ?? []);
        const one =
          head && !head.discarded && head.clubId === focus.clubId ? head : null;
        return {
          // the plan's visit 2 is the first work visit
          work: index - 1,
          cueId: s.cueId,
          cueInHead: s.cueInHead,
          firstBall: firstGo && one ? read(one) : null,
          cued: readingsOf(
            balls.filter((b) => (b.visitBall ?? 0) >= 2),
            read,
          ),
        };
      });
    return { day, index: i + 1, morning: mornings.get(day) ?? null, work };
  });
}

/* ── the baseline ────────────────────────────────────────────────────────── */

/** A morning's readings' own sample variance; null under 2 readings. */
function withinVariance(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values);
  return values.reduce((acc, x) => acc + (x - m) ** 2, 0) / (values.length - 1);
}

export interface FocusBaseline {
  /** the last 10 morning averages, oldest first */
  mornings: number[];
  balls: number[];
  /** the ball-to-ball spread of the number, pooled over those mornings */
  spread: number;
}

/**
 * A focus's baseline, stored on its first day (§12): its club's last 10
 * morning scores. Null with fewer than 10 mornings that have enough
 * readings, or no spread to scale by.
 */
export function focusBaseline(
  mornings: readonly Morning[],
  count = 10,
): FocusBaseline | null {
  const scored = mornings.flatMap((m) => {
    const score = morningScore('average', m.values, m.ballsHit);
    return score ? [{ score, values: m.values }] : [];
  });
  if (scored.length < count) return null;
  const last = scored.slice(-count);
  const variances = last.flatMap((m) => {
    const v = withinVariance(m.values);
    return v === null ? [] : [v];
  });
  const spread = Math.sqrt(mean(variances));
  if (!(spread > 0)) return null;
  return {
    mornings: last.map((m) => m.score.value),
    balls: last.map((m) => m.score.balls),
    spread,
  };
}

/* ── the proof steps over the focus's days ───────────────────────────────── */

export interface Step1Block {
  cueId: string;
  day: string;
  verdict: Extract<Step1Verdict, { status: 'passed' | 'failed' }>;
}

export interface Step2Block {
  day: string;
  verdict: Extract<Step2Verdict, { status: 'passed' | 'failed' }>;
}

export interface Step3Look {
  day: string;
  index: number;
  verdict: Step3Verdict;
}

/** What the golfer is asked for. */
export type FocusNeed =
  | { kind: 'choose-cue'; chance: number }
  /** step 1 failed: a new cue; `more` when the balls fell short of halfway */
  | { kind: 'new-cue'; more: boolean }
  /** the cued balls went more than a spread past the target */
  | { kind: 'tone-down' };

export interface FocusProgress {
  scale: MoveScale;
  /** the agreed change, in spreads */
  agreed: number;
  pick: {
    /** cued balls counted for each pick cue, at most 12 */
    counted: { cueId: string; balls: number }[];
    verdict: CuePickVerdict;
    /** the day both cues had their 12 */
    decidedOn: string | null;
  };
  /** the cue the work visits use from the practice day after `decidedOn` */
  workCue: { cueId: string; decidedOn: string } | null;
  /** the cue today's work visits hum: one decided today waits for tomorrow */
  cueToday: { cueId: string; decidedOn: string } | null;
  step1: {
    blocks: Step1Block[];
    /** cued balls in the block under way, with the work cue */
    counted: number;
    passedOn: string | null;
  };
  step2: { blocks: Step2Block[]; counted: number; passedOn: string | null };
  step3: { looks: Step3Look[]; passedOn: string | null; mornings: number };
  learning: {
    /** 80% range of the halfway time, practice days */
    halfway: [number, number];
    /** share of the total gain expected in the next 10 practice days */
    shareNext10: number;
    /** expected gain so far, in spreads */
    gainSoFar: number;
    /** days of work so far */
    dose: number;
  };
  need: FocusNeed | null;
  /** two cues failed step 1: the move is parked, with why */
  parked: string | null;
}

/** Day-to-day wobble in spreads from the baseline mornings (A.1), per visit
    half its variance (A.3). */
function visitWobble(
  gains: readonly number[],
  balls: readonly number[],
): number {
  if (gains.length < 2) return 0;
  const m = mean(gains);
  const v =
    gains.reduce((acc, g) => acc + (g - m) ** 2, 0) / (gains.length - 1);
  const ballNoise = mean(balls.map((n) => 1 / n));
  return Math.sqrt(Math.max(0, v - ballNoise) / 2);
}

const inHead = (v: WorkVisit): boolean =>
  v.cueInHead === null || v.cueInHead === 'cue';

/**
 * Walk a focus's days in order and judge it (§12, Order within a focus).
 * No block is judged twice: each block of balls is judged once, then the
 * next one starts.
 */
export function focusProgress(
  focus: Focus,
  cues: readonly FocusCue[],
  days: readonly FocusDay[],
  /** today's practice day: its morning is judged once whole, and a cue
      decided today starts tomorrow */
  today = '9999-12-31',
): FocusProgress {
  const scale: MoveScale = {
    baseline: mean(focus.baselineMornings),
    target: focus.target,
    spread: focus.baselineSpread,
  };
  const agreed = agreedChange(scale);
  const gain = (raw: number): number => gainOf(scale, raw);
  const baselineGains = focus.baselineMornings.map(gain);
  const wobble = visitWobble(baselineGains, focus.baselineBalls);

  // the cue pick
  const pickCues = cues.filter((c) => c.role === 'pick');
  const pickVisits = new Map<string, number[][]>(
    pickCues.map((c) => [c.id, []]),
  );
  const pickCount = (id: string): number =>
    (pickVisits.get(id) ?? []).reduce((n, v) => n + v.length, 0);
  let pickVerdict: CuePickVerdict = { status: 'running' };
  let pickDecidedOn: string | null = null;

  // the work cue: one chosen by hand or written later, else the pick's winner
  const workRows = cues.filter((c) => c.role === 'work');
  const workCueOn = (
    day: string,
  ): { cueId: string; decidedOn: string } | null => {
    const written = workRows.filter((c) => c.decidedOn < day).at(-1);
    const picked =
      pickVerdict.status === 'picked' &&
      pickDecidedOn !== null &&
      pickDecidedOn < day
        ? {
            cueId: pickCues[pickVerdict.cue]?.id ?? '',
            decidedOn: pickDecidedOn,
          }
        : null;
    if (written && (!picked || written.decidedOn >= picked.decidedOn)) {
      return { cueId: written.id, decidedOn: written.decidedOn };
    }
    return picked;
  };

  const step1Blocks: Step1Block[] = [];
  let step1Gains: number[] = [];
  let step1Cue: string | null = null;
  let step1PassedOn: string | null = null;
  let failedCues = 0;
  // a cue whose block has been judged gets no second block
  const judgedCues = new Set<string>();

  const step2Blocks: Step2Block[] = [];
  let step2Gains: number[] = [];
  let step2PassedOn: string | null = null;

  const looks: Step3Look[] = [];
  let step3PassedOn: string | null = null;
  const morningGains: number[] = [];
  const readings: DayReading[] = focus.baselineMornings.map((m, i) => ({
    dose: 0,
    value: -gain(m),
    balls: focus.baselineBalls[i],
  }));

  // what the golfer is asked for, and the day it was asked: a cue written
  // or chosen that day or later answers it
  let need: { need: FocusNeed; on: string } | null = null;
  let parked: string | null = null;

  // practice days worked before each day: the curve's dose (§12 d)
  let worked = 0;
  for (const d of days) {
    if (parked) break;
    // a morning counts once whole (ball 1 of the first work visit in), or
    // once its day is past: no verdict moves part way through a morning
    // (the first work visit's first ball ends it too, whole or not; with no
    // check today there is no morning to wait for once the work starts)
    const morningWhole =
      d.day < today ||
      (d.morning ? d.morning.complete || d.morning.closed : d.work.length > 0);
    if (d.morning && morningWhole) {
      const score = morningScore(
        'average',
        d.morning.values,
        d.morning.ballsHit,
      );
      if (score) {
        morningGains.push(gain(score.value));
        readings.push({
          dose: worked,
          value: -gain(score.value),
          balls: score.balls,
        });
      }
    }
    // step 3, at the weekly looks, from every morning since the focus began;
    // judged on the morning, before the day's work: a step-3 pass confirms
    // the change whatever steps 1 and 2 say (§12, the four steps, 4)
    if (step3PassedOn === null && isWeeklyLook(d.index) && morningWhole) {
      const verdict = judgeStep3(morningGains, baselineGains, agreed);
      looks.push({ day: d.day, index: d.index, verdict });
      if (verdict.status === 'passed') step3PassedOn = d.day;
    }
    const workCue = workCueOn(d.day);
    for (const v of d.work) {
      const usable = inHead(v);
      // step 2 counts first balls hit after step 1 passed
      const step1DoneBefore = step1PassedOn !== null;
      // the quick cue pick: each cue's first 12 cued balls
      if (
        v.cueId !== null &&
        pickVisits.has(v.cueId) &&
        pickVerdict.status === 'running' &&
        usable
      ) {
        const room = CUE_PICK_BALLS - pickCount(v.cueId);
        const balls = v.cued.slice(0, Math.max(0, room)).map(gain);
        if (balls.length > 0) pickVisits.get(v.cueId)?.push(balls);
        if (
          pickCues.length === 2 &&
          pickCues.every((c) => pickCount(c.id) >= CUE_PICK_BALLS)
        ) {
          pickVerdict = judgeCuePick(
            [
              pickVisits.get(pickCues[0].id) ?? [],
              pickVisits.get(pickCues[1].id) ?? [],
            ],
            agreed,
            wobble,
          );
          pickDecidedOn = d.day;
          if (pickVerdict.status === 'your-choice') {
            need = {
              need: { kind: 'choose-cue', chance: pickVerdict.chance },
              on: d.day,
            };
          }
        }
      }
      // step 1: the next 24 cued balls with the work cue
      if (
        workCue &&
        v.cueId === workCue.cueId &&
        usable &&
        !judgedCues.has(workCue.cueId)
      ) {
        if (step1Cue !== workCue.cueId) {
          step1Cue = workCue.cueId;
          step1Gains = [];
        }
        step1Gains.push(...v.cued.map(gain));
        if (step1Gains.length >= STEP1_BALLS) {
          const verdict = judgeStep1(step1Gains, agreed);
          if (verdict.status !== 'running') {
            step1Blocks.push({ cueId: workCue.cueId, day: d.day, verdict });
            judgedCues.add(workCue.cueId);
            step1Gains = [];
            if (verdict.status === 'passed') {
              step1PassedOn ??= d.day;
              if (verdict.tooFar)
                need = { need: { kind: 'tone-down' }, on: d.day };
            } else {
              // a failed block asks for a new cue; two failures park the
              // move only while nothing has passed (a step-3 pass confirms
              // the change whatever steps 1 and 2 say, §12)
              if (step1PassedOn === null && step3PassedOn === null)
                failedCues += 1;
              if (failedCues >= 2) {
                parked = 'Two cues failed step 1: the move is parked.';
              } else {
                need = {
                  need: { kind: 'new-cue', more: verdict.fellShort },
                  on: d.day,
                };
              }
            }
          }
        }
      }
      // step 2: once step 1 has passed, the next 10 first balls of work
      // visits 2 and 3
      if (
        step1DoneBefore &&
        step2PassedOn === null &&
        (v.work === 2 || v.work === 3) &&
        v.firstBall !== null
      ) {
        step2Gains.push(gain(v.firstBall));
        if (step2Gains.length >= STEP2_BALLS) {
          const verdict = judgeStep2(step2Gains, agreed);
          if (verdict.status !== 'running') {
            step2Blocks.push({ day: d.day, verdict });
            step2Gains = [];
            if (verdict.status === 'passed') step2PassedOn = d.day;
          }
        }
      }
    }
    if (d.work.length > 0) worked += 1;
  }

  // days worked so far: today counts once its first work visit is in
  const dose = worked;
  const grid = posteriorGrid('average', readings);
  const workCue = workCueOn('9999-12-31');
  const cueToday = workCueOn(today);
  return {
    scale,
    agreed,
    pick: {
      counted: pickCues.map((c) => ({ cueId: c.id, balls: pickCount(c.id) })),
      verdict: pickVerdict,
      decidedOn: pickDecidedOn,
    },
    workCue,
    cueToday,
    step1: {
      blocks: step1Blocks,
      counted: step1Gains.length,
      passedOn: step1PassedOn,
    },
    step2: {
      blocks: step2Blocks,
      counted: step2Gains.length,
      passedOn: step2PassedOn,
    },
    step3: { looks, passedOn: step3PassedOn, mornings: morningGains.length },
    learning: {
      halfway: halfwayRange80(grid),
      shareNext10: expectedShareInNext(grid, dose),
      gainSoFar: grid.reduce(
        (acc, p) => acc + p.chance * p.gain * learnedFraction(dose, p.halfway),
        0,
      ),
      dose,
    },
    // a cue written or chosen on or after the day it was asked answers it
    need:
      need !== null && !workRows.some((c) => c.decidedOn >= (need?.on ?? ''))
        ? need.need
        : null,
    parked,
  };
}
