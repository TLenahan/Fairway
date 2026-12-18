import { DEFAULT_SHOT_TAGS, LaunchConditions, ShotRecord } from '@golf/types';

import { normal, Rng, seededRng } from './random';
import {
  ClubBalls,
  launchesNow,
  missVariants,
  orderMisses,
  priceMiss,
  RankedMiss,
  RANKING_DEFAULTS,
  RankingSettings,
  whatIfLaunches,
} from './ranking';
import { finishOf, Fly } from './strokes';

/** A plain flight: carry from ball speed, offline from start line and curve. */
const fly: Fly = (l: LaunchConditions) => {
  const carryM = l.ballSpeedMs * 2.65;
  const offlineM =
    carryM * Math.sin((l.launchDirectionDeg * Math.PI) / 180) +
    l.sidespinRpm * 0.012;
  return { carryM, totalM: carryM * 1.08, offlineM };
};

/** Every miss priced and ordered, as the hub does it a slice at a time. */
function rankMisses(
  clubs: readonly ClubBalls[],
  flyIt: Fly,
  rng: Rng,
  settings: RankingSettings = RANKING_DEFAULTS,
): RankedMiss[] {
  const flown = (club: ClubBalls, launches: LaunchConditions[]) =>
    launches.map((l) => finishOf(flyIt(l), club.role));
  const out: RankedMiss[] = [];
  for (const v of missVariants(clubs)) {
    const m = priceMiss(
      v,
      flown(v.club, launchesNow(v.club)),
      flown(v.club, whatIfLaunches(v, settings)),
      rng,
      settings,
    );
    if (m) out.push(m);
  }
  return orderMisses(out, settings);
}

let n = 0;
/** One 7-iron check ball: start line `dir`°, club path following it. */
function ball(
  sessionId: string,
  dir: number,
  over: { path?: number; speed?: number; face?: number } = {},
): ShotRecord {
  n += 1;
  const launch: LaunchConditions = {
    ballSpeedMs: over.speed ?? 54,
    launchAngleDeg: 18,
    launchDirectionDeg: dir,
    backspinRpm: 6200,
    sidespinRpm: 150,
    rollspinRpm: 6200,
  };
  const f = fly(launch);
  return {
    ...DEFAULT_SHOT_TAGS,
    id: `b${n}`,
    sessionId,
    clubId: 'iron',
    shotGuid: `g${n}`,
    capturedAt: n,
    discarded: false,
    intent: 'stock',
    warmup: false,
    testBall: true,
    measured: {
      shotGuid: `g${n}`,
      handedness: 'right',
      impactTimestamp: n,
      ball: {
        speedMs: launch.ballSpeedMs,
        launchAngleDeg: launch.launchAngleDeg,
        launchDirectionDeg: dir,
        backspinRpm: launch.backspinRpm,
        sidespinRpm: launch.sidespinRpm,
        rollspinRpm: launch.rollspinRpm,
        spinAssurance: 90,
      },
      club: {
        speedMs: 39,
        pathDeg: over.path ?? 0,
        faceAngleDeg: over.face ?? 0,
        attackAngleDeg: -4,
        loftDeg: 33,
        lieDeg: 0,
        faceImpactHMm: null,
        faceImpactVMm: null,
      },
      assurance: {
        spin: 90,
        clubSpeed: 80,
        clubPath: 80,
        faceAngle: 80,
        attackAngle: 80,
        loftAngle: 80,
        lieAngle: 80,
        faceImpactLateral: 80,
        faceImpactVertical: 80,
        clubCalcMethod: null,
      },
      smashFactor: null,
      shotImgPath: null,
    },
    flight: {
      path: [],
      carryM: f.carryM,
      totalM: f.totalM,
      apexM: 30,
      descentDeg: 45,
      flightTimeS: 6,
      offlineM: f.offlineM,
      curveM: 0,
      landing: { x: f.carryM, z: f.offlineM },
      rolloutM: 0,
      computed: true,
    },
  };
}

/** 10 mornings of 6 balls: start line 9° right on average (more than aiming
    off can cover), spread 2°; the club path carries the miss; the face is
    random noise. */
