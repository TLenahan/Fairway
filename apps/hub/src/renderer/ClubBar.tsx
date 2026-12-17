import { useEffect, useState } from 'react';

import type { Club, ShotIntent } from '@golf/types';

import { HubSnapshot } from '../shared/protocol';
import { clubColor } from './clubs';
import { elapsed } from './format';

export const INTENTS: ShotIntent[] = ['stock', 'draw', 'fade'];

const END_ARM_MS = 4000;

/**
 * The club in hand, as large as anything on screen: every shot is filed under
 * it, so it should be impossible to hit a ball without having seen it. The
 * intent and the session controls sit on the same strip because they are the
 * other two things that decide where a shot is filed.
 */
export function ClubBar({
  snapshot,
  activeClub,
  now,
  onPick,
  onIntent,
  onStart,
  onEnd,
}: {
  snapshot: HubSnapshot;
  activeClub: Club | null;
  now: number;
  onPick(): void;
  onIntent(intent: ShotIntent): void;
  onStart(): void;
  onEnd(): void;
}): React.JSX.Element {
  const session = snapshot.session;
  const inSession = session !== null && session.endedAt === null;
  const locked = inSession && session.focusClubId !== null;
  const kept = snapshot.shots.filter((shot) => !shot.discarded).length;
  const [endArmed, setEndArmed] = useState(false);

  useEffect(() => {
    if (!endArmed) return;
    const timer = window.setTimeout(() => setEndArmed(false), END_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [endArmed]);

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
            {locked ? 'Session club' : 'Club in hand'}
            {locked && <span className="tag">locked to session</span>}
          </span>
          <span className="club-now-name">
            {activeClub ? activeClub.name : 'No club selected'}
          </span>
        </span>
        <span className="club-now-action">
          Change <kbd>C</kbd>
        </span>
      </button>

      <div className="bar-group">
        <span className="bar-label">
          Intent <kbd>I</kbd>
        </span>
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
