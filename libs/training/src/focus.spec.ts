import {
  DEFAULT_SHOT_TAGS,
  Focus,
  FocusCue,
  MeasuredShot,
  Session,
  ShotRecord,
} from '@golf/types';

import { isOtherClubDay, planDay } from './day-plan';
import { normal, seededRng } from './random';
import { curve, splitWobble, withinNoise } from './testing/simulate';
import {
  FocusDay,
  Morning,
  focusBaseline,
  focusDays,
  focusProgress,
  WorkVisit,
} from './focus';

/* A path focus: baseline about 3.0°, target 1.0°, spread 1°: 2 spreads. */
const BASELINE = [3.2, 2.8, 3.1, 2.9, 3.0, 3.3, 2.7, 3.0, 3.1, 2.9];
const focus: Focus = {
  id: 'f',
  clubId: 'iron',
  move: 'path',
  miss: null,
  target: 1,
  targetFrom: 'good-balls',
  rebuild: false,
  lessonDate: null,
  baselineMornings: BASELINE,
  baselineBalls: BASELINE.map(() => 10),
  baselineSpread: 1,
  startedDay: '2027-01-01',
  endedAt: null,
  endReason: null,
  createdAt: 0,
};
const cue = (
  id: string,
  role: FocusCue['role'],
  decidedOn = '2027-01-01',
): FocusCue => ({
  id,
  focusId: 'f',
  text: id,
  role,
  decidedOn,
  reason: null,
  createdAt: 0,
});
const PICKS = [cue('hum-a', 'pick'), cue('hum-b', 'pick')];

const dayName = (i: number): string => `2027-01-${String(i).padStart(2, '0')}`;

/** A work visit with four cued balls at `cued`° and ball 1 at `first`°. */
const visit = (
  work: number,
  cueId: string,
  cued: number,
  first: number | null = 3,
  inHead: WorkVisit['cueInHead'] = 'cue',
): WorkVisit => ({
  work,
  cueId,
  cueInHead: inHead,
  firstBall: first,
  cued: [cued, cued, cued, cued],
});

/** A focus day with a morning at `morning`° (11 balls) and these visits. */
const day = (
  i: number,
  work: WorkVisit[],
  morning: number | null = 3,
): FocusDay => ({
  day: dayName(i),
  index: i,
  morning:
    morning === null
      ? null
      : {
          values: Array.from(
            { length: 11 },
            (_, k) => morning + (k % 2 ? 0.4 : -0.4),
          ),
          ballsHit: 11,
          complete: true,
          closed: true,
        },
  work,
});

/** Days 1 and 2: the cue pick, hum-a at the target, hum-b at the old normal. */
const pickDays = (): FocusDay[] => [
  day(1, [visit(1, 'hum-a', 1), visit(2, 'hum-b', 3), visit(3, 'hum-a', 1)]),
  day(2, [visit(1, 'hum-b', 3), visit(2, 'hum-a', 1), visit(3, 'hum-b', 3)]),
];

