import {
  DEFAULT_SHOT_TAGS,
  Session,
  ShotRecord,
  WristCalibration,
  WristConnectionState,
  WristSample,
  WristService,
  WristServiceEvents,
} from '@golf/types';
import {
  axisAngleToQuat,
  DEG_TO_RAD,
  FLAT_SAMPLES,
  qMul,
  Quat,
  Vec3,
} from '@golf/wrist';
import { z } from 'zod';

import {
  clearCalibrationAfterEachVisit,
  SWING_SETTLE_MS,
  HubWristCalibration,
  SessionSource,
  VisitState,
} from './wrist-calibration';
import { measuredShot } from './testing/measured';

type Handlers = { [K in keyof WristServiceEvents]: WristServiceEvents[K][] };

/** Just enough of a wrist service to drive a calibration. */
class FakeWrist implements WristService {
  calibration: WristCalibration | null = null;
  emitting = false;
  private handlers: Handlers = {
    device: [],
    connection: [],
    battery: [],
    swing: [],
    hold: [],
    phase: [],
    sample: [],
    error: [],
  };
  startScan(): void {}
  stopScan(): void {}
  async connect(): Promise<void> {}
  disconnect(): void {}
  vibrate(): void {}
  getState(): z.infer<typeof WristConnectionState> {
    return 'connected';
  }
  setCalibration(calibration: WristCalibration | null): void {
    this.calibration = calibration;
  }
  setEmitSamples(enabled: boolean): void {
    this.emitting = enabled;
  }
  on<K extends keyof WristServiceEvents>(e: K, h: WristServiceEvents[K]): void {
    this.handlers[e].push(h);
  }
  off<K extends keyof WristServiceEvents>(
    e: K,
    h: WristServiceEvents[K],
  ): void {
    const list: WristServiceEvents[K][] = this.handlers[e];
    list.splice(list.indexOf(h), 1);
  }
  connected(): void {
    for (const h of this.handlers.connection) h('connected');
  }
  sample(qA: Quat, qB: Quat): void {
    const still: WristSample['imuA'] = [0, 0, 0, 0, 0, 0];
    for (const h of [...this.handlers.sample])
      h({
        tMs: 0,
        qA: [qA[0], qA[1], qA[2], qA[3]],
        qB: [qB[0], qB[1], qB[2], qB[3]],
        imuA: still,
        imuB: still,
      });
  }
  listening(): number {
    return this.handlers.sample.length;
  }
}

const uWorld: Vec3 = [0, -1, 0];
const qA0 = axisAngleToQuat([0.3, 1, 0.2], 40 * DEG_TO_RAD);
const qB0 = axisAngleToQuat([1, -0.5, 0.1], -35 * DEG_TO_RAD);

function calibrate(wrist: FakeWrist, cal: HubWristCalibration): void {
  cal.openCapture();
  cal.inPosition();
  for (let i = 0; i < FLAT_SAMPLES; i += 1) wrist.sample(qA0, qB0);
  for (let deg = 0.5; deg <= 40; deg += 0.5) {
    const w = axisAngleToQuat(uWorld, deg * DEG_TO_RAD);
    wrist.sample(qMul(w, qA0), qMul(w, qB0));
  }
}

describe('HubWristCalibration (training design §10 row 13)', () => {
  it('runs the flat-then-raise capture and applies the result to the sensor', () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(
      wrist,
      () => undefined,
      () => 1234,
    );
    expect(cal.state()).toEqual({ calibratedAt: null, capture: null });

    cal.openCapture();
    expect(wrist.emitting).toBe(true);
    expect(cal.state().capture?.stage).toBe('position');

    calibrate(wrist, cal);
    expect(cal.state().capture?.stage).toBe('done');
    expect(cal.state().calibratedAt).toBe(1234);
    expect(wrist.calibration).not.toBeNull();

    cal.closeCapture();
    expect(wrist.emitting).toBe(false);
    expect(wrist.listening()).toBe(0);
    expect(cal.state()).toEqual({ calibratedAt: 1234, capture: null });
  });

  it('clears the calibration at the start of every visit', () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(
      wrist,
      () => undefined,
      () => 1,
    );
    calibrate(wrist, cal);
    cal.closeCapture();
    cal.newVisit();
    expect(wrist.calibration).toBeNull();
    expect(cal.state().calibratedAt).toBeNull();
  });

  it('a reconnect during a capture starts the capture over', () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(
      wrist,
      () => undefined,
      () => 1,
    );
    cal.openCapture();
    cal.inPosition();
    for (let i = 0; i < FLAT_SAMPLES; i += 1) wrist.sample(qA0, qB0);
    expect(cal.state().capture?.stage).toBe('raise');
    wrist.connected();
    expect(cal.state().capture?.stage).toBe('position');
  });

  it('clears the calibration at every strap-on (a new connection)', () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(
      wrist,
      () => undefined,
      () => 1,
    );
    calibrate(wrist, cal);
    cal.closeCapture();
    expect(wrist.calibration).not.toBeNull();

    wrist.connected();
    expect(wrist.calibration).toBeNull();
    expect(cal.state().calibratedAt).toBeNull();
  });
});

