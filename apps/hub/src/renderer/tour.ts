import type { Club } from '@golf/types';

/**
 * Published PGA Tour averages per club, the reference a number is read
 * against. These are the widely circulated launch-monitor tour averages, at
 * sea level: a reference, not a measurement, and only the starting point —
 * edit the rows to tune them.
 */
export interface TourRow {
  label: string;
  clubSpeedMph: number;
  attackDeg: number;
  ballSpeedMph: number;
  smash: number;
  launchDeg: number;
  spinRpm: number;
  heightYd: number;
  descentDeg: number;
  carryYd: number;
}

const row = (
  label: string,
  clubSpeedMph: number,
  attackDeg: number,
  ballSpeedMph: number,
  smash: number,
  launchDeg: number,
  spinRpm: number,
  heightYd: number,
  descentDeg: number,
  carryYd: number,
): TourRow => ({
  label,
  clubSpeedMph,
  attackDeg,
  ballSpeedMph,
  smash,
  launchDeg,
  spinRpm,
  heightYd,
  descentDeg,
  carryYd,
});

export const TOUR = {
  driver: row('Driver', 113, -1.3, 167, 1.48, 10.9, 2686, 32, 38, 275),
  wood3: row('3 Wood', 107, -2.9, 158, 1.48, 9.2, 3655, 30, 43, 243),
  wood5: row('5 Wood', 103, -3.3, 152, 1.47, 9.4, 4350, 31, 47, 230),
  hybrid: row('Hybrid', 100, -3.5, 146, 1.46, 10.2, 4437, 29, 47, 225),
  iron3: row('3 Iron', 98, -3.1, 142, 1.45, 10.4, 4630, 27, 46, 212),
  iron4: row('4 Iron', 96, -3.4, 137, 1.43, 11.0, 4836, 28, 48, 203),
  iron5: row('5 Iron', 94, -3.7, 132, 1.41, 12.1, 5361, 31, 49, 194),
  iron6: row('6 Iron', 92, -4.1, 127, 1.38, 14.1, 6231, 30, 50, 183),
  iron7: row('7 Iron', 90, -4.3, 120, 1.33, 16.3, 7097, 32, 50, 172),
  iron8: row('8 Iron', 87, -4.5, 115, 1.32, 18.1, 7998, 31, 50, 160),
  iron9: row('9 Iron', 85, -4.7, 109, 1.28, 20.4, 8647, 30, 51, 148),
  pw: row('PW', 83, -5.0, 102, 1.23, 24.2, 9304, 29, 52, 136),
} satisfies Record<string, TourRow>;

const IRONS: Record<string, TourRow> = {
  '3': TOUR.iron3,
  '4': TOUR.iron4,
  '5': TOUR.iron5,
  '6': TOUR.iron6,
  '7': TOUR.iron7,
  '8': TOUR.iron8,
  '9': TOUR.iron9,
};

/**
 * The tour row for a club from the bag. Club names are free text, so the
 * number in the name picks the iron or wood; a club with no published
 * average (gap and lob wedges, putters, a 7 wood) gets none rather than a
 * misleading neighbour.
 */
export function tourRowFor(
  club: Pick<Club, 'category' | 'name'>,
): TourRow | null {
  const name = club.name.toLowerCase();
  const number = /(\d+)/.exec(name)?.[1] ?? null;
  switch (club.category) {
    case 'driver':
      return TOUR.driver;
    case 'wood':
      if (number === '3') return TOUR.wood3;
      if (number === '5') return TOUR.wood5;
      return null;
    case 'hybrid':
      return TOUR.hybrid;
    case 'iron':
      if (/\bpw\b|pitch/.test(name)) return TOUR.pw;
      return number === null ? null : (IRONS[number] ?? null);
    case 'wedge':
      return /\bpw\b|pitch/.test(name) ? TOUR.pw : null;
    case 'putter':
      return null;
  }
}

