import {
  ballLimit,
  freeVisitBalls,
  planDay,
  PlanClubs,
  PlanFocus,
  programDayOf,
  TRAINING_DEFAULTS,
  TrainingSettings,
  warmUpCurve,
  WarmUpOptions,
  WarmUpVisit,
} from '@golf/training';
import {
  Club,
  DataStore,
  practiceDayOf,
  Session,
  ShotRecord,
} from '@golf/types';

import {
  PlannedVisitWire,
  TrainingDayWire,
  VisitStatus,
  WarmUpMeasure,
  WarmUpWire,
  WedgeGameWire,
} from './shared/protocol';

const DAY_MS = 86_400_000;

/** Find the plan's clubs in the bag by name; archived clubs don't count. */
export function resolvePlanClubs(
  clubs: readonly Club[],
  settings: TrainingSettings = TRAINING_DEFAULTS,
): PlanClubs {
  const byName = (name: string): string | null =>
    clubs.find(
      (c) => !c.archived && c.name.toLowerCase() === name.toLowerCase(),
    )?.id ?? null;
  return {
    iron: byName(settings.mainClubs[0]),
    driver: byName(settings.mainClubs[1]),
    third: settings.thirdClubs
      .map(byName)
      .filter((id): id is string => id !== null),
  };
}

const MEASURES: {
  measure: WarmUpMeasure;
  label: string;
  kind: WarmUpOptions['kind'];
  read: (shot: ShotRecord) => number | null;
}[] = [
  {
    measure: 'clubSpeed',
    label: 'Club speed',
    kind: { level: 'higher' },
    read: (s) => s.measured.club.speedMs,
  },
  {
    measure: 'ballSpeed',
    label: 'Ball speed',
    kind: { level: 'higher' },
    read: (s) => s.measured.ball.speedMs,
  },
  {
    measure: 'smash',
    label: 'Smash',
    kind: { level: 'higher' },
    read: (s) => s.measured.smashFactor,
  },
  {
    measure: 'startLine',
    label: 'Start line',
    kind: 'scatter',
    read: (s) => s.measured.ball.launchDirectionDeg,
  },
];

/** One check visit's readings of a number in ball order (null where a ball had none). */
function visitReadings(
  shots: readonly ShotRecord[],
  read: (shot: ShotRecord) => number | null,
): (number | null)[] {
  const byBall = new Map(
    shots
      .filter((s) => !s.discarded && s.visitBall !== null)
      .map((s) => [s.visitBall ?? 0, read(s)]),
  );
  const balls = Math.max(0, ...byBall.keys());
  return Array.from({ length: balls }, (_, i) => byBall.get(i + 1) ?? null);
}

const ballsIn = (shots: readonly ShotRecord[]): number =>
  shots.filter((s) => !s.discarded).length;

/**
 * Today's plan, worked out from the history: which practice day this is,
 * which visits are done, when the next may start, the ball limit, and the
 * warm-up estimate once the baseline is done. Recomputed by `refresh` when a
 * session starts or ends or the day ends; read with `wire`.
 */
export class TrainingDay {
  private current: TrainingDayWire | null = null;
  // refreshes can overlap (a visit's last ball changes the count and ends
  // it): only the latest started may land
  private generation = 0;
  // balls on past days and each session's balls once it has ended don't change
  private readonly endedBalls = new Map<string, number>();
  private warmUpCache: { key: string; value: WarmUpWire[] } | null = null;

  constructor(
    private readonly data: DataStore,
    private readonly clubs: readonly Club[],
    private readonly now: () => number = Date.now,
    private readonly settings: TrainingSettings = TRAINING_DEFAULTS,
  ) {}

  wire(): TrainingDayWire | null {
    return this.current;
  }

  /** The planned visit with this index, as it would be started now. */
  visit(index: number): PlannedVisitWire | null {
    return this.current?.visits.find((v) => v.index === index) ?? null;
  }

