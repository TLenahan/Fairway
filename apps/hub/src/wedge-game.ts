import { median } from '@golf/analytics';
import {
  drawTargets,
  DrawWedge,
  EXPERIMENT_DEFAULTS,
  ExperimentQuestion,
  ExperimentSettings,
  experimentVerdict,
  QUESTIONS,
  Rng,
  scoredPairs,
  TargetBalls,
  targetsToTest,
  UsedCarry,
  wedgeVisitSteps,
} from '@golf/training';
import {
  Club,
  DataStore,
  DrillRep,
  Experiment,
  practiceDayOf,
  Prediction,
  ShotRecord,
  VisitStep,
  WedgeTarget,
} from '@golf/types';

import { WedgeGameWire, WedgeSlotWire } from './shared/protocol';

/** A wedge-game visit as the store starts it. */
export interface WedgeVisit {
  balls: number;
  testBalls: number[];
  steps: VisitStep[];
}

/** Everything read from the data for one look at the game. */
interface Loaded {
  wedges: Club[];
  shots: ShotRecord[];
  reps: DrillRep[];
  targets: WedgeTarget[];
  experiments: Experiment[];
  balls: Map<string, TargetBalls>;
  practiceDays: string[];
}

/**
 * The wedge game and the experiments it runs (training design §5): your own
 * full carry with each wedge, the day's two targets drawn and coin-flipped
 * when the first wedge visit starts, yesterday's targets tested cold, and
 * the question's verdict after its pairs, never before.
 */
export class WedgeGame {
  constructor(
    private readonly data: DataStore,
    private readonly clubs: readonly Club[],
    private readonly now: () => number = Date.now,
    private readonly rng: Rng = Math.random,
    private readonly settings: ExperimentSettings = EXPERIMENT_DEFAULTS,
  ) {}

  /** The game's state for the screen and the day plan. */
  async wire(): Promise<WedgeGameWire> {
    const today = practiceDayOf(this.now());
    const loaded = await this.load();
    const draw = this.drawWedges(loaded);
    const running = this.running(loaded);
    const next = this.nextQuestion(loaded);
    const question = running
      ? QUESTIONS.find((q) => q.number === running.question)
      : next;
    const pairs = running
      ? scoredPairs(running.id, loaded.targets, loaded.balls, this.settings)
      : [];
    const finished = pairs.length >= this.settings.pairs;
    const stage: WedgeGameWire['stage'] = running
      ? finished
        ? 'verdict'
        : 'running'
      : next
        ? 'predict'
        : 'plain';
    const missing = loaded.wedges.length < this.settings.wedges.length;
    const unknown = draw
      .filter((w) => w.fullCarryM === null)
      .map((w) => w.club.name);
    const fits =
      drawTargets(
        () => 0,
        draw.flatMap((w) =>
          w.fullCarryM === null
            ? []
            : [{ clubId: w.club.id, fullCarryM: w.fullCarryM }],
        ),
        [],
        this.settings,
      ) !== null;
    const notReady = missing
      ? `The wedge game needs ${this.settings.wedges.join(', ')} in the bag.`
      : unknown.length > 0
        ? `First: ${this.settings.fullSwingsMin} full swings with each of ${unknown.join(', ')}, no target called (any visit).`
        : !fits
          ? 'Your wedges’ full carries leave no room for two targets 15 yd apart.'
          : stage === 'predict'
            ? 'First: your prediction for the question.'
            : null;
    const tests = targetsToTest(
      today,
      loaded.targets,
      loaded.balls,
      this.settings,
    );
    const slots: WedgeSlotWire[] = [1, 2].map((slot) => {
      const testBalls = tests.has(slot) ? this.settings.testBalls : 0;
      const practice = loaded.targets.find(
        (t) => t.day === today && t.slot === slot,
      );
      return {
        slot,
        balls: testBalls + this.settings.practiceBalls,
        testBalls,
        done:
          practice !== undefined &&
          (loaded.balls.get(practice.id)?.practice ?? 0) >=
            this.settings.practiceBalls,
      };
    });
    return {
      stage,
      question: question
        ? {
            number: question.number,
            ask: question.ask,
            a: question.a,
            b: question.b,
          }
        : null,
      prediction: running?.prediction ?? null,
      pairsDone: Math.min(pairs.length, this.settings.pairs),
      pairsNeeded: this.settings.pairs,
      verdict: finished
        ? experimentVerdict(
            pairs.slice(0, this.settings.pairs).map((p) => p.diff),
            this.settings.testBalls,
          )
        : null,
      ready: notReady === null,
      notReady,
      slots,
      wedges: draw.map((w) => ({
        clubName: w.club.name,
        fullCarryM: w.fullCarryM,
      })),
    };
  }

