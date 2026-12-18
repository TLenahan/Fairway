import {
  ClubBalls,
  focusBaseline,
  Fly,
  MISS_NUMBERS,
  morningsOf,
  MOVES,
  rankMisses,
  RankedMiss,
  Rng,
  TRAINING_DEFAULTS,
  TrainingSettings,
} from '@golf/training';
import {
  Club,
  DataStore,
  Move,
  practiceDayOf,
  Session,
  ShotRecord,
} from '@golf/types';

import { StrokesWire } from './shared/protocol';
import { resolvePlanClubs } from './training-day';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A cue is a few words you can hum (§3). */
export const CUE_MAX_CHARS = 40;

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

/**
 * Choosing the next focus (training design §3 and §12): once the baseline
 * days are done and no focus is open, the main clubs' misses ranked from
 * their check balls, the moves your own balls back, and starting one from
 * tomorrow with its baseline stored. One change at a time, like the wedge
 * game: a double tap writes once.
 */
export class FocusPick {
  private ranked: RankedMiss[] | null = null;
  private daysPlayed = 0;
  private open = false;
  // the ranking flies every ball again: worked out only when the checks change
  private key = '';
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly data: DataStore,
    private readonly clubs: readonly Club[],
    private readonly fly: Fly,
    private readonly now: () => number = Date.now,
    private readonly rng: Rng = Math.random,
    private readonly settings: TrainingSettings = TRAINING_DEFAULTS,
  ) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private roles(): { clubId: string; role: ClubBalls['role'] }[] {
    const main = resolvePlanClubs(this.clubs, this.settings);
    return [
      ...(main.iron ? [{ clubId: main.iron, role: 'approach' as const }] : []),
      ...(main.driver ? [{ clubId: main.driver, role: 'tee' as const }] : []),
    ];
  }

  /** A club's check visits on its last 10 practice days with one. */
  private checksOf(sessions: readonly Session[], clubId: string): Session[] {
    const checks = sessions.filter(
      (s) => s.visitKind === 'check' && s.focusClubId === clubId,
    );
    const days = [...new Set(checks.map((s) => practiceDayOf(s.startedAt)))]
      .sort()
      .slice(-this.settings.baselineDays);
    return checks.filter((s) => days.includes(practiceDayOf(s.startedAt)));
  }

  refresh(): Promise<void> {
    return this.serial(async () => {
      this.open = (await this.data.listFocuses()).some(
        (f) => f.endedAt === null,
      );
      const sessions = (await this.data.listSessions()).filter(
        (s) => s.visitKind !== null,
      );
      this.daysPlayed = new Set(
        sessions.map((s) => practiceDayOf(s.startedAt)),
      ).size;
      if (this.open || this.daysPlayed < this.settings.baselineDays) {
        this.ranked = null;
        this.key = '';
        return;
      }
      const roles = this.roles();
      const checks = roles.map((r) => this.checksOf(sessions, r.clubId));
      const key = checks
        .flat()
        .map((s) => `${s.id}:${s.endedAt ?? 'open'}`)
        .join(',');
      if (key === this.key && this.ranked) return;
      const clubs: ClubBalls[] = [];
      for (const [i, r] of roles.entries()) {
        const balls: ShotRecord[] = [];
        for (const s of checks[i])
          for (const b of await this.data.listShots(s.id))
            if (!b.discarded && b.testBall && b.clubId === r.clubId)
              balls.push(b);
        clubs.push({ ...r, balls });
      }
      this.ranked = rankMisses(clubs, this.fly, this.rng);
      this.key = key;
    });
  }

  /** Start a focus from tomorrow, its baseline the club's last 10 mornings. */
  start(input: StartFocus): Promise<string | null> {
    return this.serial(async () => {
      if ((await this.data.listFocuses()).some((f) => f.endedAt === null))
        return 'A focus is already open: one change at a time.';
      const cues = input.cues.map((c) => c.trim());
      if (cues.some((c) => c === '' || c.length > CUE_MAX_CHARS))
        return `Two cues, each a few words (up to ${CUE_MAX_CHARS} letters).`;
      const miss = this.ranked?.find(
        (m) => m.id === input.missId && m.clubId === input.clubId,
      );
      const offer = miss?.moves.find((m) => m.move === input.move);
      const move = MOVES[input.move];
      const target =
        input.target !== null ? move.raw(input.target) : offer?.target;
      if (target === undefined)
        return 'Your balls don’t back that move: set its target with your coach.';
      const sessions = await this.data.listSessions();
      const checks = sessions.filter(
        (s) => s.visitKind === 'check' && s.focusClubId === input.clubId,
      );
      const shots = new Map<string, ShotRecord[]>();
      for (const s of [
        ...checks,
        ...sessions.filter((s) => s.visitKind === 'work'),
      ])
        shots.set(s.id, await this.data.listShots(s.id));
      const mornings = morningsOf(
        input.clubId,
        input.move,
        sessions.filter((s) => s.visitKind !== null),
        shots,
      ).map((m) => m.morning);
      const baseline = focusBaseline(mornings);
      if (!baseline)
        return 'Not enough mornings with that number yet: 10 are needed.';
      const focus = await this.data.createFocus({
        clubId: input.clubId,
        move: input.move,
        miss: miss?.id ?? null,
        target,
        targetFrom:
          input.target !== null || offer === undefined ? 'coach' : 'good-balls',
        baselineMornings: baseline.mornings,
        baselineBalls: baseline.balls,
        baselineSpread: baseline.spread,
        startedDay: practiceDayOf(this.now() + DAY_MS),
      });
      for (const text of cues)
        await this.data.createCue({
          focusId: focus.id,
          text,
          role: 'pick',
          decidedOn: focus.startedDay,
          reason: 'quick cue pick',
        });
      this.open = true;
      this.ranked = null;
      this.key = '';
      return null;
    });
  }

  wire(): StrokesWire | null {
    if (this.open) return null;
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
      misses,
      allMoves: (Object.keys(MOVES) as Move[]).map((move) => ({
        move,
        label: MOVES[move].label,
        unit: MOVES[move].unit,
      })),
      cueMaxChars: CUE_MAX_CHARS,
    };
  }
}
