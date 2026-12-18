import {
  ballLimit,
  CheckSpeeds,
  DayVisits,
  freeVisitBalls,
  judgeOffMorning,
  offerTwoWorkVisits,
  planDay,
  PlanClubs,
  PlanFocus,
  programDayOf,
  TRAINING_DEFAULTS,
  TrainingSettings,
  visitStats,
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
  OffMorningWire,
  PlannedVisitWire,
  TrainingDayWire,
  VisitStatus,
  WarmUpMeasure,
  WarmUpWire,
  WedgeGameWire,
} from './shared/protocol';
import { STRAP_ON_FROM, strapOnState } from './strap-on';

const DAY_MS = 86_400_000;

/** The choice of two or three work visits a day, kept by this name. */
export const WORK_VISITS_CHOICE = 'workVisits';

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

/** One day's check of one club, its trips joined. */
interface OffMorningCheck {
  day: string;
  /** visit 1: the morning check */
  morning: boolean;
  clubId: string;
  speeds: CheckSpeeds;
}

const MPH_PER_MS = 2.236936;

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
  private readonly shotCache = new Map<string, ShotRecord[]>();
  private offMorningCache: { key: string; checks: OffMorningCheck[] } | null =
    null;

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
    // the day with two work visits, once you chose it (section 1, "Fewer")
    const workChoice = await this.data.getChoice(WORK_VISITS_CHOICE);
    const settings: TrainingSettings =
      workChoice === '2' || workChoice === '3'
        ? { ...this.settings, workVisits: Number(workChoice) }
        : this.settings;
    const today = practiceDayOf(now);
    const sessions = await this.data.listSessions();
    const planned = sessions.filter((s) => s.visitKind !== null);
    const plannedDays = planned.map((s) => practiceDayOf(s.startedAt));
    const day = programDayOf(today, plannedDays);
    const clubs = resolvePlanClubs(this.clubs, settings);
    const strapOn = await strapOnState(
      planned,
      (id) => this.shotsOf(id),
      await this.data.getChoice(STRAP_ON_FROM),
      today,
      Math.floor(settings.checkBalls / 2),
    );
    const plan = planDay(day, clubs, settings, focus, strapOn.restrapToday);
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
    const hitFor = (index: number): number =>
      todays
        .filter((s) => s.visitIndex === index)
        .reduce((n, s) => n + (counts.get(s.id) ?? 0), 0);
    // Section 12, Visit length and count: an unfinished check carries on at
    // the next trip; any other visit ended short stays short, and the next
    // trip starts the next planned visit. A visit with no ball didn't happen.
    const wedgeIndexes = shaped
      .filter((v) => v.kind === 'wedge-game')
      .map((v) => v.index);
    const endedWithBalls = (index: number): boolean =>
      todays.some(
        (s) =>
          s.visitIndex === index &&
          s.endedAt !== null &&
          (counts.get(s.id) ?? 0) > 0,
      );
    const done = new Set(
      shaped
        .filter((v) => {
          if (v.kind === 'check') return hitFor(v.index) >= (v.balls ?? 0);
          if (v.kind === 'wedge-game') {
            const slot = wedgeIndexes.indexOf(v.index);
            return wedge?.slots[slot]?.done === true || endedWithBalls(v.index);
          }
          return endedWithBalls(v.index);
        })
        .map((v) => v.index),
    );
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
      // a check left unfinished carries on with its numbering
      firstBall:
        v.kind === 'check' && !done.has(v.index) ? hitFor(v.index) + 1 : 1,
    }));

    // the half hour between visits; none for a check carried on, since no
    // other practice has come between
    const lastSession = [...todays]
      .filter((s) => s.endedAt !== null)
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0];
    const carriesOn =
      lastSession !== undefined &&
      lastSession.visitIndex === nextIndex &&
      visits.find((v) => v.index === nextIndex)?.kind === 'check';
    const lastEnd = lastSession?.endedAt ?? 0;
    const nextFrom =
      lastEnd > 0 && !carriesOn
        ? lastEnd + settings.visitGapMin * 60_000
        : null;

    const perDay = new Map<string, number>();
    for (const s of sessions) {
      const d = practiceDayOf(s.startedAt);
      perDay.set(d, (perDay.get(d) ?? 0) + (counts.get(s.id) ?? 0));
    }
    const ballsToday = perDay.get(today) ?? 0;
    perDay.delete(today);
    const recent = [...perDay.values()];
    const limit = ballLimit(recent, settings);
    // the balls today's unfinished planned visits still need, held back from
    // the free visit so a planned visit is never cut
    const plannedLeft = visits
      .filter((v) => v.kind !== 'free' && v.status !== 'done')
      .reduce((n, v) => n + Math.max(0, (v.balls ?? 0) - hitFor(v.index)), 0);

    const stats = visitStats(
      this.pastDays(
        planned,
        plannedDays,
        today,
        day,
        clubs,
        settings,
        focus,
        counts,
      ),
    );
    // the review, every 10 days of a focus, offers the day with two work
    // visits when most of the last 10 days fell short of the plan
    const reviewDay = focus !== null && focus.day >= 10 && focus.day % 10 === 0;

    const baselineDaysDone =
      [...new Set(plannedDays)].filter((d) => d < today).length +
      (dayEndedAt !== null && plannedDays.includes(today) ? 1 : 0);
    const warmUp =
      baselineDaysDone >= settings.baselineDays
        ? await this.warmUp(planned, clubs)
        : null;
    // only days after the first baseline are judged
    const offMornings = await this.offMornings(planned, settings);

    // a day ended yesterday is no reason to show tomorrow this morning
    const tomorrow =
      dayEndedAt !== null && practiceDayOf(dayEndedAt) === today
        ? planDay(
            plannedDays.includes(today) ? day + 1 : day,
            clubs,
            settings,
            focus
              ? {
                  ...focus,
                  day: plannedDays.includes(today) ? focus.day + 1 : focus.day,
                }
              : null,
            strapOn.verdict.status === 'running',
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
      visitStats: stats,
      strapOn: strapOn.verdict,
      offMorning: offMornings.today,
      offMorningsInWindow: offMornings.inWindow,
      workVisits: settings.workVisits,
      offerTwoWorkVisits:
        reviewDay &&
        offerTwoWorkVisits(stats, true, settings.workVisits, settings),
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
              firstBall: 1,
            })),
          }
        : null,
      warmUp,
    };
    if (generation === this.generation) this.current = next;
    return next;
  }

  /** A session's shots, kept once it has ended. */
  private async shotsOf(sessionId: string): Promise<ShotRecord[]> {
    const kept = this.shotCache.get(sessionId);
    if (kept) return kept;
    const shots = await this.data.listShots(sessionId);
    const ended = (await this.data.getSession(sessionId))?.endedAt ?? null;
    if (ended !== null) this.shotCache.set(sessionId, shots);
    return shots;
  }

  /**
   * Off mornings (section 12, 18 December): after the first baseline, each
   * day's morning check (visit 1) read against its club's previous 10
   * checks. Today's, when it is off, and how many of the last 10 practice
   * days were off. A check split over two trips counts as one.
   */
  private async offMornings(
    planned: readonly Session[],
    settings: TrainingSettings,
  ): Promise<{ today: OffMorningWire | null; inWindow: number }> {
    const checks = planned.filter(
      (s) => s.visitKind === 'check' && s.focusClubId !== null,
    );
    const key = checks.map((s) => `${s.id}:${s.endedAt ?? ''}`).join();
    if (this.offMorningCache?.key !== key) {
      const loaded = await Promise.all(
        checks.map((s) => this.data.listShots(s.id)),
      );
      // one check per day, visit and club, its trips joined
      const byCheck = new Map<string, OffMorningCheck>();
      checks.forEach((s, i) => {
        const day = practiceDayOf(s.startedAt);
        const k = `${day}|${s.visitIndex}|${s.focusClubId}`;
        const shots = loaded[i].filter((x) => !x.discarded);
        const found = byCheck.get(k);
        const speeds: CheckSpeeds = {
          club: [
            ...(found?.speeds.club ?? []),
            ...shots.map((x) => x.measured.club.speedMs),
          ],
          ball: [
            ...(found?.speeds.ball ?? []),
            ...shots.map((x) => x.measured.ball.speedMs),
          ],
        };
        byCheck.set(k, {
          day,
          morning: s.visitIndex === 1,
          clubId: s.focusClubId ?? '',
          speeds,
        });
      });
      this.offMorningCache = { key, checks: [...byCheck.values()] };
    }
    const all = this.offMorningCache.checks;
    const days = [...new Set(planned.map((s) => practiceDayOf(s.startedAt)))]
      .sort()
      .slice(settings.baselineDays);
    const judged = days.map((day) => {
      const morning = all.find((c) => c.day === day && c.morning);
      if (!morning) return null;
      const before = all
        .filter((c) => c.clubId === morning.clubId && c.day < day)
        .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
        .map((c) => c.speeds);
      const read = judgeOffMorning(morning.speeds, before);
      return read ? { day, ...read } : null;
    });
    const today = practiceDayOf(this.now());
    const now = judged.find((j) => j?.day === today) ?? null;
    return {
      today:
        now && now.off
          ? { dropMph: now.dropMs * MPH_PER_MS, measure: now.measure }
          : null,
      inWindow: judged
        .slice(-settings.visitStatsDays)
        .filter((j) => j?.off === true).length,
    };
  }

  /**
   * The last practice days before today, for the visit length and count:
   * each day's planned visits, the ones started with a ball, and how long
   * each visit took from first seen to its end.
   */
  private pastDays(
    planned: readonly Session[],
    plannedDays: readonly string[],
    today: string,
    dayNumber: number,
    clubs: PlanClubs,
    settings: TrainingSettings,
    focus: PlanFocus | null,
    counts: ReadonlyMap<string, number>,
  ): DayVisits[] {
    const days = [...new Set(plannedDays)]
      .filter((d) => d < today)
      .sort()
      .slice(-settings.visitStatsDays);
    const all = [...new Set(plannedDays)].sort();
    return days.map((d) => {
      const number = all.indexOf(d) + 1;
      const back = dayNumber - number;
      const then = planDay(
        number,
        clubs,
        settings,
        focus && focus.day - back >= 1
          ? { ...focus, day: focus.day - back }
          : null,
      );
      const visits = planned.filter(
        (s) =>
          practiceDayOf(s.startedAt) === d &&
          s.visitKind !== 'free' &&
          (counts.get(s.id) ?? 0) > 0,
      );
      return {
        planned: then.visits.filter((v) => v.kind !== 'free').length,
        had: new Set(visits.map((s) => s.visitIndex)).size,
        lengthsMs: visits
          .filter((s) => s.endedAt !== null)
          .map((s) => (s.endedAt ?? 0) - (s.firstSeenAt ?? s.startedAt)),
      };
    });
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
