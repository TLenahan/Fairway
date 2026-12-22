import { useState } from 'react';

import type { Move } from '@golf/types';

import { HubCommand, MissWire, StrokesWire } from '../shared/protocol';

const two = (x: number): string => x.toFixed(2);
const one = (x: number): string => x.toFixed(1);
const pct = (x: number): number => Math.round(x * 100);

const kindWord = (m: MissWire): string =>
  m.kind === 'average' ? 'it’s an average, so' : 'it’s a spread, so';

/** A miss's row: its club and miss together, as two clubs share miss ids. */
const keyOf = (m: { clubId: string; id: string | null }): string =>
  `${m.clubId}:${m.id ?? ''}`;

/** "Miss: starts 3.0° right of your call on average." */
function missLine(m: MissWire): string {
  if (m.kind === 'spread')
    return `varies ${one(m.now)}${m.unit} ball to ball (one spread).`;
  return `averages ${one(Math.abs(m.now))}${m.unit} ${m.now >= 0 ? 'right' : 'left'} of your call.`;
}

/** "costs about 0.6 strokes a round (could be 0.3 to 1.0)" */
function costLine(m: MissWire): string {
  return `costs about ${two(m.cost)} strokes a round (could be ${two(m.costRange[0])} to ${two(m.costRange[1])}); ${kindWord(m)} about ${pct(m.share)}% should come back in 10 days. Value ${two(m.value)}.`;
}

/**
 * What to work on next (training design §3, "Every focus change comes with
 * its reasons"): the misses ranked by value, the moves your own balls back
 * for the one you pick, and two cues for the quick cue pick. The focus
 * starts tomorrow.
 */
