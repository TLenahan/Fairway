import { z } from 'zod';

/** The two practice methods an experiment compares (training design §5). */
export const ExperimentOptionSchema = z.enum(['A', 'B']);
export type ExperimentOption = z.infer<typeof ExperimentOptionSchema>;

/** The golfer's written guess before a question starts: which option wins,
    or no difference. */
export const PredictionSchema = z.enum(['A', 'B', 'same']);
export type Prediction = z.infer<typeof PredictionSchema>;

/** One question run on the wedge game: 20 practice days, one look at the end. */
export interface Experiment {
  id: string;
  /** the question's number in the design's list (§5) */
  question: number;
  startedAt: number;
  prediction: Prediction | null;
  predictedAt: number | null;
  /** when its verdict was read; null while it runs */
  endedAt: number | null;
}

/**
 * A wedge-game target: a wedge and a carry, practised on the day it was
 * drawn and tested with two cold balls on the next practice day. The coin
 * gave it its option and its slot (the first or second wedge-game visit).
 */
export interface WedgeTarget {
  id: string;
  /** null: drawn for plain practice, no question running */
  experimentId: string | null;
  /** the practice day it was drawn for (YYYY-MM-DD) */
  day: string;
  clubId: string;
  carryM: number;
  option: ExperimentOption | null;
  /** 1 or 2: which of the day's wedge-game visits practises it */
  slot: number;
  drawnAt: number;
}
