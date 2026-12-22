import { z } from 'zod';

import { ShotIntentSchema, VisitKindSchema } from './enums';
import { CueInHeadSchema } from './focus';

export const EnvironmentSchema = z.object({
  altitudeM: z.number(),
  temperatureC: z.number().nullable(),
  presetName: z.string().nullable(), // e.g. "Home ~6,000 ft", "Perry Park ~7,500 ft"
});
export type Environment = z.infer<typeof EnvironmentSchema>;

export const SessionSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  notes: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  environment: EnvironmentSchema,
  // session-level intent; shots stamp it at capture (per-shot override wins).
  // Defaulted so sessions persisted before Insights still parse.
  defaultIntent: ShotIntentSchema.default('stock'),
  /**
   * The club this session was declared to be about: a focused block the
   * golfer or the coach started ("10 shots with the 7 iron"). Statistics key
   * on each shot's own (club, intent), so focus is a framing for recaps and
   * the training program, never a lock: the golfer may change clubs at any
   * time, and doing so clears it.
   * Null = mixed: an undeclared session, one where the golfer changed clubs,
   * sessions persisted before v10, and anything imported from the phone.
   */
  focusClubId: z.string().nullable().default(null),
  /**
   * The day plan's visit this session is (training design §1): its kind and
   * its place in the day. Null for a session started by hand or by the first
   * ball, and for every session before v17.
   */
  visitKind: VisitKindSchema.nullable().default(null),
  visitIndex: z.number().int().nullable().default(null),
  /** A work visit's cue (§1): balls 2 to 5 are hit humming it. */
  cueId: z.string().nullable().default(null),
  /** The after-visit tap: what was in your head. Null = not answered. */
  cueInHead: CueInHeadSchema.nullable().default(null),
  /**
   * When the hub first saw the visit (section 12, Visit length and count):
   * the sensor connecting, a practice swing or a shot, whichever came
   * first. A visit lasts from here to its last ball or after-visit tap.
   * Null until something is seen, and for sessions before v21.
   */
  firstSeenAt: z.number().nullable().default(null),
  createdAt: z.number(),
});
export type Session = z.infer<typeof SessionSchema>;