/**
 * Thin air carries the ball further and higher. Tour averages are sea-level
 * numbers, so at altitude carry and height are scaled up by the common rule
 * of thumb — about 1.5% for every 1000 ft (305 m) — before a shot is read
 * against them. Spin, speed and the angles are left alone.
 */
const CARRY_GAIN_PER_M = 0.015 / 305;

export function atAltitude(row: TourRow, altitudeM: number): TourRow {
  const gain = 1 + Math.max(0, altitudeM) * CARRY_GAIN_PER_M;
  return {
    ...row,
    carryYd: row.carryYd * gain,
    heightYd: row.heightYd * gain,
  };
}

/** How a number sits against tour: in the window, a bit off, or way off. */
export type TourGrade = 'match' | 'near' | 'far';

/**
 * The windows around the tour number. Spin, speed, height and carry scale
 * with the club, so theirs are a share of the tour value; angles and smash
 * are absolute.
 */
interface Tolerance {
  match: number;
  near: number;
  relative: boolean;
}

export type TourMetric =
  | 'ballSpeedMph'
  | 'clubSpeedMph'
  | 'smash'
  | 'launchDeg'
  | 'spinRpm'
  | 'attackDeg'
  | 'heightYd'
  | 'descentDeg'
  | 'carryYd';

const TOLERANCE: Record<TourMetric, Tolerance> = {
  ballSpeedMph: { match: 0.04, near: 0.1, relative: true },
  clubSpeedMph: { match: 0.04, near: 0.1, relative: true },
  smash: { match: 0.03, near: 0.07, relative: false },
  launchDeg: { match: 1.5, near: 3.5, relative: false },
  spinRpm: { match: 0.12, near: 0.25, relative: true },
  attackDeg: { match: 1.5, near: 3, relative: false },
  heightYd: { match: 0.15, near: 0.3, relative: true },
  descentDeg: { match: 4, near: 8, relative: false },
  carryYd: { match: 0.05, near: 0.12, relative: true },
};

export interface TourReading {
  tour: number;
  grade: TourGrade;
  /** which side of the tour number */
  direction: 'low' | 'high' | 'on';
  /**
   * Where the marker sits on a bar centred on tour, 0–1. The match window
   * fills the middle 30%, near reaches 70%, and anything further is pressed
   * against the ends, so the bands keep one shape for every metric.
   */
  position: number;
}

/** Edges of the match and near bands on the bar, as offsets from centre. */
export const BAR_MATCH = 0.15;
export const BAR_NEAR = 0.35;
const BAR_END = 0.48;

export function readTour(
  metric: TourMetric,
  value: number | null,
  tour: TourRow | null,
): TourReading | null {
  if (value === null || tour === null || !Number.isFinite(value)) return null;
  const reference = tour[metric];
  const tolerance = TOLERANCE[metric];
  const scale = tolerance.relative ? Math.abs(reference) : 1;
  const match = tolerance.match * scale;
  const near = tolerance.near * scale;
  const delta = value - reference;
  const size = Math.abs(delta);
  const grade: TourGrade =
    size <= match ? 'match' : size <= near ? 'near' : 'far';
  const offset =
    size <= match
      ? (size / match) * BAR_MATCH
      : size <= near
        ? BAR_MATCH + ((size - match) / (near - match)) * (BAR_NEAR - BAR_MATCH)
        : Math.min(
            BAR_END,
            BAR_NEAR + ((size - near) / near) * (BAR_END - BAR_NEAR),
          );
  return {
    tour: reference,
    grade,
    direction: grade === 'match' ? 'on' : delta < 0 ? 'low' : 'high',
    position: 0.5 + Math.sign(delta) * offset,
  };
}

export const GRADE_WORDS: Record<
  TourGrade,
  Record<'low' | 'high' | 'on', string>
> = {
  match: { low: 'on tour', high: 'on tour', on: 'on tour' },
  near: { low: 'a bit low', high: 'a bit high', on: 'on tour' },
  far: { low: 'way low', high: 'way high', on: 'on tour' },
};
