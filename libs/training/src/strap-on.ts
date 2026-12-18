import { mean } from '@golf/insights';

/**
 * The wrist sensor's strap-on test (section 12, Wrist sensor). The morning
 * check is hit as two halves of 5 with the sensor taken off, strapped on
 * again and recalibrated between them. The strap-on shift is how much the
 * wrist average jumps across that re-strap, beyond what ball-to-ball spread
 * explains, over 10 days that count. Under one spread, the wrist angle is
 * judged across visits and days like any other number; one spread or more,
 * a wrist move can't be a focus yet.
 */

/** Days that must count before the shift is judged. */
export const STRAP_ON_DAYS = 10;

/** One morning's wrist readings either side of the re-strap. */
export interface StrapOnDay {
  first: readonly number[];
  second: readonly number[];
}

export type StrapOnVerdict =
  | { status: 'running'; counted: number }
  | {
      status: 'passed' | 'failed';
      counted: number;
      /** the jump beyond ball noise, degrees */
      shift: number;
      /** the wrist angle's ball-to-ball spread, degrees */
      spread: number;
    };

const sumSq = (xs: readonly number[]): number => {
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0);
};

/** A day counts with at least two readings in each half. */
export const strapOnCounts = (day: StrapOnDay): boolean =>
  day.first.length >= 2 && day.second.length >= 2;

/**
 * Judge the shift over the first 10 days that count, oldest first. The RMS
 * jump of the half averages, less the ball noise a jump of two 5-ball
 * averages carries (2σ²/5 for 5-ball halves), against one spread σ.
 */
export function judgeStrapOn(days: readonly StrapOnDay[]): StrapOnVerdict {
  const counting = days.filter(strapOnCounts).slice(0, STRAP_ON_DAYS);
  if (counting.length < STRAP_ON_DAYS)
    return { status: 'running', counted: counting.length };
  const ss = counting.reduce(
    (acc, d) => acc + sumSq(d.first) + sumSq(d.second),
    0,
  );
  const df = counting.reduce(
    (acc, d) => acc + d.first.length + d.second.length - 2,
    0,
  );
  const variance = ss / df;
  const jump2 = mean(
    counting.map((d) => (mean(d.second) - mean(d.first)) ** 2),
  );
  const noise = mean(
    counting.map((d) => variance * (1 / d.first.length + 1 / d.second.length)),
  );
  const shift = Math.sqrt(Math.max(0, jump2 - noise));
  const spread = Math.sqrt(variance);
  return {
    status: shift < spread ? 'passed' : 'failed',
    counted: STRAP_ON_DAYS,
    shift,
    spread,
  };
}
