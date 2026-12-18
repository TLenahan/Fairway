import { estimateFace } from '@golf/analytics';
import { FairwayState } from '@golf/store';
import { Club, Environment, visitStepFor, WristDevice } from '@golf/types';

import {
  ActiveVisitWire,
  DrillWire,
  HubSnapshot,
  LadderHelpWire,
  LadderVerdictWire,
  ShotRowDto,
  TrainingDayWire,
  FocusWire,
  StrokesWire,
  WedgeGameWire,
  WristCalibrationWire,
} from './shared/protocol';

/**
 * Enough for a whole training session (warmup + check + drill + transfer runs
 * ~60 balls) with room to spare, so the session's dispersion pattern is drawn
 * from every shot rather than the most recent few.
 */
export const MAX_SHOT_ROWS = 200;

export interface SnapshotExtras {
  clubs: Club[];
  wristCandidates: WristDevice[];
  environment: Environment;
  /** null when the hub runs without a wrist sensor */
  wristCalibration: WristCalibrationWire | null;
  trainingDay: TrainingDayWire | null;
  wedgeGame: WedgeGameWire | null;
  focus: FocusWire | null;
  strokes: StrokesWire | null;
  focusRefused: string | null;
  ladderHelp: LadderHelpWire | null;
  ladderVerdict: LadderVerdictWire | null;
  ladderWedges: boolean;
}

/** The visit in progress: how far along, and what the next ball is. */
export function activeVisitWire(
  state: FairwayState,
  clubs: readonly Club[],
  ladder: LadderHelpWire | null = null,
  ladderVerdict: LadderVerdictWire | null = null,
): ActiveVisitWire | null {
  const visit = state.activeVisit;
  if (!visit) return null;
  const ballsHit = state.sessionShots.filter((s) => !s.discarded).length;
  const step = visitStepFor(visit, ballsHit + 1);
  return {
    index: visit.index,
    kind: visit.kind,
    balls: visit.balls,
    ballsHit,
    nextIsTest: visit.testBalls.includes(ballsHit + 1),
    restrapNow:
      visit.restrapAfterBall !== null && ballsHit === visit.restrapAfterBall,
    next: step
      ? {
          clubName: clubs.find((c) => c.id === step.clubId)?.name ?? '',
          targetM: step.targetM,
          test: visit.testBalls.includes(ballsHit + 1),
          showAfter: step.showAfter,
        }
      : null,
    cue: visit.cue?.text ?? null,
    ladder,
    ladderVerdict,
  };
}

/** The ladder drill as the screen shows it. */
export function drillWire(state: FairwayState): DrillWire | null {
  const drill = state.drill;
  if (!drill) return null;
  return {
    wedges: drill.plan.wedges.map((w) => ({
      clubId: w.club.id,
      clubName: w.club.name,
      rungs: w.rungs,
    })),
    active: drill.active,
    lastRep: drill.lastRep,
  };
}

export function buildSnapshot(
  state: FairwayState,
  extras: SnapshotExtras,
): HubSnapshot {
  const clubById = new Map(extras.clubs.map((c) => [c.id, c]));
  const shots: ShotRowDto[] = state.sessionShots
    .slice(0, MAX_SHOT_ROWS)
    .map((shot) => {
      const club = clubById.get(shot.clubId);
      const estimate = club ? estimateFace(shot.measured, club.category) : null;
      return {
        id: shot.id,
        clubId: shot.clubId,
        clubName: club?.name ?? 'Unknown',
        capturedAt: shot.capturedAt,
        discarded: shot.discarded,
        ballSpeedMs: shot.measured.ball.speedMs,
        launchAngleDeg: shot.measured.ball.launchAngleDeg,
        launchDirectionDeg: shot.measured.ball.launchDirectionDeg,
        backspinRpm: shot.measured.ball.backspinRpm,
        sidespinRpm: shot.measured.ball.sidespinRpm,
        clubSpeedMs: shot.measured.club.speedMs,
        smashFactor: shot.measured.smashFactor,
        carryM: shot.flight?.carryM ?? null,
        totalM: shot.flight?.totalM ?? null,
        offlineM: shot.flight?.offlineM ?? null,
        curveM: shot.flight?.curveM ?? null,
        apexM: shot.flight?.apexM ?? null,
        descentDeg: shot.flight?.descentDeg ?? null,
        clubPathDeg: shot.measured.club.pathDeg,
        faceAngleDeg: shot.measured.club.faceAngleDeg,
        faceToPathDeg:
          shot.measured.club.faceAngleDeg !== null &&
          shot.measured.club.pathDeg !== null
            ? shot.measured.club.faceAngleDeg - shot.measured.club.pathDeg
            : null,
        attackAngleDeg: shot.measured.club.attackAngleDeg,
        dynamicLoftDeg: shot.measured.club.loftDeg,
        strikeHMm: shot.measured.club.faceImpactHMm,
        strikeVMm: shot.measured.club.faceImpactVMm,
        hasWrist: shot.wrist !== undefined,
        estFaceDeg: estimate?.faceDeg ?? null,
        estStrike: estimate?.strike ?? null,
        intent: shot.intent,
        warmup: shot.warmup,
        callHeight: shot.callHeight,
        callTargetM: shot.callTargetM,
        guessSide: shot.guessSide,
        guessDepth: shot.guessDepth,
        showAfter: shot.showAfter,
        ballModel: shot.ballModel,
        ballTempC: shot.ballTempC,
        visitBall: shot.visitBall,
        testBall: shot.testBall,
      };
    });

  return {
    connection: state.connection,
    device: state.device,
    ballReady: state.ballReady,
    session: state.session,
    activeClubId: state.activeClub?.id ?? null,
    activeIntent: state.activeIntent,
    activeCall: state.activeCall,
    showAfter: state.showAfter,
    ball: state.ball,
    dayTag: state.dayTag,
    dayEndedAt: state.dayEndedAt,
    clubs: extras.clubs,
    shots,
    wristConnection: state.wristConnection,
    wristDevice: state.wristDevice,
    wristBatteryPercent: state.wristBatteryPercent,
    wristAlert: state.wristAlert,
    wristCandidates: extras.wristCandidates,
    environment: extras.environment,
    wristCalibration: extras.wristCalibration,
    trainingDay: extras.trainingDay,
    activeVisit: activeVisitWire(
      state,
      extras.clubs,
      extras.ladderHelp,
      extras.ladderVerdict,
    ),
    wedgeGame: extras.wedgeGame,
    focus: extras.focus,
    strokes: extras.strokes,
    focusRefused: extras.focusRefused,
    drill: drillWire(state),
    wristArmed: state.wristHold?.armed ?? false,
    ladderWedges: extras.ladderWedges,
  };
}
