import { mean, normalCdf } from '@golf/insights';
import { LaunchConditions, Move, ShotRecord } from '@golf/types';

import { MOVES } from './focus';
import { expectedShareInNext, priorGrid, SkillKind } from './learning-model';
import { Rng } from './random';
import { Finish, finishOf, Fly, patternLoss, ShotRole } from './strokes';

/**
 * What to work on (training design §3 and §12): each main club's misses,
 * priced in strokes a round, valued by the share expected back in the next
 * 10 practice days, and the moves the golfer's own balls back for each.
 * Targets come only from the golfer's good balls. Face angle and strike are
 * never read: they rank no miss and back no move.
 */

/** A launch number a miss is measured on, from the ball. */
export type MissNumber =
  'startLine' | 'curve' | 'ballSpeed' | 'launch' | 'backspin';

/** The launch numbers a miss can be on: the same names the flight takes. */
type LaunchNumber =
  | 'launchDirectionDeg'
  | 'sidespinRpm'
  | 'ballSpeedMs'
  | 'launchAngleDeg'
  | 'backspinRpm';

export interface MissInfo {
  label: string;
  unit: string;
  field: LaunchNumber;
  /** the kinds of miss it can be: an average off the call, or a spread */
  kinds: SkillKind[];
}

export const MISS_NUMBERS: Readonly<Record<MissNumber, MissInfo>> = {
  startLine: {
    label: 'start line',
    unit: '°',
    field: 'launchDirectionDeg',
    kinds: ['average', 'spread'],
  },
  curve: {
    label: 'curve',
    unit: 'rpm',
    field: 'sidespinRpm',
    kinds: ['average', 'spread'],
  },
  ballSpeed: {
    label: 'ball speed',
    unit: 'm/s',
    field: 'ballSpeedMs',
    kinds: ['spread'],
  },
  launch: {
    label: 'launch',
    unit: '°',
    field: 'launchAngleDeg',
    kinds: ['spread'],
  },
  backspin: {
    label: 'backspin',
    unit: 'rpm',
    field: 'backspinRpm',
    kinds: ['spread'],
  },
};

/** A miss's name as stored on a focus: `startLine-average` and so on. */
export const missId = (number: MissNumber, kind: SkillKind): string =>
  `${number}-${kind}`;

export interface RankingSettings {
  /** full approach shots and tee shots a round (§3, until rounds are logged) */
  approachesPerRound: number;
  teeShotsPerRound: number;
  /** a spread miss is priced at this much tighter */
  spreadTighter: number;
  /** misses whose values are within this share are too close to call */
  closeCall: number;
  /** resamples for the cost's range */
  resamples: number;
  /** a move is offered at this chance that good and bad balls differ */
  moveSure: number;
}

export const RANKING_DEFAULTS: RankingSettings = {
  approachesPerRound: 16,
  teeShotsPerRound: 14,
  spreadTighter: 0.2,
  closeCall: 0.1,
  resamples: 400,
  moveSure: 0.8,
};

/** One club's baseline: its last mornings' balls (see `morningBallsOf`). */
export interface ClubBalls {
  clubId: string;
  role: ShotRole;
  /** a morning's balls; a spread is measured from each morning's own average */
  mornings: ShotRecord[][];
}

/** A move the golfer's good and bad balls back for a miss. */
export interface MoveOffer {
  move: Move;
  /** the move's average on all the baseline balls, raw units */
  baseline: number;
  /** its average on the good balls: the target, raw units */
  target: number;
  /** ball-to-ball spread within a morning, raw units */
  spread: number;
  /** how sure Fairway is good and bad balls differ by half a spread */
  chance: number;
}

export interface RankedMiss {
  id: string;
  clubId: string;
  role: ShotRole;
  number: MissNumber;
  kind: SkillKind;
  /** strokes a round the miss costs, and an 80% range */
  cost: number;
  costRange: [number, number];
  /** the share expected back in the next 10 practice days */
  share: number;
  /** cost × share */
  value: number;
  /** the miss's average (or spread) now, raw units */
  now: number;
  balls: number;
  moves: MoveOffer[];
}

type Reading = (s: ShotRecord) => number | null;

const fieldOf =
  (number: MissNumber): Reading =>
  (s) =>
    launchOf(s)[MISS_NUMBERS[number].field];

const launchOf = (s: ShotRecord): LaunchConditions => ({
  ballSpeedMs: s.measured.ball.speedMs,
  launchAngleDeg: s.measured.ball.launchAngleDeg,
  launchDirectionDeg: s.measured.ball.launchDirectionDeg,
  backspinRpm: s.measured.ball.backspinRpm,
  sidespinRpm: s.measured.ball.sidespinRpm,
  rollspinRpm: s.measured.ball.rollspinRpm,
});

const sampleVar = (xs: readonly number[]): number => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
};

/** Which morning each ball belongs to. */
type MorningOf = ReadonlyMap<ShotRecord, number>;

const morningIndex = (mornings: readonly ShotRecord[][]): MorningOf =>
  new Map(mornings.flatMap((m, i) => m.map((b) => [b, i] as const)));

