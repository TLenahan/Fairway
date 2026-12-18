import type { Prediction } from '@golf/types';

import { WedgeGameWire } from '../shared/protocol';

const PREDICTIONS: { value: Prediction; label: string }[] = [
  { value: 'A', label: 'A wins' },
  { value: 'B', label: 'B wins' },
  { value: 'same', label: 'No difference' },
];

const pct = (x: number): number => Math.round(Math.abs(x) * 100);

/**
 * The wedge game's question (training design §5): your prediction before it
 * starts, how many pairs are in while it runs (never how it is going), and
 * the one verdict once all are in. `full`: the Insights card, with your
 * wedges' full carries; otherwise only what needs you now.
 */
export function ExperimentCard({
  game,
  full,
  onPredict,
  onClose,
}: {
  game: WedgeGameWire;
  full: boolean;
  onPredict(prediction: Prediction): void;
  onClose(): void;
}): React.JSX.Element | null {
  const q = game.question;
  if (!full && game.stage !== 'predict' && game.stage !== 'verdict') {
    return null;
  }
  const options = q && (
    <ul className="experiment-options">
      <li>
        <strong>A</strong> {q.a}
      </li>
      <li>
        <strong>B</strong> {q.b}
      </li>
    </ul>
  );
  return (
    <section className={full ? 'card experiment' : 'card experiment live'}>
      <h2>Wedge game{q ? `: question ${q.number}` : ''}</h2>
      {game.stage === 'predict' && q && (
        <>
          <p>
            {q.ask} Your guess first, before it starts. Each day the coin gives
            one target A and the other B; you see which when the visit starts.
          </p>
          {options}
          <div className="segmented small">
            {PREDICTIONS.map(({ value, label }) => (
              <button key={value} onClick={() => onPredict(value)}>
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {game.stage === 'running' && q && (
        <>
          <p>{q.ask}</p>
          {options}
          <p className="dim">
            {game.pairsDone} of {game.pairsNeeded} days in. How it&rsquo;s going
            stays hidden until the end: looking early makes false wins.
          </p>
        </>
      )}
      {game.stage === 'verdict' && q && game.verdict && (
        <>
          <p>{q.ask}</p>
          {options}
          <p>
            <strong>
              {game.verdict.kind === 'better' &&
                `${game.verdict.option} is better. Use it.`}
              {game.verdict.kind === 'leaning' &&
                `Leaning ${game.verdict.option}: ${pct(
                  game.verdict.option === 'B'
                    ? game.verdict.chanceB
                    : 1 - game.verdict.chanceB,
                )}% likely the better one. Use it unless you dislike it.`}
              {game.verdict.kind === 'none' &&
                'No clear difference. Pick the one you prefer.'}
            </strong>
          </p>
          <p className="dim">
            Next-day error with B was {pct(game.verdict.differenceB)}%{' '}
            {game.verdict.differenceB <= 0 ? 'smaller' : 'larger'} than with A,
            over {game.verdict.pairs} days. Your prediction:{' '}
            {game.prediction === 'same'
              ? 'no difference'
              : `${game.prediction ?? '–'} wins`}
            .
          </p>
          <button className="compact primary" onClick={onClose}>
            Done
          </button>
        </>
      )}
      {game.stage === 'plain' && (
        <p className="dim">
          No question running: fresh targets each day, tested the next.
        </p>
      )}
      {full && (
        <p className="dim">
          Full carry:{' '}
          {game.wedges
            .map(
              (w) =>
                `${w.clubName} ${
                  w.fullCarryM === null
                    ? 'not yet'
                    : `${Math.round(w.fullCarryM / 0.9144)} yd`
                }`,
            )
            .join(' · ')}
        </p>
      )}
      {game.notReady && game.stage !== 'predict' && (
        <p className="dim">{game.notReady}</p>
      )}
    </section>
  );
}