  /** `wedge`: the wedge game as it stands, for its two visits */
  async refresh(
    dayEndedAt: number | null,
    wedge: WedgeGameWire | null = null,
    focus: PlanFocus | null = null,
  ): Promise<TrainingDayWire> {
    this.generation += 1;
    const generation = this.generation;
    const now = this.now();
    const today = practiceDayOf(now);
    const sessions = await this.data.listSessions();
    const planned = sessions.filter((s) => s.visitKind !== null);
    const plannedDays = planned.map((s) => practiceDayOf(s.startedAt));
    const day = programDayOf(today, plannedDays);
    const clubs = resolvePlanClubs(this.clubs, this.settings);
    const plan = planDay(day, clubs, this.settings, focus);
    // the wedge game sets its visits' balls: test balls only when there is
    // a target from the last practice day to test
    const wedgeNote = wedge
      ? wedge.notReady
      : 'The wedge game is still loading.';
    const shaped = plan.visits.map((v) => {
      if (v.kind !== 'wedge-game') return { ...v, note: null };
      const slot = plan.visits
        .filter((x) => x.kind === 'wedge-game')
        .findIndex((x) => x.index === v.index);
      const ws = wedge?.slots[slot];
      return ws
        ? {
            ...v,
            balls: ws.balls,
            testBalls: Array.from({ length: ws.testBalls }, (_, i) => i + 1),
            note: wedgeNote,
          }
        : { ...v, note: wedgeNote };
    });

    const counts = await this.ballsBySession(sessions, now);
    const todays = planned.filter((s) => practiceDayOf(s.startedAt) === today);
    // a visit is done once its balls are hit; one ended early can be hit again
    const full = (s: Session): boolean => {
      const v = shaped.find((x) => x.index === s.visitIndex);
      return !v || v.balls === null || (counts.get(s.id) ?? 0) >= v.balls;
    };
    // a wedge visit is done once today's target for it has its practice
    // balls, however many sessions that took
    const wedgeIndexes = shaped
      .filter((v) => v.kind === 'wedge-game')
      .map((v) => v.index);
    const done = new Set([
      ...todays
        .filter(
          (s) =>
            s.endedAt !== null &&
            s.visitIndex !== null &&
            !wedgeIndexes.includes(s.visitIndex) &&
            full(s),
        )
        .map((s) => s.visitIndex),
      ...wedgeIndexes.filter((_, i) => wedge?.slots[i]?.done === true),
    ]);
    const open = todays.find((s) => s.endedAt === null)?.visitIndex ?? null;
    const nextIndex =
      shaped.find(
        (v) =>
          v.note === null &&
          v.kind !== 'free' &&
          !done.has(v.index) &&
          v.index !== open,
      )?.index ??
      shaped.find((v) => v.kind === 'free')?.index ??
      null;
    const status = (index: number, waiting: boolean): VisitStatus => {
      if (index === open) return 'now';
      if (done.has(index)) return 'done';
      if (waiting) return 'waiting';
      if (index === nextIndex) return 'next';
      return 'later';
    };
    const nameOf = (id: string | null): string | null =>
      id === null ? null : (this.clubs.find((c) => c.id === id)?.name ?? null);
    const visits: PlannedVisitWire[] = shaped.map((v) => ({
      ...v,
      clubName: nameOf(v.clubId),
      status: status(v.index, v.note !== null),
    }));

    const lastEnd = Math.max(0, ...todays.map((s) => s.endedAt ?? 0));
    const nextFrom =
      lastEnd > 0 ? lastEnd + this.settings.visitGapMin * 60_000 : null;

    const perDay = new Map<string, number>();
    for (const s of sessions) {
      const d = practiceDayOf(s.startedAt);
      perDay.set(d, (perDay.get(d) ?? 0) + (counts.get(s.id) ?? 0));
    }
    const ballsToday = perDay.get(today) ?? 0;
    perDay.delete(today);
    const recent = [...perDay.values()];
    const limit = ballLimit(recent, this.settings);
    // the balls today's unfinished planned visits still need, held back from
    // the free visit so a planned visit is never cut
    const hitFor = (index: number): number =>
      todays
        .filter((s) => s.visitIndex === index)
        .reduce((n, s) => n + (counts.get(s.id) ?? 0), 0);
    const plannedLeft = visits
      .filter((v) => v.kind !== 'free' && v.status !== 'done')
      .reduce((n, v) => n + Math.max(0, (v.balls ?? 0) - hitFor(v.index)), 0);

    const baselineDaysDone =
      [...new Set(plannedDays)].filter((d) => d < today).length +
      (dayEndedAt !== null && plannedDays.includes(today) ? 1 : 0);
    const warmUp =
      baselineDaysDone >= this.settings.baselineDays
        ? await this.warmUp(planned, clubs)
        : null;

    // a day ended yesterday is no reason to show tomorrow this morning
    const tomorrow =
      dayEndedAt !== null && practiceDayOf(dayEndedAt) === today
        ? planDay(
            plannedDays.includes(today) ? day + 1 : day,
            clubs,
            this.settings,
            focus
              ? {
                  ...focus,
                  day: plannedDays.includes(today) ? focus.day + 1 : focus.day,
                }
              : null,
          )
        : null;

    const next: TrainingDayWire = {
      day,
      phase: plan.phase,
      baselineDays: this.settings.baselineDays,
      baselineDaysDone,
      visits,
      setupPhoto: plan.setupPhoto,
      nextFrom,
      ballLimit: limit,
      ballsToday,
      freeBallsLeft: freeVisitBalls(limit, ballsToday, plannedLeft),
      tomorrow: tomorrow
        ? {
            day: tomorrow.day,
            visits: tomorrow.visits.map((v) => ({
              ...v,
              clubName: nameOf(v.clubId),
              status: 'later',
              note: null,
            })),
          }
        : null,
      warmUp,
    };
    if (generation === this.generation) this.current = next;
    return next;
  }

