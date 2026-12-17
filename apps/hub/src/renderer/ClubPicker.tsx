import { useState } from 'react';

import type { Club } from '@golf/types';

import { bagOrder, CATEGORY_LABEL, CATEGORY_ORDER, clubColor } from './clubs';
import { useKeys } from './use-keys';

const COLUMNS = 4;

/**
 * The bag, big. Shots are filed under the active club and a wrong club
 * corrupts that club's statistics, so choosing one is a deliberate act:
 * arrows and Enter, or a click, and the choice is confirmed back full-screen.
 *
 * `switching` is the focused-session case: every statistic keys on (club,
 * intent), so a session is about one club and changing it ends the session
 * (which recaps that club's work) and opens a new one. That costs a second
 * confirmation, stated in plain words, rather than happening on one click.
 */
export function ClubPicker({
  clubs,
  activeClubId,
  switching,
  sessionShots,
  shotsByClub,
  onChoose,
  onClose,
}: {
  clubs: Club[];
  activeClubId: string | null;
  switching: boolean;
  sessionShots: number;
  shotsByClub: Map<string, number>;
  onChoose(clubId: string): void;
  onClose(): void;
}): React.JSX.Element {
  const bag = bagOrder(clubs);
  const [cursor, setCursor] = useState(
    Math.max(
      0,
      bag.findIndex((club) => club.id === activeClubId),
    ),
  );
  const [pending, setPending] = useState<Club | null>(null);

  // bag indices laid out as the grid draws them
  const rows: number[][] = [];
  for (const category of CATEGORY_ORDER) {
    const indices = bag
      .map((club, index) => ({ club, index }))
      .filter(({ club }) => club.category === category)
      .map(({ index }) => index);
    for (let i = 0; i < indices.length; i += COLUMNS) {
      rows.push(indices.slice(i, i + COLUMNS));
    }
  }

  const choose = (club: Club): void => {
    if (club.id === activeClubId) {
      onClose();
    } else if (switching) {
      setPending(club);
    } else {
      onChoose(club.id);
    }
  };

  useKeys((event) => {
    if (pending) {
      if (event.key === 'Enter') onChoose(pending.id);
      else if (event.key === 'Escape') setPending(null);
      else return false;
      return true;
    }
    const move = (delta: number): void =>
      setCursor((c) => Math.max(0, Math.min(bag.length - 1, c + delta)));
    // Up and down follow the grid as drawn: rows break at each category.
    const vertical = (direction: number): void =>
      setCursor((c) => {
        const r = rows.findIndex((row) => row.includes(c));
        const target = rows[r + direction];
        if (r < 0 || !target) return c;
        return target[Math.min(rows[r].indexOf(c), target.length - 1)];
      });
    switch (event.key) {
      case 'ArrowLeft':
        move(-1);
        return true;
      case 'ArrowRight':
        move(1);
        return true;
      case 'ArrowUp':
        vertical(-1);
        return true;
      case 'ArrowDown':
        vertical(1);
        return true;
      case 'Enter':
        if (bag[cursor]) choose(bag[cursor]);
        return true;
      case 'Escape':
      case 'c':
        onClose();
        return true;
      default:
        return false;
    }
  });

  const current = clubs.find((club) => club.id === activeClubId) ?? null;

  return (
    <div className="overlay" onClick={onClose}>
      <div className="picker" onClick={(e) => e.stopPropagation()}>
        {pending ? (
          <div className="confirm">
            <div
              className="confirm-swatch"
              style={{ background: clubColor(clubs, pending.id) }}
            />
            <h1>Switch to {pending.name}?</h1>
            <p>
              This ends the current {current?.name ?? ''} session
              {sessionShots > 0 && ` (${sessionShots} shots, all saved)`} and
              starts a new session on {pending.name}. Every statistic is kept
              per club, so one session stays on one club.
            </p>
            <div className="row center">
              <button
                className="primary big"
                onClick={() => onChoose(pending.id)}
              >
                End session &amp; switch <kbd>Enter</kbd>
              </button>
              <button className="big" onClick={() => setPending(null)}>
                Back <kbd>Esc</kbd>
              </button>
            </div>
          </div>
        ) : (
          <>
            <header className="picker-head">
              <h1>
                {switching
                  ? 'Change session club'
                  : 'Choose the club in your hand'}
              </h1>
              <span className="dim">
                ← ↑ → ↓ to move · Enter to choose · Esc to cancel
              </span>
            </header>
            {CATEGORY_ORDER.map((category) => {
              const group = bag.filter((club) => club.category === category);
              if (group.length === 0) return null;
              return (
                <div key={category} className="picker-group">
                  <h3>{CATEGORY_LABEL[category]}</h3>
                  <div className="picker-grid">
                    {group.map((club) => {
                      const index = bag.indexOf(club);
                      const count = shotsByClub.get(club.id) ?? 0;
                      return (
                        <button
                          key={club.id}
                          className={`club-card${club.id === activeClubId ? ' current' : ''}${index === cursor ? ' cursor' : ''}`}
                          onClick={() => choose(club)}
                          onMouseEnter={() => setCursor(index)}
                        >
                          <span
                            className="club-card-color"
                            style={{ background: clubColor(clubs, club.id) }}
                          />
                          <span className="club-card-name">{club.name}</span>
                          <span className="club-card-meta">
                            {club.loftDeg !== null && `${club.loftDeg}°`}
                            {club.swingTag !== null &&
                              club.swingTag !== 'full' &&
                              ` · ${club.swingTag.replace('_', ' ')}`}
                            {count > 0 && ` · ${count} today`}
                          </span>
                          {club.id === activeClubId && (
                            <span className="club-card-badge">in hand</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
