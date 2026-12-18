import {
  CarrySample,
  classifyRep,
  computeDrillPlan,
  DRILL_FLOOR_CARRY_M,
  ladderSwingForCarry,
  LadderSwing,
  swingMetrics,
} from '@golf/drill';
import { EXPERIMENT_DEFAULTS, ExperimentSettings } from '@golf/training';
import {
  ActiveVisit,
  Club,
  DataStore,
  Experiment,
  practiceDayOf,
  ShotRecord,
  visitStepFor,
  WedgeTarget,
} from '@golf/types';

import { LadderHelpWire, LadderVerdictWire } from './shared/protocol';

/** The question about the cue itself: only its hum option gets the hum (§12). */
export const HUM_QUESTION = 6;

/** The ladder as it stood when the day's targets were drawn. */
interface Frozen {
  /** the practice day and its drawn targets */
  key: string;
  /** each of the day's targets' swing, by target id */
  swings: Map<string, LadderSwing>;
}

/**
 * The wedge ladder's swing on the wedge game's practice balls (training
 * design §12): the lead-wrist angle at the top for that ball's carry, from
 * the wedge's angle↔carry fit, and the hum of the nearest rung. The fits are
 * frozen when the day's targets are drawn, and the angle goes to both
 * targets or to neither, so the experiment stays fair. Test balls get
 * nothing. Nothing at all until every wedge has its full-swing anchor.
 */
export class Ladder {
  private frozen: Frozen | null = null;
  private targets: WedgeTarget[] = [];
  private experiments: Experiment[] = [];

  constructor(
    private readonly data: DataStore,
    private readonly clubs: readonly Club[],
    private readonly now: () => number = Date.now,
    private readonly settings: ExperimentSettings = EXPERIMENT_DEFAULTS,
  ) {}

  /** The wedge game's wedges, as the bag names them. */
  wedges(): Club[] {
    return this.settings.wedges.flatMap((name) => {
      const club = this.clubs.find(
        (c) => !c.archived && c.name.toLowerCase() === name.toLowerCase(),
      );
      return club ? [club] : [];
    });
  }

  /** The bag has every wedge the ladder needs. */
  hasWedges(): boolean {
    return this.wedges().length === this.settings.wedges.length;
  }

  async refresh(): Promise<void> {
    this.targets = await this.data.listWedgeTargets();
    this.experiments = await this.data.listExperiments();
    // frozen when the day's targets are drawn: what was known then, kept
    // for the day (§12). Nothing to freeze before the draw.
    const today = practiceDayOf(this.now());
    const drawn = this.targets.filter((t) => t.day === today);
    if (drawn.length === 0) {
      this.frozen = null;
      return;
    }
    const drawnAt = Math.min(...drawn.map((t) => t.drawnAt));
    // the whole drawn set: a refresh between the pair's two inserts must not
    // freeze on one target for the day
    const key = [today, ...drawn.map((t) => t.id).sort()].join('|');
    if (this.frozen?.key === key) return;
    const wedges = this.wedges();
    const known = (t: number): boolean => t < drawnAt;
    const reps = (
      await this.data.listDrillReps(wedges.map((w) => w.id))
    ).filter((r) => known(r.createdAt));
    const repShots = new Set(reps.map((r) => r.shotId));
    const extra = new Map<string, CarrySample[]>();
    for (const w of wedges) {
      const shots = await this.data.listShotsByClub(w.id);
      extra.set(
        w.id,
        shots.flatMap((s) =>
          s.wrist &&
          s.flight &&
          !s.discarded &&
          !repShots.has(s.id) &&
          known(s.capturedAt)
            ? [
                {
                  topAngleDeg: swingMetrics(s.wrist).topAngleDeg,
                  carryM: s.flight.carryM,
                },
              ]
            : [],
        ),
      );
    }
    const plan = computeDrillPlan(wedges, reps, DRILL_FLOOR_CARRY_M, extra);
    const anchored =
      this.hasWedges() &&
      plan.wedges.every((w) =>
        w.rungs.some((r) => r.rung === 'full' && r.status === 'ready'),
      );
    // each of the day's targets, with its swing: an angle goes to both
    // targets or to neither, so the experiment stays fair
    const swings = new Map(
      drawn.map((t) => [
        t.id,
        anchored
          ? ladderSwingForCarry(plan, t.clubId, t.carryM, reps, extra)
          : null,
      ]),
    );
    const all = [...swings.values()];
    const angles = all.every((x) => x !== null && x.targetAngleDeg !== null);
    const hums = all.every((x) => x !== null);
    this.frozen = {
      key,
      swings: new Map(
        [...swings].flatMap(([id, x]) =>
          x && hums
            ? [[id, angles ? x : { ...x, targetAngleDeg: null }] as const]
            : [],
        ),
      ),
    };
  }

  private swingFor(target: WedgeTarget): LadderSwing | null {
    return this.frozen?.swings.get(target.id) ?? null;
  }

  /** Whether a target's practice balls get the hum: all but the other option
      of the cue question. */
  private hums(target: WedgeTarget): boolean {
    const question = this.experiments.find(
      (e) => e.id === target.experimentId,
    )?.question;
    return question !== HUM_QUESTION || target.option === 'A';
  }

  /** The ladder's swing for the next ball of a wedge-game visit. */
  help(
    visit: ActiveVisit | null,
    sessionShots: readonly ShotRecord[],
  ): LadderHelpWire | null {
    if (!visit || visit.kind !== 'wedge-game') return null;
    const next = sessionShots.filter((s) => !s.discarded).length + 1;
    if (visit.testBalls.includes(next)) return null;
    const step = visitStepFor(visit, next);
    const target = this.targets.find((t) => t.id === step?.wedgeTargetId);
    if (!target) return null;
    const swing = this.swingFor(target);
    if (!swing) return null;
    return {
      angleDeg: swing.targetAngleDeg,
      toleranceDeg: swing.toleranceDeg,
      hum: this.hums(target) ? { rung: swing.rung, ...swing.cue } : null,
    };
  }

  /**
   * How the last practice ball's swing matched the angle it was shown,
   * when that ball's numbers show at once: the feedback follows the
   * experiment's rule (§12).
   */
  verdict(sessionShots: readonly ShotRecord[]): LadderVerdictWire | null {
    const shot = sessionShots[0];
    if (
      !shot ||
      shot.discarded ||
      shot.testBall ||
      !shot.wrist ||
      shot.showAfter !== 'ball'
    )
      return null;
    const target = this.targets.find((t) => t.id === shot.wedgeTargetId);
    const swing = target ? this.swingFor(target) : null;
    if (!swing || swing.targetAngleDeg === null) return null;
    const top = swingMetrics(shot.wrist).topAngleDeg;
    return {
      shotId: shot.id,
      outcome: classifyRep(top, swing.targetAngleDeg, swing.toleranceDeg),
      topAngleDeg: top,
      targetAngleDeg: swing.targetAngleDeg,
    };
  }
}
