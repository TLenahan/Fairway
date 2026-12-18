import { ShotRowDto } from '../shared/protocol';

/**
 * Balls set to show their numbers after the visit stay hidden until the
 * golfer asks to see them (training design §10 row 6). `revealedAt` is the
 * moment of the last "show": every such ball captured after it is hidden.
 */
export function splitHidden<
  T extends Pick<ShotRowDto, 'capturedAt' | 'showAfter'>,
>(shots: T[], revealedAt: number): { shown: T[]; hidden: T[] } {
  const shown: T[] = [];
  const hidden: T[] = [];
  for (const shot of shots) {
    if (shot.showAfter === 'visit' && shot.capturedAt > revealedAt) {
      hidden.push(shot);
    } else {
      shown.push(shot);
    }
  }
  return { shown, hidden };
}

const REVEALED_KEY = 'fairway.revealedAt';

/** Kept across reloads, so a reload never shows a hidden ball. */
export const loadRevealedAt = (): number =>
  Number(window.localStorage.getItem(REVEALED_KEY) ?? 0);

export const saveRevealedAt = (at: number): void =>
  window.localStorage.setItem(REVEALED_KEY, String(at));
