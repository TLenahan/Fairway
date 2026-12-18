const JUST_HIT_KEY = 'fairway.justHit';

/**
 * Just hit: balls with only the club and the numbers on screen, no practice
 * day, drill, game or guess cards (Tim, 2026-12-18). Shots still save to a
 * quick session as always. Kept in this browser across reloads.
 */
export const loadJustHit = (): boolean =>
  window.localStorage.getItem(JUST_HIT_KEY) === '1';

export const saveJustHit = (on: boolean): void =>
  window.localStorage.setItem(JUST_HIT_KEY, on ? '1' : '0');
