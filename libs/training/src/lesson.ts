import { isBigChange } from './proof';

/**
 * The first focus and the coach lesson (section 12, 18 December). You enter
 * the lesson's pick: a miss from the 7-iron or driver list, a move, which
 * way the coach wants its number to go and, if the coach gives one, by how
 * much, the lesson's date, and whether the coach calls it a rebuild.
 */

/** Which way the coach wants the move's number to go. */
export type LessonDirection = 1 | -1;

export interface Lesson {
  /** YYYY-MM-DD */
  date: string;
  direction: LessonDirection;
  /** the coach's amount, raw units, as a size; null when none was given */
  amount: number | null;
  rebuild: boolean;
}

/** What set the lesson's target, for the focus card. */
export type LessonTargetFrom =
  'coach' | 'rebuild' | 'good-balls' | 'half-spread';

/**
 * The lesson move's target: in the coach's direction from the stored
 * baseline average, at the farthest of the coach's amount; two spreads for a
 * rebuild with no amount; your good-ball average when your balls back the
 * move and it sits on the coach's side; and half a spread.
 */
export function lessonTarget(
  baseline: number,
  spread: number,
  lesson: Lesson,
  goodBalls: number | null,
): { target: number; from: LessonTargetFrom } {
  const candidates: { size: number; from: LessonTargetFrom }[] = [
    { size: spread / 2, from: 'half-spread' },
  ];
  if (lesson.amount !== null)
    candidates.push({ size: Math.abs(lesson.amount), from: 'coach' });
  else if (lesson.rebuild)
    candidates.push({ size: 2 * spread, from: 'rebuild' });
  if (goodBalls !== null) {
    const toward = (goodBalls - baseline) * lesson.direction;
    if (toward > 0) candidates.push({ size: toward, from: 'good-balls' });
  }
  const far = candidates.reduce((a, b) => (b.size > a.size ? b : a));
  return { target: baseline + lesson.direction * far.size, from: far.from };
}

/** Fewest mornings before the lesson a baseline can be stored from. */
export const MIN_LESSON_BASELINE = 5;

export type LessonWindow<T> =
  | { side: 'before' | 'after'; mornings: T[] }
  | { side: 'wait'; needed: number };

/**
 * The stored baseline's mornings, never mixing before and after the lesson,
 * and none on its date. When the lesson's move is the first focus: the last
 * 10 mornings before the lesson, or all of them with their real count if
 * there are 5 to 9. With fewer than 5, or when the lesson's move isn't the
 * first focus: the last 10 after it, and the focus waits until there are 10.
 */
export function lessonWindow<T extends { day: string }>(
  mornings: readonly T[],
  lessonDate: string,
  lessonMove: boolean,
  count = 10,
): LessonWindow<T> {
  const before = mornings.filter((m) => m.day < lessonDate);
  if (lessonMove && before.length >= MIN_LESSON_BASELINE)
    return { side: 'before', mornings: before.slice(-count) };
  const after = mornings.filter((m) => m.day > lessonDate);
  if (after.length >= count)
    return { side: 'after', mornings: after.slice(-count) };
  return { side: 'wait', needed: count - after.length };
}

/** A change of two spreads or more, or one the coach calls a rebuild, runs
    as a big change (section 4). */
export const runsAsBigChange = (agreed: number, rebuild: boolean): boolean =>
  rebuild || isBigChange(agreed);
