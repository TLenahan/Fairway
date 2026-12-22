import {
  freeVisitBalls,
  offerTwoWorkVisits,
  visitStats,
  ballLimit,
  isTestBall,
  planDay,
  PlanClubs,
  programDayOf,
} from './day-plan';

const clubs: PlanClubs = {
  iron: '7i',
  driver: 'dr',
  third: ['pw', 'hy', '3w'],
};

describe('the practice day plan (sections 1 and 12)', () => {
  it('a baseline day: 7-iron check in two halves, driver check, a third club, two wedge games, free — 37 balls', () => {
    const plan = planDay(1, clubs);
    expect(plan.phase).toBe('baseline');
    expect(
      plan.visits.map((v) => [v.index, v.kind, v.clubId, v.balls]),
    ).toEqual([
      [1, 'check', '7i', 10],
      [2, 'check', 'dr', 10],
      [3, 'check', 'pw', 5],
      [4, 'wedge-game', null, 6],
      [5, 'wedge-game', null, 6],
      [6, 'free', null, null],
    ]);
    const balls = plan.visits.reduce((n, v) => n + (v.balls ?? 0), 0);
    expect(balls).toBe(37);
    expect(plan.visits[0].restrapAfterBall).toBe(5);
    expect(plan.visits[1].restrapAfterBall).toBeNull();
  });

  it('every check ball is a test ball, and shows after the visit; the wedge game tests its first 2', () => {
    const plan = planDay(1, clubs);
    for (const v of plan.visits.filter((x) => x.kind === 'check')) {
      expect(v.testBalls).toHaveLength(v.balls ?? 0);
      expect(v.showAfter).toBe('visit');
    }
    const wedge = plan.visits[3];
    expect(wedge.testBalls).toEqual([1, 2]);
    expect(isTestBall(wedge, 2)).toBe(true);
    expect(isTestBall(wedge, 3)).toBe(false);
    expect(plan.visits[5].testBalls).toEqual([]);
  });

  it('rotates the third club day by day', () => {
    expect([1, 2, 3, 4].map((d) => planDay(d, clubs).visits[2].clubId)).toEqual(
      ['pw', 'hy', '3w', 'pw'],
    );
  });

  it('after 10 baseline days, the plain layout: no re-strap', () => {
    const plan = planDay(11, clubs);
    expect(plan.phase).toBe('plain');
    expect(plan.visits[0].restrapAfterBall).toBeNull();
    expect(planDay(10, clubs).phase).toBe('baseline');
  });

  it('a setup photo once a week (every 5 practice days)', () => {
    expect([1, 2, 5, 6, 11].map((d) => planDay(d, clubs).setupPhoto)).toEqual([
      true,
      false,
      false,
      true,
      true,
    ]);
  });

  it('leaves out a club the bag does not have', () => {
    const plan = planDay(1, { iron: '7i', driver: null, third: [] });
    expect(plan.visits.map((v) => v.kind)).toEqual([
      'check',
      'wedge-game',
      'wedge-game',
      'free',
    ]);
  });
});

describe('steady ball count', () => {
  it('no day more than 10% over the largest of the last 4 weeks, rounded up', () => {
    expect(ballLimit([30, 37, 20])).toBe(41);
    expect(ballLimit([40])).toBe(44);
    expect(ballLimit([])).toBeNull();
  });
});

describe('practice day number', () => {
  it('counts days that had a planned visit; today is the next one until its first visit', () => {
    expect(programDayOf('2026-12-20', [])).toBe(1);
    expect(programDayOf('2026-12-20', ['2026-12-18', '2026-12-19'])).toBe(3);
    expect(
      programDayOf('2026-12-19', ['2026-12-18', '2026-12-19', '2026-12-19']),
    ).toBe(2);
  });
});

describe('the free visit under the steady ball count', () => {
  it('stops the free visit before the day goes over the limit', () => {
    expect(freeVisitBalls(41, 37, 0)).toBe(4);
    expect(freeVisitBalls(41, 41, 0)).toBe(0);
    expect(freeVisitBalls(41, 45, 0)).toBe(0);
  });

  it('never cuts a planned visit: their balls are held back first', () => {
    // 20 hit, 17 still planned: the free visit gets only what is left over
    expect(freeVisitBalls(41, 20, 17)).toBe(4);
    // planned visits alone fill the limit: no free balls, and nothing cut
    expect(freeVisitBalls(30, 20, 17)).toBe(0);
  });

  it('has no cap with no history', () => {
    expect(freeVisitBalls(null, 50, 0)).toBeNull();
  });
});

describe('visit length and count (§12, 18 December)', () => {
  const MIN = 60_000;
  const day = (planned: number, had: number, lengths: number[]) => ({
    planned,
    had,
    lengthsMs: lengths.map((m) => m * MIN),
  });

  it('reads the usual visit length and the visits a day', () => {
    const stats = visitStats([
      day(6, 6, [8, 6, 7, 4, 4]),
      day(6, 5, [9, 7, 6, 5, 5]),
    ]);
    expect(stats.usualMin).toBe(6);
    expect(stats.perDay).toBe(5.5);
    expect(stats.shortDays).toBe(1);
    expect(visitStats([]).usualMin).toBeNull();
  });

  it('offers the day with two work visits only with a focus, when most of the last 10 days fell short', () => {
    const short = Array.from({ length: 10 }, (_, i) =>
      day(6, i < 6 ? 4 : 6, [6]),
    );
    const stats = visitStats(short);
    expect(offerTwoWorkVisits(stats, true, 3)).toBe(true);
    expect(offerTwoWorkVisits(stats, false, 3)).toBe(false);
    // already on two work visits: nothing to offer
    expect(offerTwoWorkVisits(stats, true, 2)).toBe(false);
    // half short is not most
    const half = visitStats(
      Array.from({ length: 10 }, (_, i) => day(6, i < 5 ? 4 : 6, [6])),
    );
    expect(offerTwoWorkVisits(half, true, 3)).toBe(false);
    // fewer than 10 days to read
    expect(offerTwoWorkVisits(visitStats(short.slice(0, 9)), true, 3)).toBe(
      false,
    );
  });
});

describe('the re-strap in the morning check (§12, Wrist sensor)', () => {
  const clubs = { iron: 'i7', driver: 'dr', third: [] };
  it('splits the morning check in the first baseline, and past it while the strap-on test runs', () => {
    expect(planDay(3, clubs).visits[0].restrapAfterBall).toBe(5);
    expect(planDay(12, clubs).visits[0].restrapAfterBall).toBeNull();
    expect(
      planDay(12, clubs, undefined, null, true).visits[0].restrapAfterBall,
    ).toBe(5);
  });

  it('splits whichever club is the morning club once a focus runs', () => {
    const focus = { clubId: 'dr', day: 4, otherClubId: 'i7' };
    const plan = planDay(14, clubs, undefined, focus, true);
    expect(plan.visits[0]).toMatchObject({ clubId: 'dr', restrapAfterBall: 5 });
    expect(
      planDay(14, clubs, undefined, focus, false).visits[0].restrapAfterBall,
    ).toBeNull();
  });
});
