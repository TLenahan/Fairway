import { useState } from 'react';

import type { GuessDepth, GuessSide } from '@golf/types';

import { ShotRowDto } from '../shared/protocol';

const SIDES: { value: GuessSide; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'straight', label: 'Straight' },
  { value: 'right', label: 'Right' },
];

const DEPTHS: { value: GuessDepth; label: string }[] = [
  { value: 'short', label: 'Short' },
  { value: 'on', label: 'On' },
  { value: 'long', label: 'Long' },
];

/**
 * Guess it (training design §1): where the last ball went, before seeing
 * anything. One tap a row; skipping leaves no guess. Taps are held here
 * as well as sent, so two quick taps never undo each other before the hub
 * answers. Keyed on the ball, so the next ball starts blank.
 */
export function GuessCard({
  shot,
  onGuess,
  onSkip,
}: {
  shot: ShotRowDto;
  onGuess(side: GuessSide | null, depth: GuessDepth | null): void;
  onSkip(): void;
}): React.JSX.Element {
  const [side, setSide] = useState(shot.guessSide);
  const [depth, setDepth] = useState(shot.guessDepth);
  return (
    <section className="guess-card card">
      <span className="bar-label">
        {shot.visitBall !== null ? `Ball ${shot.visitBall}` : 'Last ball'}: your
        guess
      </span>
      <div className="segmented small">
        {SIDES.map(({ value, label }) => (
          <button
            key={value}
            className={side === value ? 'active' : ''}
            onClick={() => {
              setSide(value);
              onGuess(value, depth);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="segmented small">
        {DEPTHS.map(({ value, label }) => (
          <button
            key={value}
            className={depth === value ? 'active' : ''}
            onClick={() => {
              setDepth(value);
              onGuess(side, value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <button className="compact" onClick={onSkip}>
        Skip
      </button>
    </section>
  );
}