describe('a focus at work (training design §2, §5, §12)', () => {
  it('the quick cue pick takes each cue’s first 12 cued balls and picks the closer one; step 1 starts the next day', () => {
    const p = focusProgress(focus, PICKS, pickDays());
    expect(p.agreed).toBeCloseTo(2);
    expect(p.pick.counted).toEqual([
      { cueId: 'hum-a', balls: 12 },
      { cueId: 'hum-b', balls: 12 },
    ]);
    expect(p.pick.verdict).toMatchObject({ status: 'picked', cue: 0 });
    expect(p.pick.decidedOn).toBe(dayName(2));
    expect(p.workCue).toEqual({ cueId: 'hum-a', decidedOn: dayName(2) });
    // balls with the winner on the pick's last day don't count for step 1
    expect(p.step1.counted).toBe(0);
    expect(p.need).toBeNull();
  });

  it('a visit whose tap says the cue wasn’t in your head is left out of the pick and step 1', () => {
    const days = pickDays();
    days[0].work[0] = visit(1, 'hum-a', 1, 3, 'other');
    const p = focusProgress(focus, PICKS, days);
    expect(p.pick.counted[0].balls).toBe(8);
    expect(p.pick.verdict.status).toBe('running');
  });

  it('too close to call: you choose, and your pick answers it from the next day', () => {
    const days = [
      day(1, [
        visit(1, 'hum-a', 2),
        visit(2, 'hum-b', 2),
        visit(3, 'hum-a', 2),
      ]),
      day(2, [
        visit(1, 'hum-b', 2),
        visit(2, 'hum-a', 2),
        visit(3, 'hum-b', 2),
      ]),
    ];
    let p = focusProgress(focus, PICKS, days);
    expect(p.need).toMatchObject({ kind: 'choose-cue' });
    expect(p.workCue).toBeNull();
    const mine = cue('mine', 'work', dayName(2));
    p = focusProgress(
      focus,
      [...PICKS, mine],
      [...days, day(3, [visit(1, 'mine', 1)])],
    );
    expect(p.need).toBeNull();
    expect(p.workCue?.cueId).toBe('mine');
    expect(p.step1.counted).toBe(4);
  });

  it('step 1: 24 cued balls with the work cue; at least 12 past halfway passes', () => {
    const days = [
      ...pickDays(),
      day(3, [
        visit(1, 'hum-a', 1.5),
        visit(2, 'hum-a', 1.5),
        visit(3, 'hum-a', 1.5),
      ]),
      day(4, [
        visit(1, 'hum-a', 1.5),
        visit(2, 'hum-a', 1.5),
        visit(3, 'hum-a', 1.5),
      ]),
    ];
    const p = focusProgress(focus, PICKS, days);
    expect(p.step1.blocks).toHaveLength(1);
    expect(p.step1.blocks[0].verdict).toMatchObject({
      status: 'passed',
      pastHalfway: 24,
      tooFar: false,
    });
    expect(p.step1.passedOn).toBe(dayName(4));
  });

  it('step 1 fails: a new cue, asking for more when the balls fell short; a second failure parks the move', () => {
    const short = (i: number, cueId: string): FocusDay =>
      day(i, [
        visit(1, cueId, 2.9),
        visit(2, cueId, 2.9),
        visit(3, cueId, 2.9),
      ]);
    let p = focusProgress(focus, PICKS, [
      ...pickDays(),
      short(3, 'hum-a'),
      short(4, 'hum-a'),
    ]);
    expect(p.step1.blocks[0].verdict.status).toBe('failed');
    expect(p.need).toEqual({ kind: 'new-cue', more: true });
    expect(p.parked).toBeNull();
    // the new cue, written that day, answers it and starts the next day
    const next = cue('more', 'work', dayName(4));
    p = focusProgress(
      focus,
      [...PICKS, next],
      [
        ...pickDays(),
        short(3, 'hum-a'),
        short(4, 'hum-a'),
        short(5, 'more'),
        short(6, 'more'),
      ],
    );
    expect(p.step1.blocks.map((b) => b.cueId)).toEqual(['hum-a', 'more']);
    expect(p.parked).toContain('parked');
  });

  it('too far: cued balls averaging more than a spread past the target ask for a toned-down cue', () => {
    const far = (i: number): FocusDay =>
      day(i, [
        visit(1, 'hum-a', -0.5),
        visit(2, 'hum-a', -0.5),
        visit(3, 'hum-a', -0.5),
      ]);
    const p = focusProgress(focus, PICKS, [...pickDays(), far(3), far(4)]);
    expect(p.step1.blocks[0].verdict).toMatchObject({
      status: 'passed',
      tooFar: true,
    });
    expect(p.need).toEqual({ kind: 'tone-down' });
  });

  it('step 2: once step 1 passes, the next 10 first balls of work visits 2 and 3', () => {
    const work = (i: number, first: number): FocusDay =>
      day(i, [
        visit(1, 'hum-a', 1.5, first),
        visit(2, 'hum-a', 1.5, first),
        visit(3, 'hum-a', 1.5, first),
      ]);
    // step 1 passes on day 4; days 3 and 4's first balls are too early
    const days = [...pickDays(), work(3, 1), work(4, 1)];
    for (let i = 5; i <= 9; i += 1) days.push(work(i, 1.8));
    const p = focusProgress(focus, PICKS, days);
    expect(p.step2.blocks).toEqual([
      {
        day: dayName(9),
        verdict: { status: 'passed', average: expect.closeTo(1.2, 5) },
      },
    ]);
    expect(p.step2.passedOn).toBe(dayName(9));
  });

  it('step 3 is looked at once a week, on the focus’s days 5, 10, …', () => {
    const days = [...pickDays()];
    for (let i = 3; i <= 10; i += 1) days.push(day(i, [], 1.2));
    const p = focusProgress(focus, PICKS, days);
    // day 5's window still holds the pick days' old mornings
    expect(p.step3.looks.map((l) => [l.index, l.verdict.status])).toEqual([
      [5, 'not-yet'],
      [10, 'passed'],
    ]);
    expect(p.step3.passedOn).toBe(dayName(10));
    // a day 4 look never happens, whatever the mornings say
    const early = focusProgress(focus, PICKS, days.slice(0, 4));
    expect(early.step3.looks).toEqual([]);
  });

  it('a cue decided today waits for tomorrow; today keeps the cue it had', () => {
    const fail = (i: number, cueId: string): FocusDay =>
      day(i, [
        visit(1, cueId, 2.9),
        visit(2, cueId, 2.9),
        visit(3, cueId, 2.9),
      ]);
    const days = [...pickDays(), fail(3, 'hum-a'), fail(4, 'hum-a')];
    const next = cue('new', 'work', dayName(4));
    const p = focusProgress(focus, [...PICKS, next], days, dayName(4));
    expect(p.workCue?.cueId).toBe('new');
    expect(p.cueToday?.cueId).toBe('hum-a');
    expect(
      focusProgress(focus, [...PICKS, next], days, dayName(5)).cueToday?.cueId,
    ).toBe('new');
  });

  it('once step 3 has confirmed the change, failed cues ask for a new one but never park the move', () => {
    const days = [...pickDays()];
    for (let i = 3; i <= 10; i += 1) days.push(day(i, [], 1.2));
    const fail = (i: number, cueId: string): FocusDay =>
      day(
        i,
        [visit(1, cueId, 2.9), visit(2, cueId, 2.9), visit(3, cueId, 2.9)],
        1.2,
      );
    const next = cue('next', 'work', dayName(12));
    const p = focusProgress(
      focus,
      [...PICKS, next],
      [
        ...days,
        fail(11, 'hum-a'),
        fail(12, 'hum-a'),
        fail(13, 'next'),
        fail(14, 'next'),
      ],
    );
    expect(p.step3.passedOn).toBe(dayName(10));
    expect(p.step1.blocks.map((b) => b.verdict.status)).toEqual([
      'failed',
      'failed',
    ]);
    expect(p.parked).toBeNull();
    expect(p.need).toEqual({ kind: 'new-cue', more: true });
  });

  it('a step-3 pass on the morning of a second failure still stops the move being parked', () => {
    const fail = (i: number, cueId: string, morning = 3): FocusDay =>
      day(
        i,
        [visit(1, cueId, 2.9), visit(2, cueId, 2.9), visit(3, cueId, 2.9)],
        morning,
      );
    const next = cue('next', 'work', dayName(4));
    // cue 1 fails on day 4; days 5-9 quiet; cue 2's block fails on day 10,
    // the morning step 3 passes
    const days = [...pickDays(), fail(3, 'hum-a'), fail(4, 'hum-a')];
    for (let i = 5; i <= 9; i += 1) days.push(day(i, [], 1.2));
    days.push(fail(10, 'next', 1.2));
    days[2] = day(
      3,
      [visit(1, 'hum-a', 2.9), visit(2, 'hum-a', 2.9), visit(3, 'hum-a', 2.9)],
      1.2,
    );
    days[3] = day(
      4,
      [visit(1, 'hum-a', 2.9), visit(2, 'hum-a', 2.9), visit(3, 'hum-a', 2.9)],
      1.2,
    );
    // 24 balls of 'next' need two days: day 9 and day 10
    days[8] = day(
      9,
      [visit(1, 'next', 2.9), visit(2, 'next', 2.9), visit(3, 'next', 2.9)],
      1.2,
    );
    const p = focusProgress(focus, [...PICKS, next], days);
    expect(
      p.step1.blocks.map((b) => [b.cueId, b.day, b.verdict.status]),
    ).toEqual([
      ['hum-a', dayName(4), 'failed'],
      ['next', dayName(10), 'failed'],
    ]);
    expect(p.step3.passedOn).toBe(dayName(10));
    expect(p.parked).toBeNull();
  });

  it('with no morning on a look day, the look still comes before that day’s work', () => {
    const fail = (i: number, cueId: string): FocusDay =>
      day(
        i,
        [visit(1, cueId, 2.9), visit(2, cueId, 2.9), visit(3, cueId, 2.9)],
        1.2,
      );
    const next = cue('next', 'work', dayName(4));
    const days = [...pickDays(), fail(3, 'hum-a'), fail(4, 'hum-a')];
    for (let i = 5; i <= 8; i += 1) days.push(day(i, [], 1.2));
    days.push(fail(9, 'next'));
    // day 10: check skipped, the second cue fails
    days.push({ ...fail(10, 'next'), morning: null });
    const p = focusProgress(focus, [...PICKS, next], days, dayName(10));
    expect(p.step3.passedOn).toBe(dayName(10));
    expect(p.parked).toBeNull();
  });

  it('today’s morning stays out of the estimate until whole; readings sit at the days worked before them', () => {
    const half = day(3, []);
    const partial: FocusDay = {
      ...half,
      morning: half.morning && {
        ...half.morning,
        complete: false,
        closed: false,
      },
    };
    const a = focusProgress(focus, PICKS, [...pickDays(), partial], dayName(3));
    const b = focusProgress(focus, PICKS, pickDays(), dayName(3));
    expect(a.step3.mornings).toBe(b.step3.mornings);
    expect(a.learning).toEqual(b.learning);
    // a morning-only day doesn't add a day of work
    const c = focusProgress(focus, PICKS, [...pickDays(), half], dayName(4));
    expect(c.step3.mornings).toBe(b.step3.mornings + 1);
    expect(c.learning.dose).toBe(2);
  });

  it('a work visit started with no ball yet leaves today’s 10-ball morning open', () => {
    const open10 = (closed: boolean, work: WorkVisit[]): FocusDay => {
      const d = day(5, work, 1.2);
      return {
        ...d,
        morning: d.morning && {
          values: d.morning.values.slice(0, 10),
          ballsHit: 10,
          complete: false,
          closed,
        },
      };
    };
    const before = [...pickDays(), day(3, [], 1.2), day(4, [], 1.2)];
    const none = focusProgress(focus, PICKS, before, dayName(5));
    const started = focusProgress(
      focus,
      PICKS,
      [
        ...before,
        open10(false, [{ ...visit(1, 'hum-a', 1), cued: [], firstBall: null }]),
      ],
      dayName(5),
    );
    expect(started.step3.looks).toEqual(none.step3.looks);
    expect(started.learning.halfway).toEqual(none.learning.halfway);
    expect(started.step3.mornings).toBe(none.step3.mornings);
    // once its first ball is in (here discarded) the morning is closed
    const hit = focusProgress(
      focus,
      PICKS,
      [...before, open10(true, [{ ...visit(1, 'hum-a', 1), firstBall: null }])],
      dayName(5),
    );
    expect(hit.step3.mornings).toBe(none.step3.mornings + 1);
    expect(hit.step3.looks.map((l) => l.index)).toEqual([5]);
  });

  it('an abandoned empty work visit then a second failure on a look day: the look still comes first', () => {
    const fail = (i: number, cueId: string): FocusDay =>
      day(
        i,
        [visit(1, cueId, 2.9), visit(2, cueId, 2.9), visit(3, cueId, 2.9)],
        1.2,
      );
    const next = cue('next', 'work', dayName(4));
    const days = [...pickDays(), fail(3, 'hum-a'), fail(4, 'hum-a')];
    for (let i = 5; i <= 8; i += 1) days.push(day(i, [], 1.2));
    days.push(fail(9, 'next'));
    const ten = fail(10, 'next');
    days.push({
      ...ten,
      work: [
        { ...visit(1, 'next', 0), cued: [], firstBall: null },
        ...ten.work,
      ],
    });
    const p = focusProgress(focus, [...PICKS, next], days, dayName(10));
    expect(p.step3.passedOn).toBe(dayName(10));
    expect(p.parked).toBeNull();
  });

  it('after step 1 has passed, a new cue’s block that falls short asks for another cue', () => {
    const work = (i: number, cueId: string, at: number): FocusDay =>
      day(i, [visit(1, cueId, at), visit(2, cueId, at), visit(3, cueId, at)]);
    const toned = cue('toned', 'work', dayName(4));
    const p = focusProgress(
      focus,
      [...PICKS, toned],
      [
        ...pickDays(),
        work(3, 'hum-a', -0.5),
        work(4, 'hum-a', -0.5),
        work(5, 'toned', 2.9),
        work(6, 'toned', 2.9),
      ],
    );
    expect(p.step1.passedOn).toBe(dayName(4));
    expect(p.step1.blocks[1].verdict.status).toBe('failed');
    expect(p.need).toEqual({ kind: 'new-cue', more: true });
    expect(p.parked).toBeNull();
  });

  it('a weekly look today waits until the morning is whole (ball 1 of the first work visit)', () => {
    const days = [...pickDays()];
    for (let i = 3; i <= 10; i += 1) days.push(day(i, [], 1.2));
    const last = days[9];
    days[9] = {
      ...last,
      morning: last.morning && {
        ...last.morning,
        complete: false,
        closed: false,
      },
    };
    expect(
      focusProgress(focus, PICKS, days, dayName(10)).step3.passedOn,
    ).toBeNull();
    expect(focusProgress(focus, PICKS, days, dayName(11)).step3.passedOn).toBe(
      dayName(10),
    );
  });

  it('the learning estimate counts a day as worked once it has a work visit', () => {
    const today = day(3, []);
    const a = focusProgress(focus, PICKS, [...pickDays(), today]);
    const b = focusProgress(focus, PICKS, pickDays());
    expect(a.learning.dose).toBe(b.learning.dose);
  });

  it('the learning estimate starts from the usual speed: about two thirds in the first 10 days', () => {
    const p = focusProgress(focus, PICKS, []);
    expect(p.learning.shareNext10).toBeCloseTo(0.67, 2);
    expect(p.learning.halfway).toEqual([2, 18]);
  });

  it('the learning estimate moves with your mornings', () => {
    const days = Array.from({ length: 10 }, (_, k) =>
      day(k + 1, [visit(1, 'hum-a', 1)], 3 - 2 * (1 - 0.5 ** ((k + 1) / 2))),
    );
    const p = focusProgress(focus, PICKS, days);
    expect(p.learning.halfway[1]).toBeLessThan(18);
    expect(p.learning.gainSoFar).toBeGreaterThan(1);
  });
});

