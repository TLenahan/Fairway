import { decodeShot } from '@golf/monitor';
import { SAMPLE_SHOT } from '@golf/monitor/testing';
import { MeasuredShot } from '@golf/types';

import {
  DEVICE_ID,
  msToMph,
  spinFromComponents,
  toBallData,
  toClubData,
  toHeartbeatMessage,
  toShotMessage,
} from './mapping';
import { OpenConnectMessageSchema } from './message';

const sample = (): MeasuredShot => decodeShot(SAMPLE_SHOT.raw_shotdataEX1);
const ready = { monitorConnected: true, ballDetected: false };

describe('unit conversion', () => {
  it('converts m/s to mph with the exact factor', () => {
    expect(msToMph(1)).toBeCloseTo(2.2369362920544, 12);
    expect(msToMph(26.092)).toBeCloseTo(58.3658, 3); // fixture's 58.37 display mph
    expect(msToMph(0)).toBe(0);
  });
});

describe('spin decomposition', () => {
  it('pure backspin has no axis tilt', () => {
    expect(spinFromComponents(3000, 0)).toEqual({ totalRpm: 3000, axisDeg: 0, topspin: false });
  });

  it('positive sidespin tilts the axis right, negative left', () => {
    expect(spinFromComponents(3000, 3000).axisDeg).toBeCloseTo(45, 10);
    expect(spinFromComponents(3000, -3000).axisDeg).toBeCloseTo(-45, 10);
  });

  it('round-trips back/side through total and axis', () => {
    for (const [back, side] of [
      [6918.153, 1396.358],
      [2500, -800],
      [9500, 120],
    ]) {
      const { totalRpm, axisDeg } = spinFromComponents(back, side);
      const rad = (axisDeg * Math.PI) / 180;
      expect(totalRpm * Math.cos(rad)).toBeCloseTo(back, 6);
      expect(totalRpm * Math.sin(rad)).toBeCloseTo(side, 6);
    }
  });

  it('keeps topspin within GSPro axis range and flags it', () => {
    const spin = spinFromComponents(-400, 100);
    expect(spin.topspin).toBe(true);
    expect(spin.totalRpm).toBeCloseTo(Math.hypot(400, 100), 10);
    expect(spin.axisDeg).toBeGreaterThan(0);
    expect(spin.axisDeg).toBeLessThan(90);
  });

  it('pure sidespin is a 90° axis', () => {
    expect(spinFromComponents(0, 500).axisDeg).toBeCloseTo(90, 10);
  });
});

describe('field mapping — real MINI shot', () => {
  it('maps the captured fixture to the expected ball data', () => {
    expect(toBallData(sample())).toEqual({
      Speed: 58.37,
      VLA: 25.63,
      HLA: -2.01,
      TotalSpin: 7057.7,
      SpinAxis: 11.41,
    });
  });

  it('sends only the club metrics the MINI measured', () => {
    // face, loft and lie have assurance 0 on this shot → absent, never 0
    expect(toClubData(sample())).toEqual({ Speed: 56.72, Path: -1.87, AngleOfAttack: -6.2 });
  });

  it('builds a schema-valid v1 shot message', () => {
    const message = toShotMessage(sample(), 7, ready);
    expect(OpenConnectMessageSchema.safeParse(message).success).toBe(true);
    expect(message).toMatchObject({
      DeviceID: DEVICE_ID,
      Units: 'Yards',
      ShotNumber: 7,
      APIversion: '1',
      ShotDataOptions: {
        ContainsBallData: true,
        ContainsClubData: true,
        LaunchMonitorIsReady: true,
        LaunchMonitorBallDetected: false,
        IsHeartBeat: false,
      },
    });
  });

  it('never sends a carry distance (GSPro flies the ball itself)', () => {
    expect(toShotMessage(sample(), 1, ready).BallData).not.toHaveProperty('CarryDistance');
  });

  it('omits ClubData when club speed was not measured', () => {
    const shot = sample();
    const noClub: MeasuredShot = {
      ...shot,
      club: { ...shot.club, speedMs: null },
    };
    const message = toShotMessage(noClub, 1, ready);
    expect(message.ClubData).toBeUndefined();
    expect(message.ShotDataOptions.ContainsClubData).toBe(false);
    expect(OpenConnectMessageSchema.safeParse(message).success).toBe(true);
  });

  it('includes face, loft and lie when they were measured', () => {
    const shot = sample();
    const full: MeasuredShot = {
      ...shot,
      club: { ...shot.club, faceAngleDeg: 1.234, loftDeg: 31.5, lieDeg: -0.5 },
    };
    expect(toClubData(full)).toMatchObject({ FaceToTarget: 1.23, Loft: 31.5, Lie: -0.5 });
  });
});

describe('heartbeat', () => {
  it('is schema-valid and carries readiness but no data', () => {
    const message = toHeartbeatMessage(3, { monitorConnected: true, ballDetected: true });
    expect(OpenConnectMessageSchema.safeParse(message).success).toBe(true);
    expect(message.BallData).toBeUndefined();
    expect(message.ClubData).toBeUndefined();
    expect(message.ShotNumber).toBe(3);
    expect(message.ShotDataOptions).toEqual({
      ContainsBallData: false,
      ContainsClubData: false,
      LaunchMonitorIsReady: true,
      LaunchMonitorBallDetected: true,
      IsHeartBeat: true,
    });
  });
});

describe('schema guards (what the mock rejects)', () => {
  it('rejects ContainsBallData without BallData', () => {
    const message = { ...toShotMessage(sample(), 1, ready), BallData: undefined };
    expect(OpenConnectMessageSchema.safeParse(message).success).toBe(false);
  });

  it('rejects a heartbeat that carries ball data', () => {
    const shot = toShotMessage(sample(), 1, ready);
    const message = {
      ...shot,
      ShotDataOptions: { ...shot.ShotDataOptions, IsHeartBeat: true },
    };
    expect(OpenConnectMessageSchema.safeParse(message).success).toBe(false);
  });

  it('rejects unknown fields and wrong API versions', () => {
    const shot = toShotMessage(sample(), 1, ready);
    expect(OpenConnectMessageSchema.safeParse({ ...shot, Extra: 1 }).success).toBe(false);
    expect(OpenConnectMessageSchema.safeParse({ ...shot, APIversion: '2' }).success).toBe(false);
  });
});
