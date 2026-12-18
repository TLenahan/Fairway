import {
  ClubBalls,
  Finish,
  finishOf,
  focusBaseline,
  Fly,
  launchesNow,
  MISS_NUMBERS,
  missVariants,
  morningBallsOf,
  morningsOf,
  MOVES,
  MPH_PER_MS,
  orderMisses,
  priceMiss,
  RankedMiss,
  Rng,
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
} from '@golf/types';

import { StrokesWire } from './shared/protocol';
import { resolvePlanClubs } from './training-day';

/** A cue is a few words you can hum (§3). */
export const CUE_MAX_CHARS = 40;
/** Flights flown between yields to the event loop: about 50 ms of work. */
const FLIGHTS_PER_SLICE = 10;

export interface StartFocus {
  clubId: string;
  /** the ranked miss it works on; null for one set by hand */
  missId: string | null;
  move: Move;
  /** a coach-set target in shown units; null takes the good balls' */
  target: number | null;
  /** the two cues for the quick pick */
  cues: [string, string];
}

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
      // a focus at work: no ranking. One waiting for tomorrow keeps the
      // ranking it was chosen from, so its reasons stay as they were
      if (this.focus && this.waiting() && this.ranked) return;
      if (this.focus && !this.waiting()) {
        this.ranked = null;
        this.key = '';
        return;
      }
      const { sessions, shots } = await this.visits();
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

  /** Start a focus from tomorrow, its baseline the club's last 10 mornings. */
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
      if (input.target === null && !miss)
        return 'Pick a miss from the ranking, or set the target with your coach.';
      const offer = miss?.moves.find((m) => m.move === input.move);
      const target =
        input.target !== null
          ? MOVES[input.move].raw(input.target)
          : offer?.target;
      if (target === undefined)
        return 'Your balls don’t back that move: set its target with your coach.';
      const { sessions, shots } = await this.visits();
      const baseline = focusBaseline(
        morningsOf(input.clubId, input.move, sessions, shots).map(
          (m) => m.morning,
        ),
      );
      if (!baseline)
        return 'Not enough mornings with that number yet: 10 are needed.';
      const focus = await this.data.createFocus({
        clubId: input.clubId,
        move: input.move,
        miss: miss?.id ?? null,
        target,
        targetFrom: input.target !== null ? 'coach' : 'good-balls',
        baselineMornings: baseline.mornings,
        baselineBalls: baseline.balls,
        baselineSpread: baseline.spread,
        startedDay: dayAfter(practiceDayOf(this.now())),
      });
      for (const text of cues)
        await this.data.createCue({
          focusId: focus.id,
          text,
          role: 'pick',
          decidedOn: focus.startedDay,
          reason: 'quick cue pick',
        });
      this.focus = focus;
      return null;
    });
  }

  wire(): StrokesWire | null {
    if (this.focus && !this.waiting()) return null;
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
        moves: m.moves.map((o) => {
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
      allMoves: (Object.keys(MOVES) as Move[]).map((move) => ({
        move,
        label: MOVES[move].label,
        unit: MOVES[move].unit,
      })),
      cueMaxChars: CUE_MAX_CHARS,
    };
  }
}