export function StrokesCard({
  strokes,
  refused,
  send,
}: {
  strokes: StrokesWire;
  refused: string | null;
  send(command: HubCommand): void;
}): React.JSX.Element {
  const [picked, setPicked] = useState<string | null>(null);
  const [choice, setChoice] = useState<Move | 'coach' | null>(null);
  const [coachMove, setCoachMove] = useState<Move>('path');
  // the coach's lesson (§12): which way, how much, when, and a rebuild
  const [fromLesson, setFromLesson] = useState(false);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [amount, setAmount] = useState('');
  const [lessonDate, setLessonDate] = useState('');
  const [rebuild, setRebuild] = useState(false);
  const [cueA, setCueA] = useState('');
  const [cueB, setCueB] = useState('');

  if (strokes.lessonWaiting) {
    const { date, needed, waitingFor } = strokes.lessonWaiting;
    return (
      <section className="card dim">
        {waitingFor === 'mornings'
          ? `Your lesson’s focus waits for 10 mornings after the lesson on ${date}: ${needed} to go.`
          : `Your lesson’s wrist move waits for the strap-on test: ${needed} more ${needed === 1 ? 'day' : 'days'} that count.`}{' '}
        It starts the day after.
      </section>
    );
  }
  if (strokes.daysLeft > 0 && !strokes.chosen) {
    return (
      <section className="card dim">
        What to work on comes after the baseline: {strokes.daysLeft} more
        practice {strokes.daysLeft === 1 ? 'day' : 'days'}.
      </section>
    );
  }
  // a miss that costs nothing measurable isn't worth a row
  const priced = strokes.misses.filter((m) => m.cost >= 0.01);
  const unpriced = strokes.misses.length - priced.length;
  if (!strokes.ranking) {
    return (
      <section className="card dim">
        Working out what to work on from your last 10 mornings&hellip;
      </section>
    );
  }
  if (priced.length === 0) {
    return (
      <section className="card dim">
        Not enough check balls with a flight to price your misses yet.
      </section>
    );
  }

  const chosen = strokes.chosen;
  const [first, second] = priced;
  const miss =
    priced.find(
      (m) =>
        keyOf(m) ===
        (chosen ? keyOf({ clubId: chosen.clubId, id: chosen.missId }) : picked),
    ) ?? first;
  const nextBest = miss === first ? second : first;
  const offered =
    choice !== 'coach' ? miss.moves.find((m) => m.move === choice) : undefined;
  const move =
    choice === 'coach' ? coachMove : (offered?.move ?? miss.moves[0]?.move);
  const lessonOn = fromLesson || choice === 'coach';
  const amountValue = amount.trim() === '' ? null : Number(amount);
  const lessonReady =
    lessonDate !== '' &&
    (amountValue === null || (Number.isFinite(amountValue) && amountValue > 0));
  const ready =
    move !== undefined &&
    (!lessonOn || lessonReady) &&
    cueA.trim() !== '' &&
    cueB.trim() !== '';
  const unitOf = (m: Move): string =>
    strokes.allMoves.find((x) => x.move === m)?.unit ?? '';

  return (
    <section className="card strokes">
      <h2>
        {chosen ? `New focus from tomorrow: ${miss.label}` : 'What to work on'}
      </h2>
      {!chosen && (
        <p>
          <strong>Suggested: {first.label}</strong> ({first.kind}).
        </p>
      )}
      <p>
        <strong>Miss:</strong> {miss.label} {missLine(miss)}
      </p>
      <p>
        <strong>Why this one:</strong> {costLine(miss)}
      </p>
      {nextBest && (
        <p>
          <strong>{miss === first ? 'Next best' : 'Ranked first'}:</strong>{' '}
          {nextBest.label} ({nextBest.kind}): {costLine(nextBest)}
        </p>
      )}
      <p>
        <strong>Why now:</strong> your 10 baseline days are done, and this ranks
        your last 10 mornings.
      </p>
      <p>
        <strong>What would change this:</strong> logged rounds showing a
        different miss, or the move failing its steps.
      </p>
      <p className="dim">
        <strong>What I can&rsquo;t see:</strong> putting, chipping, sand, the
        course. Strokes are against a tour table on a made-up hole: a rough
        guide to order, not a target.
      </p>

      {chosen ? (
        <p className="dim">
          Starts {chosen.startedDay}. The focus card below has the move and the
          cue pick.
        </p>
      ) : (
        <>
          <table className="strokes-table">
            <thead>
              <tr>
                <th>Miss</th>
                <th>Strokes a round</th>
                <th>Back in 10 days</th>
                <th>Value</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {priced.map((m) => (
                <tr key={keyOf(m)} className={m === miss ? 'chosen' : ''}>
                  <td>
                    {m.label} ({m.kind})
                  </td>
                  <td>
                    {two(m.cost)} ({two(m.costRange[0])}–{two(m.costRange[1])})
                  </td>
                  <td>{pct(m.share)}%</td>
                  <td>{two(m.value)}</td>
                  <td>
                    <button
                      className="small"
                      onClick={() => {
                        setPicked(keyOf(m));
                        setChoice(null);
                      }}
                    >
                      {m === miss ? 'Chosen' : 'Choose'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {unpriced > 0 && (
            <p className="dim">
              {unpriced} other {unpriced === 1 ? 'miss costs' : 'misses cost'}{' '}
              nothing measurable on these balls.
            </p>
          )}

          <h3>The move for {miss.label}</h3>
          {miss.moves.length === 0 && (
            <p className="dim">
              Your good and bad balls don&rsquo;t back any move for this miss.
              You can set one with your coach.
            </p>
          )}
          <div className="strokes-moves">
            {miss.moves.map((o) => (
              <label key={o.move}>
                <input
                  type="radio"
                  name="move"
                  checked={move === o.move && choice !== 'coach'}
                  onChange={() => setChoice(o.move)}
                />{' '}
                {o.label}: {one(o.baseline)}
                {o.unit} now, {one(o.target)}
                {o.unit} on your good balls (spread {one(o.spread)}
                {o.unit})
              </label>
            ))}
            <label>
              <input
                type="radio"
                name="move"
                checked={choice === 'coach'}
                onChange={() => setChoice('coach')}
              />{' '}
              Another move, from your coach&rsquo;s lesson:{' '}
              <select
                value={coachMove}
                onChange={(e) => {
                  const picked = strokes.allMoves.find(
                    (x) => x.move === e.target.value,
                  );
                  if (picked) setCoachMove(picked.move);
                  setChoice('coach');
                }}
              >
                {strokes.allMoves.map((x) => (
                  <option key={x.move} value={x.move}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <h3>Your coach&rsquo;s lesson</h3>
          <div className="strokes-moves">
            <label>
              <input
                type="checkbox"
                checked={lessonOn}
                disabled={choice === 'coach'}
                onChange={(e) => setFromLesson(e.target.checked)}
              />{' '}
              This move comes from a lesson
            </label>
            {lessonOn && (
              <>
                <label>
                  The coach wants it{' '}
                  <select
                    value={direction}
                    onChange={(e) =>
                      setDirection(e.target.value === '1' ? 1 : -1)
                    }
                  >
                    <option value={1}>higher</option>
                    <option value={-1}>lower</option>
                  </select>{' '}
                  by{' '}
                  <input
                    className="narrow"
                    inputMode="decimal"
                    placeholder="any"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                  {move !== undefined && unitOf(move)}
                </label>
                <label>
                  Lesson date{' '}
                  <input
                    type="date"
                    value={lessonDate}
                    onChange={(e) => setLessonDate(e.target.value)}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={rebuild}
                    onChange={(e) => setRebuild(e.target.checked)}
                  />{' '}
                  The coach calls it a rebuild
                </label>
              </>
            )}
          </div>

          <h3>Two cues to try</h3>
          <p className="dim">
            A few words you can hum through the swing, from how your good swings
            feel. The first two days alternate them, and the closer one stays.
          </p>
          <div className="focus-cue-form">
            <input
              maxLength={strokes.cueMaxChars}
              placeholder="First cue"
              value={cueA}
              onChange={(e) => setCueA(e.target.value)}
            />
            <input
              maxLength={strokes.cueMaxChars}
              placeholder="Second cue"
              value={cueB}
              onChange={(e) => setCueB(e.target.value)}
            />
          </div>
          <p>
            <button
              className="primary"
              disabled={!ready}
              onClick={() => {
                if (move === undefined) return;
                send({
                  cmd: 'startFocus',
                  clubId: miss.clubId,
                  missId: miss.id,
                  move,
                  lesson: lessonOn
                    ? {
                        date: lessonDate,
                        direction,
                        amount: amountValue,
                        rebuild,
                      }
                    : null,
                  cues: [cueA, cueB],
                });
              }}
            >
              Start from tomorrow
            </button>
          </p>
          {refused && <p className="warn">{refused}</p>}
        </>
      )}
    </section>
  );
}
