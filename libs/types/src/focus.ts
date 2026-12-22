import { z } from 'zod';

/**
 * A move's number, read on every ball (training design §3 and §12): club
 * path, attack angle or club speed from the stickers, or the lead-wrist
 * angle from the HackMotion.
 */
export const MoveSchema = z.enum(['path', 'attack', 'clubSpeed', 'leadWrist']);
export type Move = z.infer<typeof MoveSchema>;

/**
 * Where a focus's target came from: your good balls, or a coach's lesson:
 * the coach's amount, two spreads for a rebuild with no amount, or half a
 * spread in the coach's direction (§12, The first focus and the coach
 * lesson).
 */
export const TargetFromSchema = z.enum([
  'good-balls',
  'coach',
  'rebuild',
  'half-spread',
]);
export type TargetFrom = z.infer<typeof TargetFromSchema>;

/** The after-visit tap: what was in your head (§1, work visit step 7). */
export const CueInHeadSchema = z.enum(['cue', 'other', 'nothing']);
export type CueInHead = z.infer<typeof CueInHeadSchema>;

/**
 * The one swing change being worked on: one club, one move toward a target
 * from the golfer's own good balls, and its baseline stored on its first day
 * and never faded (§12, Baselines).
 */
export interface Focus {
  id: string;
  clubId: string;
  move: Move;
  /** the miss it works on, by name; null when it was set by hand */
  miss: string | null;
  /** where the move's number is headed, raw units */
  target: number;
  /** where the target came from: the golfer's good balls, or a coach's
      lesson (§12) */
  targetFrom: TargetFrom;
  /** the coach calls it a rebuild: it runs as a big change (§4) */
  rebuild: boolean;
  /** the coach's lesson it came from, YYYY-MM-DD; null without one */
  lessonDate: string | null;
  /** the club's last 10 morning averages of the move's number, oldest first */
  baselineMornings: number[];
  /** readings behind each of them */
  baselineBalls: number[];
  /** ball-to-ball spread of the move's number in those mornings, raw units */
  baselineSpread: number;
  /** its first practice day, YYYY-MM-DD */
  startedDay: string;
  endedAt: number | null;
  /** why it ended, in plain words */
  endReason: string | null;
  createdAt: number;
}

/** A candidate in the quick cue pick, or the cue the work visits use. */
export const CueRoleSchema = z.enum(['pick', 'work']);
export type CueRole = z.infer<typeof CueRoleSchema>;

/**
 * A cue: short, hummable, feel-based (§3). Pick cues alternate on the work
 * visits until each has 12 cued balls; a work cue is used from the practice
 * day after `decidedOn`, until a later work cue replaces it.
 */
export interface FocusCue {
  id: string;
  focusId: string;
  text: string;
  role: CueRole;
  /** the practice day it was chosen or written, YYYY-MM-DD */
  decidedOn: string;
  /** why it came in: the pick, a failed step 1, toning it down */
  reason: string | null;
  createdAt: number;
}
