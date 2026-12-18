import {
  focusDays,
  FocusDay,
  focusProgress,
  FocusProgress,
  isWeeklyLook,
  MOVES,
  PlanFocus,
  Rng,
  runsAsBigChange,
  step3Window,
  STEP1_BALLS,
  STEP2_BALLS,
  TRAINING_DEFAULTS,
  TrainingSettings,
} from '@golf/training';
import {
  Club,
  CueInHead,
  DataStore,
  Focus,
  FocusCue,
  practiceDayOf,
  Session,
  ShotRecord,
  ShowAfter,
} from '@golf/types';

import { FocusWire } from './shared/protocol';
import { resolvePlanClubs } from './training-day';

interface Loaded {
  focus: Focus;
  cues: FocusCue[];
  sessions: Session[];
  days: FocusDay[];
  progress: FocusProgress;
}

/**
 * The focus at work (training design §1, §2, §5, §12): which cue each work
 * visit hums, when its numbers show, and what the proof steps say. One
 * change at a time, like the wedge game: a double tap writes once.
 */
export class FocusWork {
  private loaded: Loaded | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly data: DataStore,
    private readonly clubs: readonly Club[],
    private readonly now: () => number = Date.now,
    private readonly rng: Rng = Math.random,
    private readonly settings: TrainingSettings = TRAINING_DEFAULTS,
  ) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Work it all out again; a move whose two cues failed is parked. */
  refresh(): Promise<void> {
    return this.serial(async () => {
      this.loaded = await this.load();
      const parked = this.loaded?.progress.parked;
      if (this.loaded && parked) {
        await this.data.endFocus(this.loaded.focus.id, parked);
        this.loaded = null;
      }
    });
  }

  private async load(): Promise<Loaded | null> {
    const focus = (await this.data.listFocuses()).find(
      (f) => f.endedAt === null,
    );
    if (!focus) return null;
    const cues = await this.data.listCues(focus.id);
    const sessions = (await this.data.listSessions()).filter(
      (s) =>
        s.visitKind !== null && practiceDayOf(s.startedAt) >= focus.startedDay,
    );
    const shots = new Map<string, ShotRecord[]>();
    // read afresh each time: a late wrist swing or a discard changes a ball
    for (const s of sessions) shots.set(s.id, await this.data.listShots(s.id));
    const days = focusDays(focus, sessions, shots);
    return {
      focus,
      cues,
      sessions,
      days,
      progress: focusProgress(focus, cues, days, practiceDayOf(this.now())),
    };
  }

  /** The focus's own practice day today: 1 is its first. */
  private dayToday(loaded: Loaded): number {
    const today = practiceDayOf(this.now());
    return (
      loaded.days.find((d) => d.day === today)?.index ?? loaded.days.length + 1
    );
  }

  /** A focus chosen today starts tomorrow: today's plan is the plain one. */
  private waiting(loaded: Loaded): boolean {
    return loaded.focus.startedDay > practiceDayOf(this.now());
  }

  /** What today's plan is built around; null with no focus. */
  planFocus(): PlanFocus | null {
    const loaded = this.loaded;
    if (!loaded || this.waiting(loaded)) return null;
    const main = resolvePlanClubs(this.clubs, this.settings);
    const other = loaded.focus.clubId === main.iron ? main.driver : main.iron;
    return {
      clubId: loaded.focus.clubId,
      otherClubId: other === loaded.focus.clubId ? null : other,
      day: this.dayToday(loaded),
    };
  }

  /**
   * A new work visit's cue and how its cued balls show. The work cue once
   * there is one from an earlier day; until then the two pick cues take
   * turns, the one with fewer balls first (a coin when level).
   */
  visitCue(): {
    cue: { id: string; text: string } | null;
    cuedShowAfter: ShowAfter;
  } | null {
    const loaded = this.loaded;
    if (!loaded || this.waiting(loaded)) return null;
    const { progress, cues } = loaded;
    // the move's number after each cued ball until step 1 passes (§1)
    const cuedShowAfter: ShowAfter =
      progress.step1.passedOn === null ? 'ball' : 'visit';
    const work = progress.cueToday;
    if (work) {
      const cue = cues.find((c) => c.id === work.cueId);
      if (cue) return { cue: { id: cue.id, text: cue.text }, cuedShowAfter };
    }
    const picks = cues.filter((c) => c.role === 'pick');
    if (picks.length === 0) return { cue: null, cuedShowAfter };
    const count = (id: string): number =>
      progress.pick.counted.find((c) => c.cueId === id)?.balls ?? 0;
    const fewest = Math.min(...picks.map((c) => count(c.id)));
    const level = picks.filter((c) => count(c.id) === fewest);
    const pick = level[Math.floor(this.rng() * level.length)] ?? picks[0];
    return { cue: { id: pick.id, text: pick.text }, cuedShowAfter };
  }

  /** The golfer's pick when the cue pick couldn't tell; used from tomorrow. */
  chooseCue(cueId: string): Promise<void> {
    return this.serial(async () => {
      const loaded = await this.load();
      if (loaded?.progress.need?.kind !== 'choose-cue') return;
      const cue = loaded.cues.find((c) => c.id === cueId && c.role === 'pick');
      if (!cue) return;
      await this.data.createCue({
        focusId: loaded.focus.id,
        text: cue.text,
        role: 'work',
        decidedOn: practiceDayOf(this.now()),
        reason: 'your pick',
      });
    });
  }

  /** A new cue after a failed step 1, or one toned down; used from tomorrow. */
  writeCue(text: string): Promise<void> {
    return this.serial(async () => {
      const loaded = await this.load();
      const need = loaded?.progress.need;
      const words = text.trim();
      if (!loaded || !need || need.kind === 'choose-cue' || words === '') {
        return;
      }
      await this.data.createCue({
        focusId: loaded.focus.id,
        text: words,
        role: 'work',
        decidedOn: practiceDayOf(this.now()),
        reason:
          need.kind === 'tone-down'
            ? 'toned down: the cued balls went too far'
            : 'step 1 failed',
      });
    });
  }

  setCueInHead(sessionId: string, answer: CueInHead): Promise<void> {
    return this.serial(async () => {
      const session = this.loaded?.sessions.find((s) => s.id === sessionId);
      if (session?.visitKind !== 'work') return;
      await this.data.setCueInHead(sessionId, answer);
    });
  }

  wire(): FocusWire | null {
    const loaded = this.loaded;
    if (!loaded) return null;
    const { focus, cues, progress, sessions } = loaded;
    const move = MOVES[focus.move];
    const club = this.clubs.find((c) => c.id === focus.clubId);
    const textOf = (id: string): string =>
      cues.find((c) => c.id === id)?.text ?? '';
    const shown = move.shown;
    const spreadShown = Math.abs(
      shown(progress.scale.baseline + progress.scale.spread) -
        shown(progress.scale.baseline),
    );
    const day = this.dayToday(loaded);
    const lastLook = progress.step3.looks.at(-1)?.verdict;
    const nextLook = Array.from({ length: 5 }, (_, i) => day + i).find((d) =>
      isWeeklyLook(d),
    );
    const today = practiceDayOf(this.now());
    const lastWork = sessions
      .filter(
        (s) =>
          s.visitKind === 'work' &&
          s.endedAt !== null &&
          practiceDayOf(s.startedAt) === today,
      )
      .at(-1);
    const direction =
      Math.sign(progress.scale.target - progress.scale.baseline) || 1;
    const rawOf = (gain: number): number =>
      progress.scale.baseline + direction * gain * progress.scale.spread;
    return {
      clubName: club?.name ?? '',
      moveLabel: move.label,
      unit: move.unit,
      baseline: shown(progress.scale.baseline),
      target: shown(focus.target),
      spread: spreadShown,
      agreed: progress.agreed,
      startedDay: focus.startedDay,
      waiting: this.waiting(loaded),
      targetFrom: focus.targetFrom,
      bigChange: runsAsBigChange(progress.agreed, focus.rebuild),
      day,
      cues: cues.map((c) => ({
        id: c.id,
        text: c.text,
        role: c.role,
        decidedOn: c.decidedOn,
        reason: c.reason,
      })),
      pick: {
        status: progress.pick.verdict.status,
        counted: progress.pick.counted,
        chance:
          progress.pick.verdict.status === 'running'
            ? null
            : progress.pick.verdict.chance,
        decidedOn: progress.pick.decidedOn,
      },
      workCue: progress.cueToday
        ? {
            id: progress.cueToday.cueId,
            text: textOf(progress.cueToday.cueId),
            decidedOn: progress.cueToday.decidedOn,
          }
        : null,
      nextCue:
        progress.workCue && progress.workCue.cueId !== progress.cueToday?.cueId
          ? textOf(progress.workCue.cueId)
          : null,
      step1: {
        status:
          progress.step1.passedOn !== null
            ? 'passed'
            : // running while today's cue is unjudged and stays the cue
              progress.cueToday &&
                progress.workCue?.cueId === progress.cueToday.cueId &&
                !progress.step1.blocks.some(
                  (b) => b.cueId === progress.cueToday?.cueId,
                )
              ? 'running'
              : 'waiting',
        counted: progress.step1.counted,
        of: STEP1_BALLS,
        blocks: progress.step1.blocks.map((b) => ({
          cueText: textOf(b.cueId),
          day: b.day,
          status: b.verdict.status,
          pastHalfway: b.verdict.pastHalfway,
          tooFar: b.verdict.tooFar,
        })),
      },
      step2: {
        status:
          progress.step2.passedOn !== null
            ? 'passed'
            : progress.step1.passedOn !== null
              ? 'running'
              : 'waiting',
        counted: progress.step2.counted,
        of: STEP2_BALLS,
        blocks: progress.step2.blocks.map((b) => ({
          day: b.day,
          status: b.verdict.status,
          average: shown(rawOf(b.verdict.average)),
        })),
      },
      step3: {
        status:
          progress.step3.passedOn !== null
            ? 'passed'
            : lastLook && lastLook.status !== 'waiting'
              ? 'not-yet'
              : 'waiting',
        chance:
          lastLook && lastLook.status !== 'waiting' ? lastLook.chance : null,
        mornings: progress.step3.mornings,
        window: step3Window(progress.agreed),
        nextLook: progress.step3.passedOn === null ? (nextLook ?? null) : null,
      },
      learning: {
        halfway: progress.learning.halfway,
        shareNext10: progress.learning.shareNext10,
        changeSoFar:
          shown(rawOf(progress.learning.gainSoFar)) -
          shown(progress.scale.baseline),
        towardTarget: progress.learning.gainSoFar >= 0,
      },
      need: progress.need,
      afterVisit:
        lastWork && lastWork.cueInHead === null
          ? {
              sessionId: lastWork.id,
              cueText: lastWork.cueId ? textOf(lastWork.cueId) : null,
            }
          : null,
    };
  }
}
