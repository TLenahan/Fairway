import { useEffect, useState } from 'react';

import type { ActiveCall, CallHeight, Club, ShotIntent } from '@golf/types';

import { HubSnapshot } from '../shared/protocol';
import { clubColor } from './clubs';
import { elapsed, M_TO_YD } from './format';

export const INTENTS: ShotIntent[] = ['stock', 'draw', 'fade'];
export const HEIGHTS: CallHeight[] = ['low', 'stock', 'high'];

const END_ARM_MS = 4000;

/**
 * The club in hand, as large as anything on screen: every shot is filed under
 * it, so it should be impossible to hit a ball without having seen it. The
 * call (shape, height, target carry) and the session controls sit on the
 * same strip because they are the other things that decide where a shot is
 * filed.
 */
export function ClubBar({
  snapshot,
  activeClub,
  now,
  onPick,
  onIntent,
  onCall,
  onStart,
  onEnd,
}: {
  snapshot: HubSnapshot;
  activeClub: Club | null;
  now: number;
  onPick(): void;
  onIntent(intent: ShotIntent): void;
  onCall(call: ActiveCall): void;
  onStart(): void;
  onEnd(): void;
}): React.JSX.Element {
  const session = snapshot.session;
  const inSession = session !== null && session.endedAt === null;
  const focused = inSession && session.focusClubId !== null;
  const kept = snapshot.shots.filter((shot) => !shot.discarded).length;
  const [endArmed, setEndArmed] = useState(false);

  useEffect(() => {
    if (!endArmed) return;
    const timer = window.setTimeout(() => setEndArmed(false), END_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [endArmed]);

  const call = snapshot.activeCall;

  const color = activeClub
    ? clubColor(snapshot.clubs, activeClub.id)
    : 'var(--faint)';

  return (
    <div className="club-bar">
      <button
        className={`club-now${activeClub ? '' : ' missing'}`}
        onClick={onPick}
        title="Change club (C)"
        style={{ borderColor: color }}
      >
        <span className="club-now-color" style={{ background: color }} />
        <span className="club-now-text">
          <span className="club-now-label">
            Club in hand
            {focused && <span className="tag">focus block</span>}
          </span>
          <span className="club-now-name">
            {activeClub ? activeClub.name : 'No club selected'}
          </span>
        </span>
        <span className="club-now-action">
          Change <kbd>C</kbd>
        </span>
      </button>

      <div className="bar-group call-group">
        <span className="bar-label">
          Call <kbd>I</kbd>
        </span>
        <div className="call-row">
          <div className="segmented">
            {INTENTS.map((intent) => (
              <button
                key={intent}
                className={intent === snapshot.activeIntent ? 'active' : ''}
                onClick={() => onIntent(intent)}
              >
                {intent}
              </button>
            ))}
          </div>
          <div className="segmented small">
            {HEIGHTS.map((height) => (
              <button
                key={height}
                className={height === call.height ? 'active' : ''}
                onClick={() => onCall({ ...call, height })}
              >
                {height}
              </button>
            ))}
          </div>
          <TargetInput
            targetM={call.targetM}
            onChange={(targetM) => onCall({ ...call, targetM })}
          />
        </div>
      </div>

      <div className="bar-group session-box">
        {inSession ? (
          <>
            <div className="session-stats">
              <span className="session-count">{kept}</span>
              <span className="dim">
                shots · {elapsed(session.startedAt, now)}
              </span>
            </div>
            <button
              className={endArmed ? 'danger' : ''}
              onClick={() => {
                if (endArmed) {
                  setEndArmed(false);
                  onEnd();
                } else {
                  setEndArmed(true);
                }
              }}
            >
              {endArmed ? 'Click again to end' : 'End session'}
            </button>
          </>
        ) : (
          <>
            <span className="dim">No session running</span>
            <button
              className="primary"
              disabled={activeClub === null}
              onClick={onStart}
            >
              Start session <kbd>Enter</kbd>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Target carry in yards; empty = no target called. Commits on blur or
    Enter, so a half-typed number is never stamped on a ball. */
function TargetInput({
  targetM,
  onChange,
}: {
  targetM: number | null;
  onChange(targetM: number | null): void;
}): React.JSX.Element {
  const shown = targetM === null ? '' : String(Math.round(targetM * M_TO_YD));
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  const commit = (): void => {
    const yards = Number(text);
    const next =
      text.trim() === '' || !Number.isFinite(yards) || yards <= 0
        ? null
        : yards / M_TO_YD;
    if (next === null && targetM === null) return setText('');
    if (
      next !== null &&
      targetM !== null &&
      Math.round(next * M_TO_YD) === Math.round(targetM * M_TO_YD)
    )
      return;
    onChange(next);
  };

  return (
    <label className="target-input">
      <input
        type="number"
        min={1}
        inputMode="numeric"
        placeholder="—"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          event.stopPropagation();
        }}
      />
      <span className="dim">yd</span>
    </label>
  );
}
