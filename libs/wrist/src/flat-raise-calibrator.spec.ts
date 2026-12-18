import { CalibrationPose } from './calibration';
import { FLAT_SAMPLES, FlatRaiseCalibrator } from './flat-raise-calibrator';
import { axisAngleToQuat, DEG_TO_RAD, qMul, Vec3 } from './quaternion';

/** Same synthetic wrist as calibration.spec.ts: rigid through the raise. */
const uWorld: Vec3 = [0, -1, 0];
const qA0 = axisAngleToQuat([0.3, 1, 0.2], 40 * DEG_TO_RAD);
const qB0 = axisAngleToQuat([1, -0.5, 0.1], -35 * DEG_TO_RAD);
const flat: CalibrationPose = { qA: qA0, qB: qB0 };
const raised = (deg: number, axis: Vec3 = uWorld): CalibrationPose => {
  const w = axisAngleToQuat(axis, deg * DEG_TO_RAD);
  return { qA: qMul(w, qA0), qB: qMul(w, qB0) };
};

describe('FlatRaiseCalibrator', () => {
  it('ignores samples until the golfer says the arm is in position', () => {
    const c = new FlatRaiseCalibrator();
    expect(c.push(flat)).toBeNull();
    expect(c.progress()).toMatchObject({ stage: 'position', flatProgress: 0 });
  });

  it('holds flat, then completes itself on the raise, then reads live angles', () => {
    const c = new FlatRaiseCalibrator();
    c.beginFlat();
    for (let i = 0; i < FLAT_SAMPLES / 2; i += 1) c.push(flat);
    expect(c.progress()).toMatchObject({ stage: 'flat', flatProgress: 0.5 });
    for (let i = 0; i < FLAT_SAMPLES / 2; i += 1) c.push(flat);
    expect(c.progress().stage).toBe('raise');

    let result = null;
    for (let deg = 0.5; deg <= 40 && result === null; deg += 0.5) {
      result = c.push(raised(deg));
    }
    expect(result).not.toBeNull();
    expect(c.progress().stage).toBe('done');
    expect(c.progress().liftDeg).toBeGreaterThanOrEqual(34);

    c.push(flat);
    const angles = c.progress().liveAngles;
    expect(angles).not.toBeNull();
    angles?.forEach((a) => expect(Math.abs(a)).toBeLessThan(0.5));
  });

  it('fails a raise that twists, with the reason, and starts over on reset', () => {
    const c = new FlatRaiseCalibrator();
    c.beginFlat();
    for (let i = 0; i < FLAT_SAMPLES; i += 1) c.push(flat);
    // a "raise" about the vertical: a sideways swing, not a lift
    for (let deg = 0.5; deg <= 40; deg += 0.5) c.push(raised(deg, [0, 0, 1]));
    expect(c.progress().stage).toBe('failed');
    expect(c.progress().issues.length).toBeGreaterThan(0);
    c.reset();
    expect(c.progress()).toMatchObject({ stage: 'position', issues: [] });
  });
});
