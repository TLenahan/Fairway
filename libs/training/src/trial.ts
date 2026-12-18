import { mean, normalCdf } from '@golf/insights';

/**
 * The big-change trial (section 4, section 12, appendix A.3). A change of two
 * spreads or more gets 20 practice days, and 10 more if needed, with three
 * gates agreed before it starts. While it runs only its gates can end the
 * focus.
 *
 * Inputs are the uncued morning numbers since the trial began, one slot per
 * practice day (index 0 = day 1), null on a day with no reading (a morning
 * left out, or a day without the wrist sensor). Each gate waits for its
 * full count of readings, so a missing morning delays it a day and never
 * passes or stops it on fewer mornings:
 * - `moveGains`: the move's number as gain in spreads toward the target;
 * - `missReadings`: the focus miss's morning reading, oriented so higher is
 *   worse (log spread for a spread miss, distance from the call in spreads
 *   for an average miss);
 * and the stored baseline's 10 mornings of each.
 */
export interface TrialData {
  agreed: number;
  moveGains: readonly (number | null)[];
  baselineMoveGains: readonly number[];
  missReadings: readonly (number | null)[];
  baselineMissReadings: readonly number[];
}

export type TrialVerdict =
  | { status: 'running'; day: number }
  /** `day` names the gate (10 or 20); a missing morning can fire it later */
  | { status: 'stopped'; day: 10 | 20; reason: string }
  | { status: 'extended'; reason: string }
  | { status: 'sent-back'; reason: string }
  | { status: 'kept' };

/** The move counts as happening once 40% of it is there. */
const MOVE_SHARE = 0.4;

function variance(xs: readonly number[]): number {
  if (xs.length < 2) throw new Error('a baseline needs at least 2 mornings');
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
}

/**
 * A gate's window: the first `count` readings from practice day `from + 1`
 * on. A day with no reading pushes the window a day later, so a gate is
 * judged on as many mornings as A.3 assumed, a day or more late; until it has
 * them, it waits (null). `next` is the first day after the last reading
 * used, where a later gate's window may start at the earliest, so two gates
 * never share a morning.
 */
function windowFrom(
  days: readonly (number | null)[],
  from: number,
  count: number,
): { readings: number[]; next: number } | null {
  const readings: number[] = [];
  for (let i = from; i < days.length; i += 1) {
    const x = days[i];
    if (x === null) continue;
    readings.push(x);
    if (readings.length === count) return { readings, next: i + 1 };
  }
  return null;
}

/** Chance that less than 40% of the move is there over these mornings. */
function chanceUnder(data: TrialData, window: readonly number[]): number {
  const v = variance(data.baselineMoveGains);
  const se = Math.sqrt(v / window.length + v / data.baselineMoveGains.length);
  const x = mean(window) - mean(data.baselineMoveGains);
  return 1 - normalCdf((x - MOVE_SHARE * data.agreed) / se);
}

/** Chance that the typical miss is worse than baseline over these mornings. */
function chanceWorse(data: TrialData, window: readonly number[]): number {
  const v = variance(data.baselineMissReadings);
  const se = Math.sqrt(
    v / window.length + v / data.baselineMissReadings.length,
  );
  return normalCdf((mean(window) - mean(data.baselineMissReadings)) / se);
}

/**
 * Judge the trial after the latest morning. Gates fire on practice days 10,
 * 20 and 30 only; nothing is judged on results before day 20.
 */
export function judgeTrial(data: TrialData): TrialVerdict {
  if (data.moveGains.length !== data.missReadings.length) {
    throw new Error('one slot per practice day for both the move and the miss');
  }
  const day = data.moveGains.length;
  const gate1 = windowFrom(data.moveGains, 5, 5);
  if (gate1 === null) return { status: 'running', day };
  if (chanceUnder(data, gate1.readings) >= 0.8) {
    return {
      status: 'stopped',
      day: 10,
      reason: '80% sure less than 40% of the move is there on mornings 6 to 10',
    };
  }
  const gate2Move = windowFrom(data.moveGains, Math.max(15, gate1.next), 5);
  if (gate2Move === null) return { status: 'running', day };
  if (chanceUnder(data, gate2Move.readings) > 0.5) {
    return {
      status: 'stopped',
      day: 20,
      reason:
        'more likely than not that less than 40% of the move is there on mornings 16 to 20',
    };
  }
  const gate2Miss = windowFrom(data.missReadings, 15, 5);
  if (gate2Miss === null) return { status: 'running', day };
  if (chanceWorse(data, gate2Miss.readings) <= 0.8) return { status: 'kept' };
  const extension = windowFrom(
    data.missReadings,
    Math.max(20, gate2Miss.next),
    10,
  );
  if (extension === null) {
    return {
      status: 'extended',
      reason:
        '80% sure your typical miss is worse than baseline on mornings 16 to 20',
    };
  }
  if (chanceWorse(data, extension.readings) > 0.8) {
    return {
      status: 'sent-back',
      reason:
        'still 80% sure your typical miss is worse than baseline on mornings 21 to 30',
    };
  }
  return { status: 'kept' };
}
