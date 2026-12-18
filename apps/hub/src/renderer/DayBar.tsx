import { useEffect, useState } from 'react';

import type { BallInUse, DayTag, ShowAfter } from '@golf/types';

import { HubSnapshot } from '../shared/protocol';

const SHOW_AFTER: { value: ShowAfter; label: string }[] = [
  { value: 'ball', label: 'each ball' },
  { value: 'visit', label: 'the visit' },
];

const DAY_TAGS: DayTag[] = ['normal', 'off'];

const END_ARM_MS = 4000;

const toF = (c: number): number => (c * 9) / 5 + 32;
const toC = (f: number): number => ((f - 32) * 5) / 9;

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
  onEndDay,
}: {
  snapshot: HubSnapshot;
  hiddenCount: number;
  onShowAfter(showAfter: ShowAfter): void;
  onBall(ball: BallInUse): void;
  onDayTag(tag: DayTag | null): void;
  onReveal(): void;
  onEndDay(): void;
}): React.JSX.Element {
  const ball = snapshot.ball;
  // the next ball's own rule where the visit sets it ball by ball
  const visitShowAfter =
    snapshot.activeVisit && snapshot.activeVisit.kind !== 'free'
      ? (snapshot.activeVisit.next?.showAfter ??
        snapshot.trainingDay?.visits.find(
          (v) => v.index === snapshot.activeVisit?.index,
        )?.showAfter ??
        null)
      : null;
  const [endArmed, setEndArmed] = useState(false);
  useEffect(() => {
    if (!endArmed) return;
    const timer = window.setTimeout(() => setEndArmed(false), END_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [endArmed]);
  return (
    <div className="day-bar">
      <span className="bar-label">Numbers after</span>
      {visitShowAfter !== null ? (
        // a planned visit sets its own: test balls never show early
        <span className="dim">
          {visitShowAfter === 'visit' ? 'the visit' : 'each ball'} (the
          visit&rsquo;s rule)
        </span>
      ) : (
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
      )}
      {hiddenCount > 0 && visitShowAfter === null && (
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
      {/* entered and shown in °F; stored in °C like every other number */}
      <CommitInput
        value={ball.tempC === null ? '' : String(Math.round(toF(ball.tempC)))}
        placeholder="°F"
        width="4em"
        numeric
        onCommit={(text) => {
          const f = Number(text);
          onBall({
            ...ball,
            tempC: text.trim() === '' || !Number.isFinite(f) ? null : toC(f),
          });
        }}
      />
      <span className="dim">°F</span>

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

      <span className="day-end">
        {snapshot.dayEndedAt !== null ? (
          <span className="dim">Today ended</span>
        ) : (
          <button
            className={endArmed ? 'danger' : ''}
            title="After your last visit: ends the session and releases the coach recap and Insights"
            onClick={() => {
              if (endArmed) {
                setEndArmed(false);
                onEndDay();
              } else {
                setEndArmed(true);
              }
            }}
          >
            {endArmed ? 'Click again to end today' : 'End practice day'}
          </button>
        )}
      </span>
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
