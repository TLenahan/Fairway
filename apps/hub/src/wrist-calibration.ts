import { WristSample, WristService } from '@golf/types';
import { FlatRaiseCalibrator } from '@golf/wrist';

import { WristCalibrationWire } from './shared/protocol';

const UI_THROTTLE_MS = 100; // samples arrive ~100 Hz; the UI needs ~10 Hz

/**
 * The phone app's flat-then-raise calibration, run by the hub (training
 * design §10 row 13). Every new connection of the sensor is a strap-on, so
 * it clears the calibration: the golfer calibrates at every strap-on, and a
 * swing is never filed with the last strap's axes. The calibration lives in
 * memory only, for the same reason.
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
      if (state !== 'connected') return;
      wrist.setCalibration(null);
      this.calibratedAt = null;
      onChange();
    });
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
