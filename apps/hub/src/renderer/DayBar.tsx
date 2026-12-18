import { useEffect, useState } from 'react';

import type { BallInUse, DayTag, ShowAfter } from '@golf/types';

import { HubSnapshot } from '../shared/protocol';

const SHOW_AFTER: { value: ShowAfter; label: string }[] = [
  { value: 'ball', label: 'each ball' },
  { value: 'visit', label: 'the visit' },
];

const DAY_TAGS: DayTag[] = ['normal', 'off'];

/**
 * The quieter settings, one thin strip: when numbers show, the ball in use
 * and its temperature, and whether today is a normal or an off day. The ball
 * and temperature are stamped on every shot; they never touch the flight
 * model (training design §10 row 10).
 */
export function DayBar({
  snapshot,
  hiddenCount,
  onShowAfter,
  onBall,
  onDayTag,
  onReveal,
}: {
  snapshot: HubSnapshot;
  hiddenCount: number;
  onShowAfter(showAfter: ShowAfter): void;
  onBall(ball: BallInUse): void;
  onDayTag(tag: DayTag | null): void;
  onReveal(): void;
}): React.JSX.Element {
  const ball = snapshot.ball;
  return (
    <div className="day-bar">
      <span className="bar-label">Numbers after</span>
      <div className="segmented small">
        {SHOW_AFTER.map(({ value, label }) => (
          <button
            key={value}
            className={value === snapshot.showAfter ? 'active' : ''}
            onClick={() => onShowAfter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {hiddenCount > 0 && (
        <button className="primary" onClick={onReveal}>
          Show {hiddenCount} hidden {hiddenCount === 1 ? 'ball' : 'balls'}
        </button>
      )}

      <span className="bar-label">Ball</span>
      <CommitInput
        value={ball.model ?? ''}
        placeholder="model"
        width="9em"
        onCommit={(text) => onBall({ ...ball, model: text.trim() || null })}
      />
      <CommitInput
        value={ball.tempC === null ? '' : String(ball.tempC)}
        placeholder="°C"
        width="4em"
        numeric
        onCommit={(text) => {
          const t = Number(text);
          onBall({
            ...ball,
            tempC: text.trim() === '' || !Number.isFinite(t) ? null : t,
          });
        }}
      />
      <span className="dim">°C</span>

      <span className="bar-label">Today</span>
      <div className="segmented small">
        {DAY_TAGS.map((tag) => (
          <button
            key={tag}
            className={tag === snapshot.dayTag ? 'active' : ''}
            onClick={() => onDayTag(tag === snapshot.dayTag ? null : tag)}
          >
            {tag} day
          </button>
        ))}
      </div>
    </div>
  );
}

/** A text box that only reports on blur or Enter. */
function CommitInput({
  value,
  placeholder,
  width,
  numeric = false,
  onCommit,
}: {
  value: string;
  placeholder: string;
  width: string;
  numeric?: boolean;
  onCommit(text: string): void;
}): React.JSX.Element {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className="day-input"
      style={{ width }}
      type={numeric ? 'number' : 'text'}
      placeholder={placeholder}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text !== value) onCommit(text);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        event.stopPropagation();
      }}
    />
  );
}