describe('the focus baseline (§12)', () => {
  const morning = (centre: number): Morning => ({
    values: Array.from({ length: 10 }, (_, k) => centre + (k % 2 ? 1 : -1)),
    ballsHit: 10,
    complete: false,
    closed: false,
  });

  it('is the club’s last 10 mornings with enough readings, and their pooled spread', () => {
    const mornings = [
      morning(9),
      { values: [1, 2, 3], ballsHit: 10, complete: false, closed: false }, // too few: left out
      ...Array.from({ length: 10 }, (_, k) => morning(k)),
    ];
    const b = focusBaseline(mornings);
    expect(b?.mornings).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(b?.balls).toEqual(Array.from({ length: 10 }, () => 10));
    expect(b?.spread).toBeCloseTo(Math.sqrt(10 / 9));
  });

  it('waits for 10 mornings', () => {
    expect(
      focusBaseline(Array.from({ length: 9 }, (_, k) => morning(k))),
    ).toBeNull();
  });
});

/* ── from the stored sessions and shots ──────────────────────────────────── */

const measured = (pathDeg: number | null): MeasuredShot => ({
  shotGuid: 'g',
  handedness: 'right',
  impactTimestamp: 1,
  ball: {
    speedMs: 50,
    launchAngleDeg: 18,
    launchDirectionDeg: 0,
    backspinRpm: 6000,
    sidespinRpm: 0,
    rollspinRpm: 6000,
    spinAssurance: 90,
  },
  club: {
    speedMs: 38,
    pathDeg,
    faceAngleDeg: 0,
    attackAngleDeg: -4,
    loftDeg: 30,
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
});

let n = 0;
const shot = (
  sessionId: string,
  ball: number,
  pathDeg: number | null,
  over: Partial<ShotRecord> = {},
): ShotRecord => {
  n += 1;
  return {
    ...DEFAULT_SHOT_TAGS,
    id: `s${n}`,
    sessionId,
    clubId: 'iron',
    shotGuid: `g${n}`,
    // a second apart from 9:00 on the focus's first day
    capturedAt: new Date(2027, 0, 1, 9).getTime() + n * 1000,
    discarded: false,
    intent: 'stock',
    warmup: false,
    visitBall: ball,
    measured: measured(pathDeg),
    flight: null,
    ...over,
  };
};

const session = (
  id: string,
  at: number,
  kind: Session['visitKind'],
  index: number,
  cueId: string | null = null,
): Session => ({
  id,
  name: null,
  notes: null,
  startedAt: at,
  endedAt: at + 600_000,
  environment: { altitudeM: 0, temperatureC: null, presetName: null },
  defaultIntent: 'stock',
  focusClubId: kind === 'check' || kind === 'work' ? 'iron' : null,
  visitKind: kind,
  visitIndex: index,
  cueId,
  cueInHead: null,
  firstSeenAt: null,
  createdAt: at,
});

describe('a focus’s days, from the stored visits', () => {
  it('a morning is the check’s 10 balls and ball 1 of the first work visit; cued balls are 2 to 5', () => {
    const t = new Date(2027, 0, 1, 9).getTime();
    const sessions = [
      session('check', t, 'check', 1),
      session('w1', t + 3_600_000, 'work', 2, 'hum-a'),
      session('w1-again', t + 4_000_000, 'work', 2, 'hum-a'),
      session('w2', t + 7_200_000, 'work', 3, 'hum-b'),
    ];
    const shots = new Map<string, ShotRecord[]>([
      [
        'check',
        Array.from({ length: 10 }, (_, k) =>
          shot('check', k + 1, k === 3 ? null : 2 + k / 10, {
            discarded: k === 9,
          }),
        ),
      ],
      [
        'w1',
        [
          shot('w1', 1, 1.5),
          shot('w1', 2, 1.0),
          shot('w1', 3, 1.1, { clubId: 'driver' }),
        ],
      ],
      ['w1-again', [shot('w1-again', 1, 9), shot('w1-again', 2, 0.9)]],
      ['w2', [shot('w2', 1, 2.5), shot('w2', 2, 1.2), shot('w2', 3, 1.3)]],
    ]);
    const [d] = focusDays(focus, sessions, shots);
    // 9 check balls hit (one discarded), 8 read; plus ball 1 of visit 2:
    // scored against the planned 11
    expect(d.morning?.ballsHit).toBe(11);
    expect(d.morning?.complete).toBe(true);
    expect(d.morning?.values).toHaveLength(9);
    expect(d.morning?.values.at(-1)).toBe(1.5);
    expect(d.work).toEqual([
      { work: 1, cueId: 'hum-a', cueInHead: null, firstBall: 1.5, cued: [1.0] },
      // a second go at a visit isn't cold: its ball 1 is no test
      {
        work: 1,
        cueId: 'hum-a',
        cueInHead: null,
        firstBall: null,
        cued: [0.9],
      },
      {
        work: 2,
        cueId: 'hum-b',
        cueInHead: null,
        firstBall: 2.5,
        cued: [1.2, 1.3],
      },
    ]);
  });
});

describe('a short morning (§12: at least 7 readings of 10 or 11)', () => {
  it('3 check balls and ball 1 of the first work visit make no morning score', () => {
    const t = new Date(2027, 0, 1, 9).getTime();
    const sessions = [
      session('check', t, 'check', 1),
      session('w1', t + 3_600_000, 'work', 2, 'hum-a'),
    ];
    const shots = new Map<string, ShotRecord[]>([
      ['check', [1, 2, 3].map((b) => shot('check', b, 2))],
      ['w1', [shot('w1', 1, 2), shot('w1', 2, 1)]],
    ]);
    const days = focusDays(focus, sessions, shots);
    expect(days[0].morning).toMatchObject({
      ballsHit: 11,
      complete: true,
      closed: true,
    });
    // ball 1 discarded: not whole, but closed; the re-hit doesn't count
    const discarded = new Map(shots);
    discarded.set('w1', [
      shot('w1', 1, 2, { discarded: true }),
      shot('w1', 1, 1.7),
    ]);
    expect(focusDays(focus, sessions, discarded)[0].morning).toMatchObject({
      ballsHit: 10,
      complete: false,
      closed: true,
    });
    // work hit before the check: no morning that day
    const late = [
      session('check-late', t + 9_000_000, 'check', 1),
      ...sessions.slice(1),
    ];
    const lateShots = new Map(shots);
    lateShots.set(
      'check-late',
      Array.from({ length: 10 }, (_, k) =>
        shot('check-late', k + 1, 2, { capturedAt: t + 9_100_000 + k }),
      ),
    );
    expect(focusDays(focus, late, lateShots)[0].morning).toBeNull();
    // a first ball with another club: closed at 10
    const otherClub = new Map(shots);
    otherClub.set('w1', [
      shot('w1', 1, 2, { clubId: 'driver' }),
      shot('w1', 2, 1),
    ]);
    expect(focusDays(focus, sessions, otherClub)[0].morning).toMatchObject({
      ballsHit: 10,
      complete: false,
      closed: true,
    });
    // a discarded ball 1's re-hit isn't a cold first ball for step 2 either
    expect(
      focusDays(focus, sessions, discarded)[0].work[0].firstBall,
    ).toBeNull();
    // a check ended at 0 balls and started again: the redo is the morning
    const redo = [session('check-0', t - 120_000, 'check', 1), ...sessions];
    const redoShots = new Map(shots);
    redoShots.set('check-0', []);
    expect(focusDays(focus, redo, redoShots)[0].morning?.ballsHit).toBe(11);
    // check balls hit after the work's first ball aren't the morning's
    const after = new Map(shots);
    after.set('check', [
      ...(shots.get('check') ?? []),
      shot('check', 11, 7, { capturedAt: t + 9_000_000 }),
    ]);
    expect(focusDays(focus, sessions, after)[0].morning?.values).toEqual(
      focusDays(focus, sessions, shots)[0].morning?.values,
    );
    // an empty work visit opened before the check: no morning that day
    const emptyFirst = [
      session('empty', t - 60_000, 'work', 2, 'hum-a'),
      ...sessions,
    ];
    const emptyShots = new Map(shots);
    emptyShots.set('empty', []);
    expect(focusDays(focus, emptyFirst, emptyShots)[0].morning).toBeNull();
    // a check with no ball yet and a work visit under way: no morning
    const noBall = new Map(shots);
    noBall.set('check', []);
    expect(focusDays(focus, sessions, noBall)[0].morning).toBeNull();
    // a first work visit abandoned with no ball: the next one's first ball
    // ends the morning
    const abandoned = [
      ...sessions.slice(0, 1),
      session('empty', t + 1_800_000, 'work', 2, 'hum-a'),
      ...sessions.slice(1),
    ];
    const withEmpty = new Map(shots);
    withEmpty.set('empty', []);
    expect(focusDays(focus, abandoned, withEmpty)[0].morning).toMatchObject({
      ballsHit: 11,
      complete: true,
      closed: true,
    });
    const p = focusProgress(focus, PICKS, days);
    expect(p.step3.mornings).toBe(0);
  });
});

describe('a focus day’s plan (§1)', () => {
  const clubs = { iron: 'iron', driver: 'driver', third: ['pw'] };

  it('the focus club’s check, three 5-ball work visits with an uncued ball 1, the wedge game and the free visit', () => {
    const plan = planDay(14, clubs, undefined, {
      clubId: 'iron',
      otherClubId: 'driver',
      day: 1,
    });
    expect(plan.phase).toBe('focus');
    expect(
      plan.visits.map((v) => [v.kind, v.clubId, v.balls, v.testBalls]),
    ).toEqual([
      ['check', 'iron', 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
      ['work', 'iron', 5, [1]],
      ['work', 'iron', 5, [1]],
      ['work', 'iron', 5, [1]],
      ['wedge-game', null, 6, [1, 2]],
      ['wedge-game', null, 6, [1, 2]],
      ['free', null, null, []],
    ]);
  });

  it('on two days a week the last work visit is a 5-ball check with the other main club', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((d) => isOtherClubDay(d))).toEqual([
      false,
      true,
      false,
      true,
      false,
      false,
      true,
    ]);
    const plan = planDay(14, clubs, undefined, {
      clubId: 'iron',
      otherClubId: 'driver',
      day: 2,
    });
    expect(plan.visits[3]).toMatchObject({
      kind: 'check',
      clubId: 'driver',
      balls: 5,
    });
  });

  it('the baseline comes first, focus or not', () => {
    const plan = planDay(3, clubs, undefined, {
      clubId: 'iron',
      otherClubId: 'driver',
      day: 1,
    });
    expect(plan.phase).toBe('baseline');
    expect(plan.visits.some((v) => v.kind === 'work')).toBe(false);
  });
});

