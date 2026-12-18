import {
  ballLimit,
  planDay,
  PlanClubs,
  programDayOf,
  TRAINING_DEFAULTS,
  TrainingSettings,
  warmUpCurve,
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
  better: 'higher' | 'lower';
  read: (shot: ShotRecord) => number | null;
}[] = [
  {
    measure: 'clubSpeed',
    label: 'Club speed',
    better: 'higher',
    read: (s) => s.measured.club.speedMs,
  },
  {
    measure: 'ballSpeed',
    label: 'Ball speed',
    better: 'higher',
    read: (s) => s.measured.ball.speedMs,
  },
  {
    measure: 'smash',
    label: 'Smash',
    better: 'higher',
    read: (s) => s.measured.smashFactor,
  },
  {
    measure: 'startLine',
    label: 'Start line',
    better: 'lower',
    read: (s) => s.measured.ball.launchDirectionDeg,
  },
];

/**
 * One check visit's readings of a number in ball order. For the start line
 * the reading is each ball's distance from the visit's own warmed-up
 * (balls 6 on) average start, so "worse" means further off its line.
 */
function visitReadings(
  shots: readonly ShotRecord[],
  read: (shot: ShotRecord) => number | null,
  asDistance: boolean,
  settledFrom: number,
): (number | null)[] {
  const byBall = new Map(
    shots
      .filter((s) => !s.discarded && s.visitBall !== null)
      .map((s) => [s.visitBall ?? 0, read(s)]),
  );
  const balls = Math.max(0, ...byBall.keys());
  const raw = Array.from(
    { length: balls },
    (_, i) => byBall.get(i + 1) ?? null,
  );
  if (!asDistance) return raw;
  const settled = raw
    .slice(settledFrom - 1)
    .filter((x): x is number => x !== null);
  if (settled.length === 0) return raw.map(() => null);
  const centre = settled.reduce((a, b) => a + b, 0) / settled.length;
  return raw.map((x) => (x === null ? null : Math.abs(x - centre)));
}

/**
 * Today's plan, worked out from the history: which practice day this is,
 * which visits are done, when the next may start, the ball limit, and the
 * warm-up estimate once the baseline is done. Recomputed by `refresh` when a
 * session starts or ends or the day ends; read with `wire`.
 */
export class TrainingDay {
  private current: TrainingDayWire | null = null;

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

  async refresh(dayEndedAt: number | null): Promise<TrainingDayWire> {
    const now = this.now();
    const today = practiceDayOf(now);
    const sessions = await this.data.listSessions();
    const planned = sessions.filter((s) => s.visitKind !== null);
    const plannedDays = planned.map((s) => practiceDayOf(s.startedAt));
    const day = programDayOf(today, plannedDays);
    const clubs = resolvePlanClubs(this.clubs, this.settings);
    const plan = planDay(day, clubs, this.settings);

    const todays = planned.filter((s) => practiceDayOf(s.startedAt) === today);
    const done = new Set(
      todays.filter((s) => s.endedAt !== null).map((s) => s.visitIndex),
    );
    const open = todays.find((s) => s.endedAt === null)?.visitIndex ?? null;
    const nextIndex =
      plan.visits.find(
        (v) =>
          v.available &&
          v.kind !== 'free' &&
          !done.has(v.index) &&
          v.index !== open,
      )?.index ??
      plan.visits.find((v) => v.kind === 'free')?.index ??
      null;
    const status = (index: number, available: boolean): VisitStatus => {
      if (!available) return 'not-built';
      if (index === open) return 'now';
      if (index === nextIndex) return 'next';
      if (done.has(index)) return 'done';
      return 'later';
    };
    const nameOf = (id: string | null): string | null =>
      id === null ? null : (this.clubs.find((c) => c.id === id)?.name ?? null);
    const visits: PlannedVisitWire[] = plan.visits.map((v) => ({
      ...v,
      clubName: nameOf(v.clubId),
      status: status(v.index, v.available),
    }));

    const lastEnd = Math.max(0, ...todays.map((s) => s.endedAt ?? 0));
    const nextFrom =
      lastEnd > 0 ? lastEnd + this.settings.visitGapMin * 60_000 : null;

    const { ballsToday, recent } = await this.ballCounts(sessions, today, now);

    const baselineDaysDone =
      [...new Set(plannedDays)].filter((d) => d < today).length +
      (dayEndedAt !== null && plannedDays.includes(today) ? 1 : 0);
    const warmUp =
      baselineDaysDone >= this.settings.baselineDays
        ? await this.warmUp(planned, clubs)
        : null;

    const tomorrow =
      dayEndedAt !== null
        ? planDay(
            plannedDays.includes(today) ? day + 1 : day,
            clubs,
            this.settings,
          )
        : null;

    this.current = {
      day,
      phase: plan.phase,
      baselineDays: this.settings.baselineDays,
      baselineDaysDone,
      visits,
      setupPhoto: plan.setupPhoto,
      nextFrom,
      ballLimit: ballLimit(recent, this.settings),
      ballsToday,
      tomorrow: tomorrow
        ? {
            day: tomorrow.day,
            visits: tomorrow.visits.map((v) => ({
              ...v,
              clubName: nameOf(v.clubId),
              status: v.available ? 'later' : 'not-built',
            })),
          }
        : null,
      warmUp,
    };
    return this.current;
  }

  /** Balls hit today, and on each earlier practice day of the last 4 weeks. */
  private async ballCounts(
    sessions: readonly Session[],
    today: string,
    now: number,
  ): Promise<{ ballsToday: number; recent: number[] }> {
    const since = now - this.settings.ballCountLookbackDays * DAY_MS;
    const perDay = new Map<string, number>();
    for (const s of sessions.filter((x) => x.startedAt >= since)) {
      const balls = (await this.data.listShots(s.id)).filter(
        (shot) => !shot.discarded,
      ).length;
      const day = practiceDayOf(s.startedAt);
      perDay.set(day, (perDay.get(day) ?? 0) + balls);
    }
    const ballsToday = perDay.get(today) ?? 0;
    perDay.delete(today);
    return { ballsToday, recent: [...perDay.values()] };
  }

  /** The warm-up estimate from the main clubs' check visits. */
  private async warmUp(
    planned: readonly Session[],
    clubs: PlanClubs,
  ): Promise<WarmUpWire[]> {
    const main = [clubs.iron, clubs.driver].filter(
      (id): id is string => id !== null,
    );
    const checks = planned.filter(
      (s) =>
        s.visitKind === 'check' &&
        s.focusClubId !== null &&
        main.includes(s.focusClubId),
    );
    const shotsBySession = await Promise.all(
      checks.map((s) => this.data.listShots(s.id)),
    );
    const settledFrom = 6;
    return MEASURES.map(({ measure, label, better, read }) => {
      const visits: WarmUpVisit[] = checks.map((s, i) => ({
        clubId: s.focusClubId ?? '',
        readings: visitReadings(
          shotsBySession[i],
          read,
          measure === 'startLine',
          settledFrom,
        ),
      }));
      const pooled = warmUpCurve(visits, { better, settledFrom });
      return {
        measure,
        label,
        warmedBy: pooled.warmedBy,
        enough: pooled.enough,
        gaps: pooled.balls.map((b) => ({ ball: b.ball, gap: b.gap })),
        byClub: main.map((clubId) => {
          const own = warmUpCurve(
            visits.filter((v) => v.clubId === clubId),
            { better, settledFrom },
          );
          return {
            clubName: this.clubs.find((c) => c.id === clubId)?.name ?? '',
            warmedBy: own.warmedBy,
            enough: own.enough,
          };
        }),
      };
    });
  }
}