function baseline(): ShotRecord[][] {
  const rng = seededRng(4);
  const out: ShotRecord[][] = [];
  for (let d = 0; d < 10; d += 1) {
    out.push([]);
    for (let b = 0; b < 6; b += 1) {
      const dir = 9 + 2 * normal(rng);
      out[d].push(
        ball(`m${d}`, dir, {
          path: 0.8 * dir + 0.5 * normal(rng),
          face: 3 * normal(rng),
        }),
      );
    }
  }
  return out;
}

describe('what to work on (§3, §12)', () => {
  const ranked = rankMisses(
    [{ clubId: 'iron', role: 'approach', mornings: baseline() }],
    fly,
    seededRng(1),
  );
  const startLine = ranked.find((r) => r.id === 'startLine-average');

  it('prices each miss in strokes a round, with a range, and values it by the share back in 10 days', () => {
    expect(startLine).toBeDefined();
    if (!startLine) return;
    expect(startLine.cost).toBeGreaterThan(0.2);
    expect(startLine.costRange[0]).toBeLessThanOrEqual(startLine.cost);
    expect(startLine.costRange[1]).toBeGreaterThanOrEqual(startLine.cost);
    // no data of its own yet: two thirds for an average, a third for a spread
    expect(startLine.share).toBeCloseTo(0.67, 2);
    expect(ranked.find((r) => r.kind === 'spread')?.share).toBeCloseTo(0.33, 2);
    expect(startLine.value).toBeCloseTo(startLine.cost * startLine.share);
  });

  it('ranks by value, most first', () => {
    const values = ranked.map((r) => r.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    expect(ranked[0].id).toBe('startLine-average');
  });

  it('offers a move only when your good and bad balls back it; its target is its average on your good balls', () => {
    const moves = startLine?.moves ?? [];
    expect(moves.map((m) => m.move)).toEqual(['path']);
    const [path] = moves;
    // good balls start near the call, so their path is near 0; never a tour number
    expect(Math.abs(path.target)).toBeLessThan(Math.abs(path.baseline));
    expect(path.chance).toBeGreaterThanOrEqual(0.8);
  });

  it('never ranks or backs anything with the face angle', () => {
    expect(ranked.every((r) => !r.id.includes('face'))).toBe(true);
    expect(
      ranked.flatMap((r) => r.moves).every((m) => String(m.move) !== 'face'),
    ).toBe(true);
  });

  it('two misses too close to call: the 7-iron’s goes first', () => {
    const mornings = baseline();
    const drive = mornings.map((m) =>
      m.map((b) => ({ ...b, clubId: 'driver' })),
    );
    const both = rankMisses(
      [
        { clubId: 'driver', role: 'tee', mornings: drive },
        { clubId: 'iron', role: 'approach', mornings },
      ],
      fly,
      seededRng(1),
      {
        approachesPerRound: 16,
        teeShotsPerRound: 14,
        spreadTighter: 0.2,
        closeCall: 10,
        resamples: 50,
        moveSure: 0.8,
      },
    );
    expect(both[0].role).toBe('approach');
  });
});

describe('a what-if that changes nothing costs nothing', () => {
  it('a spread made 0% tighter prices at 0, flown by the same model as the balls', () => {
    const none = rankMisses(
      [{ clubId: 'iron', role: 'approach', mornings: baseline() }],
      fly,
      seededRng(1),
      {
        approachesPerRound: 16,
        teeShotsPerRound: 14,
        spreadTighter: 0,
        closeCall: 0.1,
        resamples: 20,
        moveSure: 0.8,
      },
    ).filter((m) => m.kind === 'spread');
    expect(none.length).toBeGreaterThan(0);
    expect(none.every((m) => m.cost === 0)).toBe(true);
  });

  it('a 20% tighter start line about each morning’s own average is worth something', () => {
    const spread = rankMisses(
      [{ clubId: 'iron', role: 'approach', mornings: baseline() }],
      fly,
      seededRng(1),
    ).find((m) => m.id === 'startLine-spread');
    expect(spread?.cost).toBeGreaterThan(0);
    expect(spread?.costRange[0]).toBeLessThanOrEqual(spread?.cost ?? 0);
  });
});
