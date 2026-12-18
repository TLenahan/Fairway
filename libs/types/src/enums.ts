import { z } from 'zod';

export const SensorMode = z.enum(['tee', 'iron', 'putter']);
export const ClubCategory = z.enum([
  'driver',
  'wood',
  'hybrid',
  'iron',
  'wedge',
  'putter',
]);
export const SwingTag = z.enum(['full', 'three_quarter', 'half', 'chip']);
export const Handedness = z.enum(['right', 'left']);
export const SpeedUnit = z.enum(['mph', 'ms']);
export const DistanceUnit = z.enum(['yards', 'meters']);
export const AnalysisScope = z.enum([
  'session',
  'club',
  'trend',
  'compare',
  'diagnose',
  'plan',
]);
export const ConnectionState = z.enum([
  'disconnected',
  'discovering',
  'connecting',
  'connected',
  'error',
  'localNetworkDenied',
]);
/* per-shot intent bucket (Insights spec §6.1) — stats key on (club, intent).
   v1 values; stored as TEXT so future intents stay additive. 'untagged' is
   the quarantine bucket, never mixed into stock stats. */
export const ShotIntentSchema = z.enum(['stock', 'draw', 'fade', 'untagged']);
export type ShotIntent = z.infer<typeof ShotIntentSchema>;

/* The rest of a called shot (training design §1): the intent above is its
   shape; these are its height and, optionally, a carry target. */
export const CallHeightSchema = z.enum(['low', 'stock', 'high']);
export type CallHeight = z.infer<typeof CallHeightSchema>;

/* The golfer's guess, said before any number shows: one tap each. */
export const GuessSideSchema = z.enum(['left', 'straight', 'right']);
export type GuessSide = z.infer<typeof GuessSideSchema>;
export const GuessDepthSchema = z.enum(['short', 'on', 'long']);
export type GuessDepth = z.infer<typeof GuessDepthSchema>;

/* When a ball's numbers show (training design §10 row 6): straight after
   the ball, or only once its visit is over. */
export const ShowAfterSchema = z.enum(['ball', 'visit']);
export type ShowAfter = z.infer<typeof ShowAfterSchema>;

/* A practice day the golfer tagged (§10 row 10). No reasons asked. */
export const DayTagSchema = z.enum(['normal', 'off']);
export type DayTag = z.infer<typeof DayTagSchema>;

/** A planned visit of the practice day (training design §1). */
export const VisitKindSchema = z.enum(['check', 'work', 'wedge-game', 'free']);
export type VisitKind = z.infer<typeof VisitKindSchema>;

/* map category → sensor mode (single source of truth; used by monitor + store) */
export const categoryToSensorMode: Record<
  z.infer<typeof ClubCategory>,
  z.infer<typeof SensorMode>
> = {
  driver: 'tee',
  wood: 'iron',
  hybrid: 'iron',
  iron: 'iron',
  wedge: 'iron',
  putter: 'putter',
};