describe('the wiring reproduces A.2 step 3 (11 morning balls, wobble 0.6)', () => {
  const RUNS = 800;
  /** Raw ball readings for a morning: path° = 3 − gain, spread 1. */
  const raw = (rng: () => number, gain: number, balls: number): Morning => {
    const w = splitWobble(0.6);
    const d = w.day * normal(rng);
    const v1 = w.visit * normal(rng);
    const v2 = w.visit * normal(rng);
    const values = Array.from(
      { length: balls },
      (_, k) => 3 - gain + d + (k < 10 ? v1 : v2) + normal(rng),
    );
    return {
      values,
      ballsHit: balls,
      complete: balls === 11,
      closed: balls === 11,
    };
  };
  /** % of golfers whose step 3 has passed by focus day 10 / 15 / 20. */
  const passedBy = (total: number, seed: number): number[] => {
    const rng = seededRng(seed);
    const at: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const base = focusBaseline(
        Array.from({ length: 10 }, () => raw(rng, 0, 10)),
      );
      if (!base) throw new Error('no baseline');
      const f: Focus = {
        ...focus,
        baselineMornings: base.mornings,
        baselineBalls: base.balls,
        baselineSpread: base.spread,
        // the agreed change is 2 spreads as the baseline measured them
        target:
          base.mornings.reduce((x, y) => x + y, 0) / base.mornings.length -
          2 * base.spread,
      };
      const days: FocusDay[] = Array.from({ length: 20 }, (_, k) => ({
        day: dayName(k + 1),
        index: k + 1,
        // as the sims count it, morning k follows k days of work (r_steps.py);
        // a real focus's first morning comes before any
        morning: raw(rng, curve(total, k + 1, 3), 11),
        work: [],
      }));
      at.push(
        Number(
          focusProgress(f, PICKS, days).step3.passedOn?.slice(-2) ?? Infinity,
        ),
      );
    }
    return [10, 15, 20].map(
      (d) => (100 * at.filter((x) => x <= d).length) / RUNS,
    );
  };

  it('2 spreads, all kept, halfway in 3 days: 74 / 95 / 99% by day 10 / 15 / 20', () => {
    const got = passedBy(2, 501);
    [74, 95, 99].forEach((expected, i) =>
      expect(withinNoise(got[i], expected, RUNS, 6)).toBe(true),
    );
  });

  it('nothing changed: under 2% by day 20', () => {
    expect(passedBy(0, 502)[2]).toBeLessThan(2);
  });
});
