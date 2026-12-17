import type { Club } from '@golf/types';

import type { ShotRowDto } from '../shared/protocol';

type ClubCategory = Club['category'];

/**
 * Colours for clubs with no tracer colour of their own, picked to stay
 * distinct on the dark ground and from each other in a dispersion plot.
 */
const FALLBACK_COLORS = [
  '#5cc8ff',
  '#c8f04a',
  '#ff9f43',
  '#ff6b9a',
  '#a68bff',
  '#3ee0c0',
  '#ffd84a',
  '#ff6b5b',
  '#f3ead2',
  '#e2a6ff',
  '#9be86b',
  '#ffb38a',
  '#d8dde0',
];

export function clubColor(clubs: Club[], clubId: string): string {
  const index = clubs.findIndex((club) => club.id === clubId);
  const club = clubs[index];
  if (club?.tracerColor) return club.tracerColor;
  return FALLBACK_COLORS[Math.max(0, index) % FALLBACK_COLORS.length];
}

export const CATEGORY_ORDER: ClubCategory[] = [
  'driver',
  'wood',
  'hybrid',
  'iron',
  'wedge',
  'putter',
];

export const CATEGORY_LABEL: Record<ClubCategory, string> = {
  driver: 'Driver',
  wood: 'Woods',
  hybrid: 'Hybrids',
  iron: 'Irons',
  wedge: 'Wedges',
  putter: 'Putter',
};

/** The bag in playing order: by category, then by loft. */
export function bagOrder(clubs: Club[]): Club[] {
  return clubs
    .filter((club) => !club.archived)
    .map((club, index) => ({ club, index }))
    .sort(
      (a, b) =>
        CATEGORY_ORDER.indexOf(a.club.category) -
          CATEGORY_ORDER.indexOf(b.club.category) ||
        (a.club.loftDeg ?? 99) - (b.club.loftDeg ?? 99) ||
        a.index - b.index,
    )
    .map(({ club }) => club);
}

/** A shot that counts toward a pattern: kept, and not a warmup ball. */
export const counts = (shot: ShotRowDto): boolean =>
  !shot.discarded && !shot.warmup;

/** Shot numbers in hitting order (the snapshot is newest first). */
export function shotNumbers(shots: ShotRowDto[]): Map<string, number> {
  return new Map(shots.map((shot, index) => [shot.id, shots.length - index]));
}