  /** Write the prediction for the next question; that starts it. */
  async predict(prediction: Prediction): Promise<void> {
    const loaded = await this.load();
    if (this.running(loaded)) return;
    const next = this.nextQuestion(loaded);
    if (!next) return;
    const experiment = await this.data.createExperiment(next.number);
    await this.data.setExperimentPrediction(experiment.id, prediction);
  }

  /** The verdict is read: the question ends. */
  async close(): Promise<void> {
    const loaded = await this.load();
    const running = this.running(loaded);
    if (!running) return;
    const pairs = scoredPairs(
      running.id,
      loaded.targets,
      loaded.balls,
      this.settings,
    );
    if (pairs.length >= this.settings.pairs)
      await this.data.endExperiment(running.id);
  }

  /**
   * The wedge-game visit for slot 1 or 2. The day's two targets are drawn
   * (and the coin flipped) when the first of them starts, so neither is
   * known before. Null when the game can't run yet.
   */
  async startVisit(slot: number): Promise<WedgeVisit | null> {
    const state = await this.wire();
    if (!state.ready) return null;
    const today = practiceDayOf(this.now());
    let loaded = await this.load();
    if (!loaded.targets.some((t) => t.day === today)) {
      await this.drawToday(loaded, today);
      loaded = await this.load();
    }
    const practice = loaded.targets.find(
      (t) => t.day === today && t.slot === slot,
    );
    if (!practice) return null;
    const test =
      targetsToTest(today, loaded.targets, loaded.balls, this.settings).get(
        slot,
      ) ?? null;
    const untested =
      test &&
      (loaded.balls.get(test.id)?.testCarriesM.length ?? 0) <
        this.settings.testBalls
        ? test
        : null;
    const question = practice.experimentId
      ? (loaded.experiments.find((e) => e.id === practice.experimentId)
          ?.question ?? null)
      : null;
    return wedgeVisitSteps(untested, practice, question, this.settings);
  }

  private async drawToday(loaded: Loaded, today: string): Promise<void> {
    const wedges: DrawWedge[] = this.drawWedges(loaded).flatMap((w) =>
      w.fullCarryM === null
        ? []
        : [{ clubId: w.club.id, fullCarryM: w.fullCarryM }],
    );
    const drawn = drawTargets(
      this.rng,
      wedges,
      this.used(loaded, today),
      this.settings,
    );
    if (!drawn) return;
    // the question gets the pair unless its pairs are already all in hand
    const running = this.running(loaded);
    const inHand = running
      ? scoredPairs(running.id, loaded.targets, loaded.balls, this.settings)
          .length +
        ([
          ...targetsToTest(
            today,
            loaded.targets,
            loaded.balls,
            this.settings,
          ).values(),
        ].some((t) => t.experimentId === running.id)
          ? 1
          : 0)
      : 0;
    const forQuestion =
      running && inHand < this.settings.pairs ? running : null;
    for (const t of drawn) {
      await this.data.insertWedgeTarget({
        experimentId: forQuestion?.id ?? null,
        day: today,
        clubId: t.clubId,
        carryM: t.carryM,
        option: forQuestion ? t.option : null,
        slot: t.slot,
      });
    }
  }

