import { useState } from 'react';

import type { Club } from '@golf/types';

import { bagOrder, CATEGORY_LABEL, CATEGORY_ORDER, clubColor } from './clubs';
import { useKeys } from './use-keys';

const COLUMNS = 4;

/**
 * The bag, big. Shots are filed under the active club and a wrong club
 * corrupts that club's statistics, so choosing one is a deliberate act:
 * arrows and Enter, or a click, and the choice is confirmed back full-screen.
 * Changing clubs mid-session is always allowed; the session simply becomes
 * mixed, and every shot keeps its own club.
 */
export function ClubPicker({
  clubs,
  activeClubId,
  shotsByClub,
  onChoose,
  onClose,
}: {
  clubs: Club[];
  activeClubId: string | null;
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
    if (club.id === activeClubId) onClose();
    else onChoose(club.id);
  };

  useKeys((event) => {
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

  return (
    <div className="overlay" onClick={onClose}>
      <div className="picker" onClick={(e) => e.stopPropagation()}>
        <>
            <header className="picker-head">
              <h1>Choose the club in your hand</h1>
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
      </div>
    </div>
  );
}