  /** Balls hit in each session of the last 4 weeks (ended ones counted once). */
  private async ballsBySession(
    sessions: readonly Session[],
    now: number,
  ): Promise<Map<string, number>> {
    const since = now - this.settings.ballCountLookbackDays * DAY_MS;
    const counts = new Map<string, number>();
    for (const s of sessions.filter((x) => x.startedAt >= since)) {
      const known = this.endedBalls.get(s.id);
      if (known !== undefined) {
        counts.set(s.id, known);
        continue;
      }
      const balls = ballsIn(await this.data.listShots(s.id));
      if (s.endedAt !== null) this.endedBalls.set(s.id, balls);
      counts.set(s.id, balls);
    }
    return counts;
  }

  /** The warm-up estimate from the main clubs' check visits. */
  private async warmUp(
    planned: readonly Session[],
    clubs: PlanClubs,
  ): Promise<WarmUpWire[]> {
    const main = [clubs.iron, clubs.driver].filter(
      (id): id is string => id !== null,
    );
    // the cold checks of the baseline's days, each hit in full
    const baselineDays = [
      ...new Set(planned.map((s) => practiceDayOf(s.startedAt))),
    ]
      .sort()
      .slice(0, this.settings.baselineDays);
    const candidates = planned.filter(
      (s) =>
        s.visitKind === 'check' &&
        s.endedAt !== null &&
        s.focusClubId !== null &&
        main.includes(s.focusClubId) &&
        baselineDays.includes(practiceDayOf(s.startedAt)),
    );
    // only the first go at each check is cold: a redo follows balls already
    // hit, so a check ended short drops out rather than being replaced
    const firstGo = new Map<string, Session>();
    for (const s of [...candidates].sort((x, y) => x.startedAt - y.startedAt)) {
      const k = `${practiceDayOf(s.startedAt)}|${s.visitIndex}`;
      if (!firstGo.has(k)) firstGo.set(k, s);
    }
    const firsts = [...firstGo.values()];
    const key = firsts.map((s) => s.id).join();
    if (this.warmUpCache?.key === key) return this.warmUpCache.value;
    const loaded = await Promise.all(
      firsts.map((s) => this.data.listShots(s.id)),
    );
    const checks = firsts
      .map((session, i) => ({ session, shots: loaded[i] }))
      .filter((c) => ballsIn(c.shots) >= this.settings.checkBalls);
    const settledFrom = 6;
    const value = MEASURES.map(({ measure, label, kind, read }) => {
      const visits: WarmUpVisit[] = checks.map((c) => ({
        clubId: c.session.focusClubId ?? '',
        readings: visitReadings(c.shots, read),
      }));
      const pooled = warmUpCurve(visits, { kind, settledFrom });
      return {
        measure,
        label,
        warmedBy: pooled.warmedBy,
        enough: pooled.enough,
        gaps: pooled.balls.map((b) => ({ ball: b.ball, gap: b.gap })),
        byClub: main.map((clubId) => {
          const own = warmUpCurve(
            visits.filter((v) => v.clubId === clubId),
            { kind, settledFrom },
          );
          return {
            clubName: this.clubs.find((c) => c.id === clubId)?.name ?? '',
            warmedBy: own.warmedBy,
            enough: own.enough,
          };
        }),
      };
    });
    this.warmUpCache = { key, value };
    return value;
  }
}
