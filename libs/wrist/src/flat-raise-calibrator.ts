import { WristCalibration } from '@golf/types';

import {
  anatomicalAnglesDeg,
  calibrateFlatRaise,
  CalibrationPose,
  flatRaiseIssues,
} from './calibration';
import {
  markleyAverage,
  qCanonical,
  qConj,
  qMul,
  Quat,
  RAD_TO_DEG,
  relativeQuat,
  rotationAngle,
} from './quaternion';

/** ~1 s of stillness for the zero reference at ~100 Hz. */
export const FLAT_SAMPLES = 100;
/** The raise auto-completes once the forearm has lifted this far. */
export const RAISE_TARGET_DEG = 34;

export type CalibrationStage =
  'position' | 'flat' | 'raise' | 'done' | 'failed';

/** What a calibration screen shows. */
export interface CalibrationProgress {
  stage: CalibrationStage;
  /** 0..1 through the flat hold */
  flatProgress: number;
  /** forearm lift so far in the raise (degrees) */
  liftDeg: number;
  /** 0..1 of the lift that completes the raise */
  raiseProgress: number;
  /** why a capture failed; empty otherwise */
  issues: string[];
  /** once done: live extension, deviation, rotation, to check by cupping
      then bowing the wrist */
  liveAngles: [number, number, number] | null;
}

/**
 * The vendor's two-step calibration as a state machine fed one sample at a
 * time, so the phone and the hub run the same flow: (1) lead arm out in
 * front, forearm level, wrist flat — the golfer confirms and the hold is
 * captured; (2) the forearm is slowly raised 30–45° with the elbow still,
 * and the raise completes itself. The maths is `calibrateFlatRaise`.
 */
export class FlatRaiseCalibrator {
  private stage: CalibrationStage = 'position';
  private neutral: CalibrationPose[] = [];
  private raise: CalibrationPose[] = [];
  private qBFlat: Quat | null = null;
  private liftDeg = 0;
  private issues: string[] = [];
  private result: WristCalibration | null = null;
  private liveAngles: [number, number, number] | null = null;

  /** The golfer says the arm is in position: start the flat hold. */
  beginFlat(): void {
    this.reset();
    this.stage = 'flat';
  }

  /** Back to the start, nothing kept. */
  reset(): void {
    this.stage = 'position';
    this.neutral = [];
    this.raise = [];
    this.qBFlat = null;
    this.liftDeg = 0;
    this.issues = [];
    this.result = null;
    this.liveAngles = null;
  }

  /**
   * Feed one sample. Returns the calibration on the sample that completes
   * it, otherwise null.
   */
  push(sample: CalibrationPose): WristCalibration | null {
    if (this.stage === 'flat') {
      this.neutral.push(sample);
      if (this.neutral.length >= FLAT_SAMPLES) {
        this.qBFlat = markleyAverage(this.neutral.map((p) => p.qB));
        this.stage = 'raise';
      }
      return null;
    }
    if (this.stage === 'raise' && this.qBFlat !== null) {
      this.raise.push(sample);
      this.liftDeg =
        rotationAngle(qMul(qConj(this.qBFlat), sample.qB)) * RAD_TO_DEG;
      if (this.liftDeg < RAISE_TARGET_DEG) return null;
      const { calibration, quality } = calibrateFlatRaise(
        this.neutral,
        this.raise,
      );
      this.issues = flatRaiseIssues(quality);
      if (this.issues.length > 0) {
        this.stage = 'failed';
        return null;
      }
      this.result = calibration;
      this.stage = 'done';
      return calibration;
    }
    if (this.stage === 'done' && this.result !== null) {
      const qAnat = qCanonical(
        qMul(qConj(this.result.qRef), relativeQuat(sample.qA, sample.qB)),
      );
      this.liveAngles = anatomicalAnglesDeg(this.result.frame, qAnat);
    }
    return null;
  }

  progress(): CalibrationProgress {
    return {
      stage: this.stage,
      flatProgress: Math.min(1, this.neutral.length / FLAT_SAMPLES),
      liftDeg: this.liftDeg,
      raiseProgress: Math.min(1, this.liftDeg / RAISE_TARGET_DEG),
      issues: [...this.issues],
      liveAngles: this.liveAngles,
    };
  }
}
