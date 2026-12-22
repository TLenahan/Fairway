import {
  ClubBalls,
  Finish,
  finishOf,
  focusBaseline,
  Fly,
  launchesNow,
  Lesson,
  LessonDirection,
  lessonTarget,
  lessonWindow,
  MissNumber,
  MISS_NUMBERS,
  missVariants,
  morningBallsOf,
  morningsOf,
  MOVES,
  movesForMiss,
  MPH_PER_MS,
  orderMisses,
  priceMiss,
  RankedMiss,
  Rng,
  SkillKind,
  STRAP_ON_DAYS,
  StrapOnVerdict,
  TRAINING_DEFAULTS,
  TrainingSettings,
  whatIfLaunches,
} from '@golf/training';
import {
  Club,
  DataStore,
  Focus,
  LaunchConditions,
  Move,
  practiceDayOf,
  Session,
  ShotRecord,
  TargetFrom,
} from '@golf/types';
import { mean } from '@golf/insights';

import { LessonWaiting, StrokesWire } from './shared/protocol';
import { STRAP_ON_FROM, strapOnState } from './strap-on';
import { resolvePlanClubs } from './training-day';

/** A cue is a few words you can hum (§3). */
export const CUE_MAX_CHARS = 40;
/** Flights flown between yields to the event loop: about 50 ms of work. */
const FLIGHTS_PER_SLICE = 10;

/** A coach's lesson as entered, its amount in shown units. */
export interface LessonInput {
  /** YYYY-MM-DD */
  date: string;
  direction: LessonDirection;
  amount: number | null;
  rebuild: boolean;
}

export interface StartFocus {
  clubId: string;
  /** the ranked miss it works on, from the 7-iron or driver list */
  missId: string;
  move: Move;
  /** the coach's lesson behind it; null takes the good balls' target */
  lesson: LessonInput | null;
  /** the two cues for the quick pick */
  cues: [string, string];
}

/** A lesson pick waiting for its 10 mornings after the lesson (§12). */
interface PendingLesson {
  input: StartFocus;
  role: ClubBalls['role'];
  number: MissNumber;
  kind: SkillKind;
}

/** The lesson pick waiting for its mornings, kept by this name. */
export const PENDING_LESSON = 'pendingLesson';

