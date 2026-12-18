import {
  ActiveSessionSlice,
  LiveSlice,
  visitBallsHit,
  WristSample,
  WristService,
} from '@golf/types';
import { FlatRaiseCalibrator } from '@golf/wrist';

import { WristCalibrationWire } from './shared/protocol';

const UI_THROTTLE_MS = 100; // samples arrive ~100 Hz; the UI needs ~10 Hz

/**
 * The phone app's flat-then-raise calibration, run by the hub (training
 * design §10 row 13). Section 12: calibrate at the start of every visit that
 * uses the sensor. So the calibration is cleared at every new connection of
 * the sensor and when every visit ends (`newVisit`, called when a session
 * closes): a swing is never filed with an earlier strap's axes — its angles
 * are stored empty instead. Clearing at the end, not the start, keeps a
 * calibration made before a visit's first ball for that visit. The calibration lives in memory only, for
 * the same reason.
 */
export class HubWristCalibration {
  private readonly calibrator = new FlatRaiseCalibrator();
  private calibratedAt: number | null = null;
  private open = false;
  private lastNotify = 0;

  constructor(
    private readonly wrist: WristService,
    private readonly onChange: () => void,
    private readonly now: () => number = Date.now,
  ) {
    wrist.on('connection', (state) => {
      if (state === 'connected') this.newVisit();
    });
  }

  /**
   * A new strap-on: clear the calibration, and start an open capture over,
   * so poses from before and after never mix.
   */
  newVisit(): void {
    this.wrist.setCalibration(null);
    this.calibratedAt = null;
    if (this.open) this.calibrator.reset();
    this.onChange();
  }

  state(): WristCalibrationWire {
    return {
      calibratedAt: this.calibratedAt,
      capture: this.open ? this.calibrator.progress() : null,
    };
  }

  /** Show the capture at its first step and start listening to samples. */
  openCapture(): void {
    if (this.open) return;
    this.open = true;
    this.calibrator.reset();
    this.wrist.setEmitSamples(true);
    this.wrist.on('sample', this.onSample);
    this.onChange();
  }

  /** The golfer says the arm is in position. */
  inPosition(): void {
    if (!this.open) return;
    this.calibrator.beginFlat();
    this.onChange();
  }

  restart(): void {
    if (!this.open) return;
    this.calibrator.reset();
    this.onChange();
  }

  closeCapture(): void {
    if (!this.open) return;
    this.open = false;
    this.wrist.off('sample', this.onSample);
    this.wrist.setEmitSamples(false);
    this.onChange();
  }

  private readonly onSample = (sample: WristSample): void => {
    const before = this.calibrator.progress().stage;
    const calibration = this.calibrator.push({ qA: sample.qA, qB: sample.qB });
    if (calibration !== null) {
      this.wrist.setCalibration(calibration);
      this.calibratedAt = this.now();
    }
    const t = this.now();
    if (
      this.calibrator.progress().stage !== before ||
      t - this.lastNotify >= UI_THROTTLE_MS
    ) {
      this.lastNotify = t;
      this.onChange();
    }
  };
}

/** The part of the store the visit watch needs. */
export type VisitState = Pick<ActiveSessionSlice, 'session' | 'activeVisit'> &
  Pick<LiveSlice, 'sessionShots'>;

export interface SessionSource {
  getState(): VisitState;
  subscribe(listener: (state: VisitState) => void): () => void;
}

/** A planned visit's balls hit so far reached its re-strap point. */
const atRestrap = (state: VisitState): boolean => {
  const visit = state.activeVisit;
  const after = visit?.restrapAfterBall ?? null;
  return (
    visit !== null &&
    after !== null &&
    visitBallsHit(visit, state.sessionShots) === after
  );
};

/** How long after a visit's last ball the calibration is kept: that ball's
    swing is worked out at its finish, after the monitor's shot arrives, and
    joins the shot within the store's 1.5 s window. */
export const SWING_SETTLE_MS = 3000;

/**
 * Clear the calibration whenever a visit (a session) ends, so the next
 * visit starts uncalibrated (section 12: calibrate at every visit), and at a
 * planned visit's re-strap point (the baseline's 7-iron check, between its
 * two halves). Both happen on a ball, so the clear waits SWING_SETTLE_MS
 * for that ball's swing. Returns the unsubscribe.
 */
export function clearCalibrationAfterEachVisit(
  store: SessionSource,
  calibration: Pick<HubWristCalibration, 'newVisit' | 'state'>,
  settleMs = SWING_SETTLE_MS,
): () => void {
  let open = store.getState().session !== null;
  let restrap = atRestrap(store.getState());
  let pending: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = store.subscribe((state) => {
    const now = state.session !== null;
    const restrapNow = atRestrap(state);
    if ((open && !now) || (restrapNow && !restrap)) {
      if (pending) clearTimeout(pending);
      const before = calibration.state();
      pending = setTimeout(() => {
        pending = null;
        // a calibration made, or begun, in the meantime is for what comes next
        const after = calibration.state();
        const fresh =
          after.calibratedAt !== before.calibratedAt ||
          (after.capture !== null && before.capture === null);
        if (!fresh) calibration.newVisit();
      }, settleMs);
    }
    open = now;
    restrap = restrapNow;
  });
  return () => {
    if (pending) clearTimeout(pending);
    unsubscribe();
  };
}