describe('clearCalibrationAfterEachVisit', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const session: Session = {
    id: 's-1',
    name: null,
    notes: null,
    startedAt: 1,
    endedAt: null,
    environment: { altitudeM: 1981, temperatureC: null, presetName: null },
    defaultIntent: 'stock',
    focusClubId: null,
    visitKind: null,
    visitIndex: null,
    cueId: null,
    cueInHead: null,
    firstSeenAt: null,
    createdAt: 1,
  };
  function fakeStore(): SessionSource & {
    set(next: Session | null, patch?: Partial<VisitState>): void;
  } {
    let state: VisitState = {
      session: null,
      activeVisit: null,
      sessionShots: [],
    };
    const listeners: ((s: VisitState) => void)[] = [];
    return {
      getState: () => state,
      subscribe(listener) {
        listeners.push(listener);
        return () => listeners.splice(listeners.indexOf(listener), 1);
      },
      set(next, patch = {}) {
        state = { ...state, session: next, ...patch };
        for (const l of [...listeners]) l(state);
      },
    };
  }

  it('keeps a calibration made before the first ball opens the visit, and clears it when the visit ends', () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(
      wrist,
      () => undefined,
      () => 1,
    );
    const store = fakeStore();
    const stop = clearCalibrationAfterEachVisit(store, cal);
    calibrate(wrist, cal);
    cal.closeCapture();
    store.set(session); // the first ball opens a quick session
    expect(wrist.calibration).not.toBeNull();
    store.set({ ...session }); // later shots, same visit
    expect(wrist.calibration).not.toBeNull();
    store.set(null); // visit ends
    // the last ball's swing finishes after its shot: still calibrated
    expect(wrist.calibration).not.toBeNull();
    jest.advanceTimersByTime(SWING_SETTLE_MS);
    expect(wrist.calibration).toBeNull();
    expect(cal.state().calibratedAt).toBeNull();
    stop();
  });

  it("clears it at the baseline 7-iron check's re-strap point, between its halves", () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(
      wrist,
      () => undefined,
      () => 1,
    );
    const store = fakeStore();
    const stop = clearCalibrationAfterEachVisit(store, cal);
    const activeVisit = {
      kind: 'check' as const,
      index: 1,
      balls: 10,
      testBalls: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      showAfter: 'visit' as const,
      restrapAfterBall: 5,
    };
    calibrate(wrist, cal);
    cal.closeCapture();
    const ball = shotOf;
    store.set(session, { activeVisit, sessionShots: [ball(1), ball(2)] });
    expect(wrist.calibration).not.toBeNull();
    store.set(session, {
      sessionShots: [1, 2, 3, 4, 5].map(ball),
    });
    expect(wrist.calibration).not.toBeNull(); // ball 5's swing still to come
    jest.advanceTimersByTime(SWING_SETTLE_MS);
    expect(wrist.calibration).toBeNull();
    // recalibrated for the second half: ball 6 keeps it
    calibrate(wrist, cal);
    cal.closeCapture();
    store.set(session, { sessionShots: [1, 2, 3, 4, 5, 6].map(ball) });
    expect(wrist.calibration).not.toBeNull();
    stop();
  });

  function shotOf(i: number): ShotRecord {
    return {
      id: `s-${i}`,
      sessionId: 's-1',
      clubId: '7i',
      shotGuid: `g-${i}`,
      capturedAt: i,
      discarded: false,
      intent: 'stock',
      warmup: false,
      ...DEFAULT_SHOT_TAGS,
      measured: measuredShot(`g-${i}`),
      flight: null,
    };
  }

  it('keeps a calibration made in the seconds after the visit ends', () => {
    const wrist = new FakeWrist();
    const cal = new HubWristCalibration(wrist, () => undefined, Date.now);
    const store = fakeStore();
    const stop = clearCalibrationAfterEachVisit(store, cal);
    store.set(session);
    store.set(null); // visit ends
    jest.advanceTimersByTime(1000);
    calibrate(wrist, cal); // strapped on again for the next visit
    cal.closeCapture();
    jest.advanceTimersByTime(SWING_SETTLE_MS);
    expect(wrist.calibration).not.toBeNull();
    stop();
  });
});