/** The calendar day after a practice day, YYYY-MM-DD. */
export function dayAfter(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(y, m - 1, d + 1);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`;
}

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

/**
 * Choosing the next focus (training design §3 and §12): once the baseline
 * days are done and no focus is at work, the main clubs' misses ranked from
 * their last 10 mornings, the moves your own balls back, and starting one
 * from tomorrow with its baseline stored. The ranking flies every ball as
 * hit and as each what-if, so it runs in the background, a slice at a time,
 * and only when a check has ended since; `onChange` pushes the result.
 */
export class FocusPick {
  private ranked: RankedMiss[] | null = null;
  private daysPlayed = 0;
  /** the open focus; it may still be waiting for its first day */
  private focus: Focus | null = null;
  private key = '';
  /** a lesson pick waiting, for what, and how many days more */
  private pending: LessonWaiting | null = null;
  /** the strap-on test: wrist moves wait for it to pass (§12) */
  private strapOn: StrapOnVerdict = { status: 'running', counted: 0 };
  private computing: Promise<void> = Promise.resolve();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly data: DataStore,
    private readonly clubs: readonly Club[],
    private readonly fly: Fly,
    private readonly onChange: () => void = () => undefined,
    private readonly now: () => number = Date.now,
    private readonly rng: Rng = Math.random,
    private readonly settings: TrainingSettings = TRAINING_DEFAULTS,
  ) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** A focus chosen today starts tomorrow: until then its reasons show. */
  private waiting(): boolean {
    return (
      this.focus !== null && this.focus.startedDay > practiceDayOf(this.now())
    );
  }

  private roles(): { clubId: string; role: ClubBalls['role'] }[] {
    const main = resolvePlanClubs(this.clubs, this.settings);
    return [
      ...(main.iron ? [{ clubId: main.iron, role: 'approach' as const }] : []),
      ...(main.driver ? [{ clubId: main.driver, role: 'tee' as const }] : []),
    ];
  }

  /** Visit sessions and the shots of their checks and work visits. */
  private async visits(): Promise<{
    sessions: Session[];
    shots: Map<string, ShotRecord[]>;
  }> {
    const sessions = (await this.data.listSessions()).filter(
      (s) => s.visitKind !== null,
    );
    const shots = new Map<string, ShotRecord[]>();
    for (const s of sessions)
      if (s.visitKind === 'check' || s.visitKind === 'work')
        shots.set(s.id, await this.data.listShots(s.id));
    return { sessions, shots };
  }

  /** Wait for a ranking under way (tests and the first push). */
  settled(): Promise<void> {
    return this.computing;
  }

  refresh(): Promise<void> {
    return this.serial(async () => {
      this.focus =
        (await this.data.listFocuses()).find((f) => f.endedAt === null) ?? null;
      await this.startPending();
      // a focus at work: no ranking. One waiting for tomorrow keeps the
      // ranking it was chosen from, so its reasons stay as they were
      if (this.focus && this.waiting() && this.ranked) return;
      if (this.focus && !this.waiting()) {
        this.ranked = null;
        this.key = '';
        return;
      }
      const { sessions, shots } = await this.visits();
      this.strapOn = await this.strapOnOf(sessions, shots);
      this.daysPlayed = new Set(
        sessions.map((s) => practiceDayOf(s.startedAt)),
      ).size;
      if (this.daysPlayed < this.settings.baselineDays) {
        this.ranked = null;
        this.key = '';
        return;
      }
      // the same mornings the focus's baseline is stored from; a check still
      // under way changes nothing until it ends
      const clubs: ClubBalls[] = this.roles().map((r) => ({
        ...r,
        mornings: morningBallsOf(
          r.clubId,
          sessions.filter((s) => s.endedAt !== null),
          shots,
        )
          .slice(-this.settings.baselineDays)
          .map((m) => m.balls),
      }));
      const key = clubs
        .map((c) =>
          c.mornings
            .flat()
            .map((b) => b.id)
            .join(','),
        )
        .join('|');
      if (key === this.key) return;
      this.key = key;
      // the old ranking is of other mornings: nothing to pick from meanwhile
      this.ranked = null;
      this.computing = this.rank(clubs, key).catch((err: unknown) => {
        console.error('[focus] ranking failed', err);
        // tried again on the next refresh
        if (this.key === key) this.key = '';
      });
    });
  }

  private async flyAll(
    club: ClubBalls,
    launches: readonly LaunchConditions[],
  ): Promise<Finish[]> {
    const out: Finish[] = [];
    for (const [i, l] of launches.entries()) {
      if (i > 0 && i % FLIGHTS_PER_SLICE === 0) await yieldToLoop();
      out.push(finishOf(this.fly(l), club.role));
    }
    return out;
  }

  private async rank(clubs: ClubBalls[], key: string): Promise<void> {
    const now = new Map<ClubBalls, Finish[]>();
    for (const c of clubs) {
      now.set(c, await this.flyAll(c, launchesNow(c)));
      if (this.key !== key) return;
    }
    const priced: RankedMiss[] = [];
    for (const v of missVariants(clubs)) {
      const whatIf = await this.flyAll(v.club, whatIfLaunches(v));
      const miss = priceMiss(v, now.get(v.club) ?? [], whatIf, this.rng);
      if (miss) priced.push(miss);
      if (this.key !== key) return;
    }
    this.ranked = orderMisses(priced);
    this.onChange();
  }

  /**
   * Start a focus from tomorrow. Without a lesson its baseline is the club's
   * last 10 mornings and its target the good balls'. A lesson's pick keeps
   * its baseline to one side of the lesson, and waits when that needs
   * mornings after it (§12, The first focus and the coach lesson).
   */
  start(input: StartFocus): Promise<string | null> {
    return this.serial(async () => {
      if ((await this.data.listFocuses()).some((f) => f.endedAt === null))
        return 'A focus is already open: one change at a time.';
      if (this.daysPlayed < this.settings.baselineDays)
        return 'A focus starts after the 10 baseline days.';
      const cues = input.cues.map((c) => c.trim());
      if (cues.some((c) => c === '' || c.length > CUE_MAX_CHARS))
        return `Two cues, each a few words (up to ${CUE_MAX_CHARS} letters).`;
      const miss = this.ranked?.find(
        (m) => m.id === input.missId && m.clubId === input.clubId,
      );
      if (!miss) return 'Pick a miss from the 7-iron or driver list.';
      if (
        input.lesson === null &&
        !miss.moves.some((m) => m.move === input.move)
      )
        return 'Your balls don’t back that move: enter it from your coach’s lesson.';
      if (
        input.lesson !== null &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(input.lesson.date) ||
          input.lesson.date > practiceDayOf(this.now()) ||
          (input.lesson.amount !== null &&
            !(Number.isFinite(input.lesson.amount) && input.lesson.amount > 0)))
      )
        return 'The lesson needs its date (not in the future) and, if the coach gave one, an amount above zero.';
      return this.create({
        input: { ...input, cues: [cues[0], cues[1]] },
        role: miss.role,
        number: miss.number,
        kind: miss.kind,
      });
    });
  }

  /** A waiting lesson pick starts once its mornings are in. */
  private async startPending(): Promise<void> {
    this.pending = null;
    const kept = await this.data.getChoice(PENDING_LESSON);
    if (!kept) return;
    if (this.focus) {
      await this.data.setChoice(PENDING_LESSON, '');
      return;
    }
    const pick = JSON.parse(kept) as PendingLesson;
    await this.create(pick);
  }

  private async strapOnOf(
    sessions: readonly Session[],
    shots: ReadonlyMap<string, ShotRecord[]>,
  ): Promise<StrapOnVerdict> {
    const state = await strapOnState(
      sessions,
      async (id) => shots.get(id) ?? [],
      await this.data.getChoice(STRAP_ON_FROM),
      practiceDayOf(this.now()),
    );
    return state.verdict;
  }

  private async create(pick: PendingLesson): Promise<string | null> {
    const { input } = pick;
    const { sessions, shots } = await this.visits();
    const lesson = input.lesson;
    // a wrist move waits for the strap-on test, and is out while it fails
    if (input.move === 'leadWrist') {
      this.strapOn = await this.strapOnOf(sessions, shots);
      if (this.strapOn.status === 'failed')
        return 'Your wrist reading jumps when the sensor goes back on, by a spread or more: a wrist move can’t be a focus yet.';
      if (this.strapOn.status === 'running') {
        if (!lesson)
          return `A wrist move waits for the strap-on test: ${this.strapOn.counted} of ${STRAP_ON_DAYS} days so far.`;
        await this.data.setChoice(PENDING_LESSON, JSON.stringify(pick));
        this.pending = {
          date: lesson.date,
          needed: STRAP_ON_DAYS - this.strapOn.counted,
          waitingFor: 'strap-on',
        };
        return null;
      }
    }
    const all = morningsOf(input.clubId, input.move, sessions, shots);
    const window = lesson
      ? lessonWindow(all, lesson.date, true)
      : { side: 'usual' as const, mornings: all };
    if (window.side === 'wait') {
      await this.data.setChoice(PENDING_LESSON, JSON.stringify(pick));
      this.pending = {
        date: lesson?.date ?? '',
        needed: window.needed,
        waitingFor: 'mornings',
      };
      return null;
    }
    const baseline = focusBaseline(
      window.mornings.map((m) => m.morning),
      // a lesson's mornings before it count with their real count, 5 to 9
      lesson
        ? Math.min(this.settings.baselineDays, window.mornings.length)
        : this.settings.baselineDays,
    );
    if (!baseline)
      return 'Not enough mornings with that number yet: 10 are needed.';
    // the good balls of the stored baseline's own mornings
    const days = new Set(window.mornings.map((m) => m.day));
    const club: ClubBalls = {
      clubId: input.clubId,
      role: pick.role,
      mornings: morningBallsOf(input.clubId, sessions, shots)
        .filter((m) => days.has(m.day))
        .map((m) => m.balls),
    };
    const good =
      movesForMiss(club, pick.number, pick.kind).find(
        (o) => o.move === input.move,
      )?.target ?? null;
    let target: number;
    let targetFrom: TargetFrom;
    if (lesson) {
      const coach: Lesson = {
        ...lesson,
        amount:
          lesson.amount === null ? null : MOVES[input.move].raw(lesson.amount),
      };
      const set = lessonTarget(
        mean(baseline.mornings),
        baseline.spread,
        coach,
        good,
      );
      target = set.target;
      targetFrom = set.from;
    } else {
      if (good === null)
        return 'Your balls don’t back that move: enter it from your coach’s lesson.';
      target = good;
      targetFrom = 'good-balls';
    }
    const focus = await this.data.createFocus({
      clubId: input.clubId,
      move: input.move,
      miss: input.missId,
      target,
      targetFrom,
      rebuild: lesson?.rebuild ?? false,
      lessonDate: lesson?.date ?? null,
      baselineMornings: baseline.mornings,
      baselineBalls: baseline.balls,
      baselineSpread: baseline.spread,
      startedDay: dayAfter(practiceDayOf(this.now())),
    });
    for (const text of input.cues)
      await this.data.createCue({
        focusId: focus.id,
        text,
        role: 'pick',
        decidedOn: focus.startedDay,
        reason: 'quick cue pick',
      });
    if (lesson) await this.data.setChoice(PENDING_LESSON, '');
    this.focus = focus;
    return null;
  }

  wire(): StrokesWire | null {
    if (this.focus && !this.waiting()) return null;
    const wristAllowed = (o: { move: Move }): boolean =>
      o.move !== 'leadWrist' || this.strapOn.status === 'passed';
    const name = (id: string): string =>
      this.clubs.find((c) => c.id === id)?.name ?? '';
    const misses = (this.ranked ?? []).map((m) => {
      const info = MISS_NUMBERS[m.number];
      return {
        id: m.id,
        clubId: m.clubId,
        clubName: name(m.clubId),
        label: `${name(m.clubId)} ${info.label}`,
        kind: m.kind,
        // ball speed in mph, like every speed on screen
        now: info.unit === 'm/s' ? m.now * MPH_PER_MS : m.now,
        unit: info.unit === 'm/s' ? 'mph' : info.unit,
        cost: m.cost,
        costRange: m.costRange,
        share: m.share,
        value: m.value,
        balls: m.balls,
        // a wrist move is offered once the strap-on test passes
        moves: m.moves.filter(wristAllowed).map((o) => {
          const mv = MOVES[o.move];
          return {
            move: o.move,
            label: mv.label,
            unit: mv.unit,
            baseline: mv.shown(o.baseline),
            target: mv.shown(o.target),
            spread: Math.abs(
              mv.shown(o.baseline + o.spread) - mv.shown(o.baseline),
            ),
          };
        }),
      };
    });
    return {
      daysLeft: Math.max(0, this.settings.baselineDays - this.daysPlayed),
      ranking: this.ranked !== null,
      misses,
      chosen: this.focus
        ? {
            clubId: this.focus.clubId,
            missId: this.focus.miss,
            move: this.focus.move,
            startedDay: this.focus.startedDay,
          }
        : null,
      allMoves: (Object.keys(MOVES) as Move[])
        .filter(
          (move) => move !== 'leadWrist' || this.strapOn.status !== 'failed',
        )
        .map((move) => ({
          move,
          label: MOVES[move].label,
          unit: MOVES[move].unit,
        })),
      cueMaxChars: CUE_MAX_CHARS,
      lessonWaiting: this.pending,
    };
  }
}
