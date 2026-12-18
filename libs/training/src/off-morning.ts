import { mean } from '@golf/insights';

/**
 * Off mornings (section 12, 18 December): you don't tag days. After the
 * first baseline, Fairway marks a morning off when visit 1's average club
 * speed is more than 2 × √(wobble² + 1/n) below that club's average over
 * its previous 10 checks, in that club's speed spreads. Ball speed stands in
 * when the stickers read fewer than 7 check balls. An off morning changes
 * only what is shown: it still counts in every rule.
 */

/** Club speed needs this many readings in the morning check. */
export const MIN_CLUB_SPEED_READINGS = 7;
/** Previous checks of the club the morning is read against. */
export const OFF_MORNING_CHECKS = 10;

export interface CheckSpeeds {
  /** club speed per ball, m/s; null where the stickers didn't read */
  club: readonly (number | null)[];
  /** ball speed per ball, m/s */
  ball: readonly (number | null)[];
}

export interface OffMorning {
  off: boolean;
  /** which speed it was read on */
  measure: 'club' | 'ball';
  /** how far below the club's usual, m/s (negative = above) */
  dropMs: number;
}

const present = (xs: readonly (number | null)[]): number[] =>
  xs.filter((x): x is number => x !== null);

const variance = (xs: readonly number[]): number => {
  const m = mean(xs);
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
};

/**
 * Judge this morning's check against the club's previous checks (oldest
 * first; only the last 10 are used). Null when there is too little to go on:
 * fewer than 2 previous checks with readings, or none this morning.
 */
export function judgeOffMorning(
  today: CheckSpeeds,
  previous: readonly CheckSpeeds[],
): OffMorning | null {
  const measure: 'club' | 'ball' =
    present(today.club).length >= MIN_CLUB_SPEED_READINGS ? 'club' : 'ball';
  const read = (c: CheckSpeeds): number[] =>
    present(measure === 'club' ? c.club : c.ball);
  const now = read(today);
  const before = previous
    .slice(-OFF_MORNING_CHECKS)
    .map(read)
    .filter((xs) => xs.length >= 2);
  if (now.length === 0 || before.length < 2) return null;

  // the club's speed spread: ball-to-ball, pooled within checks
  const within =
    before.reduce((acc, xs) => acc + variance(xs) * (xs.length - 1), 0) /
    before.reduce((acc, xs) => acc + xs.length - 1, 0);
  const spread = Math.sqrt(within);
  if (!(spread > 0)) return null;
  // the wobble: how much check averages move beyond ball noise, in spreads
  const means = before.map((xs) => mean(xs) / spread);
  const ballNoise = mean(before.map((xs) => 1 / xs.length));
  const wobble2 = Math.max(0, variance(means) - ballNoise);

  const usual = mean(before.map(mean));
  const dropMs = usual - mean(now);
  const limit = 2 * Math.sqrt(wobble2 + 1 / now.length);
  return { off: dropMs / spread > limit, measure, dropMs };
}
