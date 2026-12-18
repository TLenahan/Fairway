import { mean, normalCdf } from '@golf/insights';

/**
 * The big-change trial (section 4, section 12, appendix A.3). A change of two
 * spreads or more gets 20 practice days, and 10 more if needed, with three
 * gates agreed before it starts. While it runs only its gates can end the
 * focus.
 *
 * Inputs are the uncued morning numbers since the trial began, one per
 * practice day (index 0 = day 1):
 * - `moveGains`: the move's number as gain in spreads toward the target;
 * - `missReadings`: the focus miss's morning reading, oriented so higher is
 *   worse (log spread for a spread miss, distance from the call in spreads
 *   for an average miss);
 * and the stored baseline's 10 mornings of each.
 */
export interface TrialData {
  agreed: number;
  moveGains: readonly number[];
  baselineMoveGains: readonly number[];
  missReadings: readonly number[];
  baselineMissReadings: readonly number[];
}

export type TrialVerdict =
  | { status: 'running'; day: number }
  | { status: 'stopped'; day: 10 | 20; reason: string }
  | { status: 'extended'; reason: string }
  | { status: 'sent-back'; reason: string }
  | { status: 'kept' };

/** The move counts as happening once 40% of it is there. */
const MOVE_SHARE = 0.4;

function variance(xs: readonly number[]): number {
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
}

/** Chance that less than 40% of the move is there over mornings [from, to). */
function chanceUnder(data: TrialData, from: number, to: number): number {
  const window = data.moveGains.slice(from, to);
  const v = variance(data.baselineMoveGains);
  const se = Math.sqrt(v / window.length + v / data.baselineMoveGains.length);
  const x = mean(window) - mean(data.baselineMoveGains);
  return 1 - normalCdf((x - MOVE_SHARE * data.agreed) / se);
}

/** Chance that the typical miss is worse than baseline over mornings [from, to). */
function chanceWorse(data: TrialData, from: number, to: number): number {
  const window = data.missReadings.slice(from, to);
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
  const day = data.moveGains.length;
  if (day < 10) return { status: 'running', day };
  if (chanceUnder(data, 5, 10) >= 0.8) {
    return {
      status: 'stopped',
      day: 10,
      reason: '80% sure less than 40% of the move is there on mornings 6 to 10',
    };
  }
  if (day < 20) return { status: 'running', day };
  if (chanceUnder(data, 15, 20) > 0.5) {
    return {
      status: 'stopped',
      day: 20,
      reason:
        'more likely than not that less than 40% of the move is there on mornings 16 to 20',
    };
  }
  if (chanceWorse(data, 15, 20) <= 0.8) return { status: 'kept' };
  if (day < 30) {
    return {
      status: 'extended',
      reason:
        '80% sure your typical miss is worse than baseline on mornings 16 to 20',
    };
  }
  if (chanceWorse(data, 20, 30) > 0.8) {
    return {
      status: 'sent-back',
      reason:
        'still 80% sure your typical miss is worse than baseline on mornings 21 to 30',
    };
  }
  return { status: 'kept' };
}