  /** Carries used on each wedge in the last few practice days: earlier
      targets, and any carry called with it outside the game. */
  private used(loaded: Loaded, today: string): UsedCarry[] {
    const recent = new Set(
      loaded.practiceDays
        .filter((d) => d < today)
        .slice(-this.settings.freshDays),
    );
    const fromTargets = loaded.targets
      .filter((t) => recent.has(t.day))
      .map((t) => ({ clubId: t.clubId, carryM: t.carryM }));
    const fromCalls = loaded.shots.flatMap((s) =>
      !s.discarded &&
      s.wedgeTargetId === null &&
      s.callTargetM !== null &&
      recent.has(practiceDayOf(s.capturedAt))
        ? [{ clubId: s.clubId, carryM: s.callTargetM }]
        : [],
    );
    return [...fromTargets, ...fromCalls];
  }

  /**
   * Each wedge's full carry, from your own swings: the wedge ladder's full
   * rung once it has its anchors, otherwise the median of the last 10 full
   * swings (no target called, not in the game).
   */
  private drawWedges(
    loaded: Loaded,
  ): { club: Club; fullCarryM: number | null }[] {
    return loaded.wedges.map((club) => {
      const ladder = loaded.reps
        .filter(
          (r) =>
            r.clubId === club.id &&
            r.rung === 'full' &&
            r.shotId !== null &&
            r.carryM !== null,
        )
        .slice(-10)
        .flatMap((r) => (r.carryM === null ? [] : [r.carryM]));
      if (ladder.length >= this.settings.fullSwingsMin) {
        return { club, fullCarryM: median(ladder) };
      }
      const fulls = loaded.shots
        .filter(
          (s) =>
            s.clubId === club.id &&
            !s.discarded &&
            s.wedgeTargetId === null &&
            s.callTargetM === null &&
            s.flight !== null,
        )
        .sort((a, b) => a.capturedAt - b.capturedAt)
        .slice(-10)
        .flatMap((s) => (s.flight ? [s.flight.carryM] : []));
      return {
        club,
        fullCarryM:
          fulls.length >= this.settings.fullSwingsMin ? median(fulls) : null,
      };
    });
  }

  private running(loaded: Loaded): Experiment | null {
    return loaded.experiments.find((e) => e.endedAt === null) ?? null;
  }

  /** The next question the hub can run that hasn't been run. */
  private nextQuestion(loaded: Loaded): ExperimentQuestion | null {
    const asked = new Set(loaded.experiments.map((e) => e.question));
    return QUESTIONS.find((q) => q.built && !asked.has(q.number)) ?? null;
  }

  private async load(): Promise<Loaded> {
    const wedges = this.settings.wedges.flatMap((name) => {
      const club = this.clubs.find(
        (c) => !c.archived && c.name.toLowerCase() === name.toLowerCase(),
      );
      return club ? [club] : [];
    });
    const shots = (
      await Promise.all(wedges.map((w) => this.data.listShotsByClub(w.id)))
    )
      .flat()
      .sort((a, b) => a.capturedAt - b.capturedAt);
    const reps = await this.data.listDrillReps(wedges.map((w) => w.id));
    const targets = await this.data.listWedgeTargets();
    const experiments = await this.data.listExperiments();
    const balls = new Map<string, TargetBalls>();
    for (const s of shots) {
      if (s.discarded || s.wedgeTargetId === null) continue;
      const hit = balls.get(s.wedgeTargetId) ?? {
        practice: 0,
        testCarriesM: [],
      };
      balls.set(
        s.wedgeTargetId,
        s.testBall
          ? s.flight
            ? { ...hit, testCarriesM: [...hit.testCarriesM, s.flight.carryM] }
            : hit
          : { ...hit, practice: hit.practice + 1 },
      );
    }
    const practiceDays = [
      ...new Set(
        (await this.data.listSessions()).map((s) => practiceDayOf(s.startedAt)),
      ),
    ].sort();
    return { wedges, shots, reps, targets, experiments, balls, practiceDays };
  }
}