/** Each morning's average of a reading. */
function morningMeans(
  balls: readonly ShotRecord[],
  read: Reading,
  morningOf: MorningOf,
): Map<number, number> {
  const by = new Map<number, number[]>();
  for (const b of balls) {
    const v = read(b);
    const m = morningOf.get(b) ?? -1;
    if (v !== null) by.set(m, [...(by.get(m) ?? []), v]);
  }
  return new Map([...by].map(([k, v]) => [k, mean(v)]));
}

/** The pooled within-morning spread of a reading; 0 with none. */
function pooledSpread(
  balls: readonly ShotRecord[],
  read: Reading,
  morningOf: MorningOf,
): number {
  const by = new Map<number, number[]>();
  for (const b of balls) {
    const v = read(b);
    const m = morningOf.get(b) ?? -1;
    if (v !== null) by.set(m, [...(by.get(m) ?? []), v]);
  }
  let ss = 0;
  let df = 0;
  for (const v of by.values()) {
    if (v.length < 2) continue;
    ss += sampleVar(v) * (v.length - 1);
    df += v.length - 1;
  }
  return df > 0 ? Math.sqrt(ss / df) : 0;
}

/**
 * The miss's badness per ball: distance from the call (0) for an average,
 * from that morning's own average for a spread. Bigger is worse.
 */
function badness(
  balls: readonly ShotRecord[],
  read: Reading,
  kind: SkillKind,
  morningOf: MorningOf,
): Map<ShotRecord, number> {
  const own = morningMeans(balls, read, morningOf);
  const out = new Map<ShotRecord, number>();
  for (const b of balls) {
    const v = read(b);
    if (v === null) continue;
    out.set(
      b,
      kind === 'average'
        ? Math.abs(v)
        : Math.abs(v - (own.get(morningOf.get(b) ?? -1) ?? v)),
    );
  }
  return out;
}

/** The moves good and bad balls back for a miss (§12, the move's numbers). */
export function movesFor(
  balls: readonly ShotRecord[],
  bad: ReadonlyMap<ShotRecord, number>,
  morningOf: MorningOf,
  sure = RANKING_DEFAULTS.moveSure,
): MoveOffer[] {
  const ranked = [...bad].sort(([, a], [, b]) => a - b).map(([s]) => s);
  const third = Math.floor(ranked.length / 3);
  if (third < 2) return [];
  const good = ranked.slice(0, third);
  const worst = ranked.slice(-third);
  const offers: MoveOffer[] = [];
  for (const move of Object.keys(MOVES) as Move[]) {
    const read = MOVES[move].read;
    const g = good.flatMap((s) => {
      const x = read(s);
      return x === null ? [] : [x];
    });
    const w = worst.flatMap((s) => {
      const x = read(s);
      return x === null ? [] : [x];
    });
    const all = balls.flatMap((s) => {
      const x = read(s);
      return x === null ? [] : [x];
    });
    if (g.length < 2 || w.length < 2) continue;
    const spread = pooledSpread(balls, read, morningOf);
    if (spread <= 0) continue;
    const diff = mean(g) - mean(w);
    const se = Math.sqrt(sampleVar(g) / g.length + sampleVar(w) / w.length);
    const chance =
      se > 0
        ? normalCdf((Math.abs(diff) - spread / 2) / se)
        : Math.abs(diff) >= spread / 2
          ? 1
          : 0;
    if (chance >= sure)
      offers.push({
        move,
        baseline: mean(all),
        target: mean(g),
        spread,
        chance,
      });
  }
  return offers.sort((a, b) => b.chance - a.chance);
}

const quantile = (sorted: readonly number[], q: number): number =>
  sorted[
    Math.min(
      sorted.length - 1,
      Math.max(0, Math.round(q * (sorted.length - 1))),
    )
  ];

/** A miss to price: one launch number of one club, as an average or a spread. */
export interface MissVariant {
  club: ClubBalls;
  number: MissNumber;
  kind: SkillKind;
}

/** Every miss of the main clubs. */
export const missVariants = (clubs: readonly ClubBalls[]): MissVariant[] =>
  clubs.flatMap((club) =>
    (Object.keys(MISS_NUMBERS) as MissNumber[]).flatMap((number) =>
      MISS_NUMBERS[number].kinds.map((kind) => ({ club, number, kind })),
    ),
  );

/** A club's balls, oldest first. */
export const ballsOf = (club: ClubBalls): ShotRecord[] => club.mornings.flat();

/** Every ball as it was hit, to fly: the same flight model as the what-ifs. */
export const launchesNow = (club: ClubBalls): LaunchConditions[] =>
  ballsOf(club).map(launchOf);

/**
 * The what-if's launches (§3, step 4): an average moved to where it sits on
 * the good balls, or a spread made tighter about each morning's own average.
 */
