import { useEffect, useRef } from 'react';

import {
  ActiveVisitWire,
  PlannedVisitWire,
  TrainingDayWire,
} from '../shared/protocol';
import { HumLine } from './HumLine';
import { HumPhrases, playOutcome } from './hum';

const KIND: Record<PlannedVisitWire['kind'], string> = {
  check: 'check',
  work: 'work',
  'wedge-game': 'wedge game',
  free: 'free visit',
};

export function visitName(visit: PlannedVisitWire): string {
  if (visit.kind === 'free') return 'Free visit';
  if (visit.kind === 'wedge-game') return 'Wedge game';
  return `${visit.clubName ?? 'Club'} ${KIND[visit.kind]}`;
}

const yards = (m: number): number => Math.round(m / 0.9144);

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Today's visits (training design §1): what each is, which are done, and
 * the one to start next, no earlier than half an hour after the last.
 * During a visit: how far along, and whether the next ball is a test ball.
 */
export function PlanBar({
  plan,
  visit,
  now,
  phrases,
  armed,
  onStart,
  onEndVisit,
  onWorkVisits,
}: {
  plan: TrainingDayWire;
  visit: ActiveVisitWire | null;
  now: number;
  phrases: HumPhrases;
  armed: boolean;
  onStart(index: number): void;
  onEndVisit(): void;
  /** choose two or three work visits a day */
  onWorkVisits(count: 2 | 3): void;
}): React.JSX.Element {
  const current = visit
    ? (plan.visits.find((v) => v.index === visit.index) ?? null)
    : null;
  const next = plan.visits.find((v) => v.status === 'next') ?? null;
  const early = plan.nextFrom !== null && now < plan.nextFrom;
  const overLimit = plan.freeBallsLeft === 0;

  // the ladder's instant response to a wedge-game swing, once each
  const verdict = visit?.ladderVerdict ?? null;
  const heard = useRef<string | null>(verdict?.shotId ?? null);
  useEffect(() => {
    if (!verdict || verdict.shotId === heard.current) return;
    heard.current = verdict.shotId;
    playOutcome(verdict.outcome);
  });

  return (
    <div className="plan-bar">
      <div className="plan-row">
        <span className="bar-label">
          Day {plan.day}
          {plan.phase === 'baseline' &&
            ` · baseline ${plan.day} of ${plan.baselineDays}`}
          {plan.phase === 'focus' && ' · focus'}
        </span>
        <ol className="plan-visits">
          {plan.visits.map((v) => (
            <li key={v.index} className={`plan-visit ${v.status}`}>
              <span className="plan-index">{v.index}</span>
              {visitName(v)}
              {v.balls !== null && <span className="dim"> · {v.balls}</span>}
              {v.status === 'waiting' && (
                <span className="dim"> · waiting</span>
              )}
            </li>
          ))}
        </ol>
        <span className="plan-balls dim">
          {plan.ballsToday} balls today
          {plan.ballLimit !== null && ` · limit ${plan.ballLimit}`}
          {plan.visitStats.usualMin !== null &&
            ` · visits usually ${Math.round(plan.visitStats.usualMin)} min`}
          {plan.visitStats.perDay !== null &&
            `, ${plan.visitStats.perDay.toFixed(1)} a day`}
        </span>
      </div>

      {plan.offMorning && (
        <div className="plan-row dim">
          <span>
            An off morning: {plan.offMorning.measure} speed{' '}
            {Math.round(plan.offMorning.dropMph)} mph below your usual. It still
            counts.
          </span>
        </div>
      )}
      {plan.offerTwoWorkVisits && (
        <div className="plan-row">
          <span>
            Most of your last {plan.visitStats.days} days had fewer visits than
            planned. A day with two work visits takes 5 balls and about 6
            minutes off; the change then needs a few more days per step.
          </span>
          <button className="compact" onClick={() => onWorkVisits(2)}>
            Two work visits a day
          </button>
        </div>
      )}
      {plan.workVisits === 2 && plan.phase === 'focus' && (
        <div className="plan-row dim">
          <span>Two work visits a day.</span>
          <button className="compact" onClick={() => onWorkVisits(3)}>
            Back to three
          </button>
        </div>
      )}

      {visit && current ? (
        <div className="plan-row now">
          <strong>
            Visit {visit.index}: {visitName(current)}
          </strong>
          <span>
            {visit.balls !== null
              ? `ball ${Math.min(visit.ballsHit + 1, visit.balls)} of ${visit.balls}`
              : `${visit.ballsHit} balls`}
          </span>
          {visit.next && (
            <span>
              {visit.next.clubName}
              {visit.next.targetM !== null &&
                ` to ${yards(visit.next.targetM)} yd`}
            </span>
          )}
          {visit.nextIsTest && (
            <span className="test-ball">
              {current.kind === 'wedge-game'
                ? 'Test ball: the last practice day’s target, no help'
                : current.kind === 'work'
                  ? 'Ball 1: a few plain practice swings, then no cue'
                  : 'Test ball: your stock shot, no cue'}
            </span>
          )}
          {!visit.nextIsTest && visit.cue && (
            <span className="cue">Hum: {visit.cue}</span>
          )}
          {visit.ladder && (
            <span className="cue">
              {visit.ladder.angleDeg !== null
                ? `Lead wrist ${Math.round(visit.ladder.angleDeg)}° at the top`
                : 'Swing for the carry'}
            </span>
          )}
          {visit.ladder?.hum && (
            <HumLine hum={visit.ladder.hum} phrases={phrases} armed={armed} />
          )}
          {verdict && (
            <span className={`ladder-rep ${verdict.outcome}`}>
              Last swing {Math.round(verdict.topAngleDeg)}°
              {verdict.outcome === 'match'
                ? ': on it'
                : verdict.outcome === 'over'
                  ? ': too far'
                  : verdict.outcome === 'under'
                    ? ': short'
                    : ''}
            </span>
          )}
          {(visit.next?.showAfter ?? current.showAfter) === 'visit' ? (
            <span className="dim">numbers after the visit</span>
          ) : (
            <span className="dim">numbers after each ball</span>
          )}
          <button className="compact" onClick={onEndVisit}>
            End visit
          </button>
        </div>
      ) : (
        next && (
          <div className="plan-row">
            {plan.visits
              .filter((v) => v.status === 'waiting' && v.note !== null)
              .slice(0, 1)
              .map((v) => (
                <span key={v.index} className="dim">
                  {visitName(v)}: {v.note}
                </span>
              ))}
            {plan.setupPhoto && plan.visits[0]?.status === 'next' && (
              <span className="dim">
                Setup photo today: one address photo from the tripod.
              </span>
            )}
            {early && plan.nextFrom !== null && (
              <span className="dim">
                Next visit from {clock(plan.nextFrom)}
              </span>
            )}
            {next.kind === 'free' && plan.freeBallsLeft !== null && (
              <span className="dim">
                {overLimit
                  ? 'Today’s ball limit is reached.'
                  : `Up to ${plan.freeBallsLeft} balls, to keep today near your usual.`}
              </span>
            )}
            <button
              className={early ? 'compact' : 'compact primary'}
              disabled={overLimit && next.kind === 'free'}
              onClick={() => onStart(next.index)}
            >
              Start visit {next.index}: {visitName(next)}
            </button>
          </div>
        )
      )}

      {visit?.restrapNow && (
        <div className="banner">
          <span>
            Halfway: take the wrist sensor off, strap it on again and
            recalibrate before ball {visit.ballsHit + 1}.
          </span>
        </div>
      )}

      {plan.tomorrow && (
        <div className="plan-row dim">
          Tomorrow, day {plan.tomorrow.day}:{' '}
          {plan.tomorrow.visits.map(visitName).join(' · ')}
        </div>
      )}
    </div>
  );
}