export function whatIfLaunches(
  v: MissVariant,
  settings: RankingSettings = RANKING_DEFAULTS,
): LaunchConditions[] {
  const read = fieldOf(v.number);
  const balls = ballsOf(v.club);
  const morningOf = morningIndex(v.club.mornings);
  const own = morningMeans(balls, read, morningOf);
  const bad = badness(balls, read, v.kind, morningOf);
  const ranked = [...bad].sort(([, a], [, b]) => a - b).map(([b]) => b);
  const good = ranked
    .slice(0, Math.max(1, Math.floor(ranked.length / 3)))
    .map((b) => launchOf(b)[MISS_NUMBERS[v.number].field]);
  const shift =
    mean(good) -
    mean(balls.map((b) => launchOf(b)[MISS_NUMBERS[v.number].field]));
  const field = MISS_NUMBERS[v.number].field;
  return balls.map((b) => {
    const launch = launchOf(b);
    const x = launch[field];
    const m = own.get(morningOf.get(b) ?? -1) ?? x;
    launch[field] =
      v.kind === 'average'
        ? x + shift
        : m + (1 - settings.spreadTighter) * (x - m);
    return launch;
  });
}

/**
 * One miss priced (§3): the balls as hit against the what-if, both flown by
 * the same model, on the same hole, each with its own best aim.
 */
export function priceMiss(
  v: MissVariant,
  now: readonly Finish[],
  whatIf: readonly Finish[],
  rng: Rng,
  settings: RankingSettings = RANKING_DEFAULTS,
): RankedMiss | null {
  const { club, number, kind } = v;
  const balls = ballsOf(club);
  if (balls.length < 6) return null;
  const read = fieldOf(number);
  const morningOf = morningIndex(club.mornings);
  const before = patternLoss(now, club.role);
  const after = patternLoss(whatIf, club.role, {
    holeYd: before.holeYd,
    aimYd: bestAim(whatIf, club.role, before.holeYd),
  });
  const perRound =
    club.role === 'approach'
      ? settings.approachesPerRound
      : settings.teeShotsPerRound;
  const cost = Math.max(0, (before.perShot - after.perShot) * perRound);
  // its range: resample the balls, holes and aims held
  const draws: number[] = [];
  for (let i = 0; i < settings.resamples; i += 1) {
    let d = 0;
    for (let k = 0; k < balls.length; k += 1) {
      const j = Math.floor(rng() * balls.length);
      d += before.perBall[j] - after.perBall[j];
    }
    draws.push(Math.max(0, (d / balls.length) * perRound));
  }
  draws.sort((a, b) => a - b);
  const share = expectedShareInNext(priorGrid(kind), 0);
  const values = balls.map((b) => launchOf(b)[MISS_NUMBERS[number].field]);
  const own = morningMeans(balls, read, morningOf);
  return {
    id: missId(number, kind),
    clubId: club.clubId,
    role: club.role,
    number,
    kind,
    cost,
    costRange: [quantile(draws, 0.1), quantile(draws, 0.9)],
    share,
    value: cost * share,
    now:
      kind === 'average'
        ? mean(values)
        : Math.sqrt(
            sampleVar(
              values.map(
                (x, i) => x - (own.get(morningOf.get(balls[i]) ?? -1) ?? x),
              ),
            ),
          ),
    balls: balls.length,
    moves: movesFor(
      balls,
      badness(balls, read, kind, morningOf),
      morningOf,
      settings.moveSure,
    ),
  };
}

/** The aim that costs a pattern least on a given hole. */
function bestAim(
  finishes: readonly Finish[],
  role: ShotRole,
  holeYd: number,
): number {
  let best = { aim: 0, loss: Infinity };
  for (let aim = -15; aim <= 15; aim += 2.5) {
    const loss = patternLoss(finishes, role, { holeYd, aimYd: aim }).perShot;
    if (loss < best.loss) best = { aim, loss };
  }
  return best.aim;
}

/**
 * Most valuable first. Two too close to call: the 7-iron's (the approach)
 * goes first (§3).
 */
export function orderMisses(
  misses: readonly RankedMiss[],
  settings: RankingSettings = RANKING_DEFAULTS,
): RankedMiss[] {
  const out = [...misses].sort((a, b) => b.value - a.value);
  const [first, second] = out;
  if (
    first &&
    second &&
    first.role === 'tee' &&
    second.role === 'approach' &&
    first.value - second.value <= settings.closeCall * first.value
  ) {
    out[0] = second;
    out[1] = first;
  }
  return out;
}

/** The main clubs' misses ranked, every flight flown here. */
export function rankMisses(
  clubs: readonly ClubBalls[],
  fly: Fly,
  rng: Rng,
  settings: RankingSettings = RANKING_DEFAULTS,
): RankedMiss[] {
  const flown = (club: ClubBalls, launches: LaunchConditions[]): Finish[] =>
    launches.map((l) => finishOf(fly(l), club.role));
  const now = new Map(clubs.map((c) => [c, flown(c, launchesNow(c))]));
  const out: RankedMiss[] = [];
  for (const v of missVariants(clubs)) {
    const priced = priceMiss(
      v,
      now.get(v.club) ?? [],
      flown(v.club, whatIfLaunches(v, settings)),
      rng,
      settings,
    );
    if (priced) out.push(priced);
  }
  return orderMisses(out, settings);
}
