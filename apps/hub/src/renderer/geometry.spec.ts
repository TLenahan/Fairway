import {
  gridStep,
  lateralAt,
  meanSd,
  patternEllipse,
  planPath,
  sideProfile,
} from './geometry';

describe('sideProfile', () => {
  const input = {
    carryM: 150,
    apexM: 28,
    launchAngleDeg: 16,
    descentDeg: 45,
  };

  it('launches from the ball and lands at carry', () => {
    const points = sideProfile(input);
    expect(points[0]).toEqual({ x: 0, y: 0 });
    const last = points[points.length - 1];
    expect(last.x).toBeCloseTo(150, 6);
    expect(last.y).toBeCloseTo(0, 6);
  });

  it('peaks at the computed apex, past halfway downrange', () => {
    const points = sideProfile(input);
    const top = points.reduce((best, p) => (p.y > best.y ? p : best));
    expect(top.y).toBeCloseTo(28, 0);
    expect(top.x).toBeGreaterThan(75);
  });

  it('draws nothing for a shot with no carry', () => {
    expect(sideProfile({ ...input, carryM: 0 })).toEqual([{ x: 0, y: 0 }]);
  });
});

describe('planPath', () => {
  it('starts on the start line and lands on the computed spot', () => {
    const { flight, roll } = planPath({
      carryM: 140,
      totalM: 150,
      offlineM: -6,
      launchDirectionDeg: 2,
    });
    expect(flight[0]).toEqual({ x: 0, z: 0 });
    const land = flight[flight.length - 1];
    expect(land.x).toBeCloseTo(140, 6);
    expect(land.z).toBeCloseTo(-6, 6);
    // early in flight the ball is still right of the line, on its start line
    expect(flight[4].z).toBeGreaterThan(0);
    // the rollout runs the remaining distance from the landing spot
    expect(roll).toHaveLength(2);
    const [from, to] = roll;
    expect(Math.hypot(to.x - from.x, to.z - from.z)).toBeCloseTo(10, 6);
  });

  it('has no rollout when total is unknown', () => {
    const { roll } = planPath({
      carryM: 100,
      totalM: null,
      offlineM: 0,
      launchDirectionDeg: 0,
    });
    expect(roll).toEqual([]);
  });
});

describe('patternEllipse', () => {
  it('needs three landings', () => {
    expect(
      patternEllipse(
        [
          { x: 1, z: 1 },
          { x: 2, z: 2 },
        ],
        2,
      ),
    ).toBeNull();
  });

  it('finds the centre and axis-aligned spreads', () => {
    const points = [
      { x: 100, z: -10 },
      { x: 100, z: 10 },
      { x: 96, z: 0 },
      { x: 104, z: 0 },
    ];
    const ellipse = patternEllipse(points, 1);
    expect(ellipse).not.toBeNull();
    expect(ellipse?.centerX).toBeCloseTo(100, 6);
    expect(ellipse?.centerZ).toBeCloseTo(0, 6);
    // the lateral spread dominates: the major axis lies across the line
    expect(Math.abs(ellipse?.angleDeg ?? 0)).toBeCloseTo(90, 6);
    expect(ellipse?.semiMajor).toBeCloseTo(Math.sqrt(200 / 3), 6);
    expect(ellipse?.semiMinor).toBeCloseTo(Math.sqrt(32 / 3), 6);
    expect(ellipse?.lateralSpread).toBeCloseTo(Math.sqrt(200 / 3), 6);
    expect(ellipse?.depthSpread).toBeCloseTo(Math.sqrt(32 / 3), 6);
  });

  it('scales with sigma', () => {
    const points = [
      { x: 0, z: 0 },
      { x: 10, z: 2 },
      { x: 20, z: 5 },
    ];
    const one = patternEllipse(points, 1);
    const two = patternEllipse(points, 2);
    expect(two?.semiMajor).toBeCloseTo((one?.semiMajor ?? 0) * 2, 6);
  });
});

describe('gridStep', () => {
  it('picks round steps', () => {
    expect(gridStep(200, 4)).toBe(50);
    expect(gridStep(30, 6)).toBe(5);
    expect(gridStep(7, 5)).toBe(1);
    expect(gridStep(0, 5)).toBe(1);
  });
});

describe('meanSd', () => {
  it('skips nulls', () => {
    const stats = meanSd([2, null, 4, 6]);
    expect(stats?.n).toBe(3);
    expect(stats?.mean).toBe(4);
    expect(stats?.sd).toBe(2);
  });

  it('is null with nothing measured', () => {
    expect(meanSd([null, null])).toBeNull();
  });
});

describe('lateralAt', () => {
  it('follows the start line early and lands on the offline spot', () => {
    const z = lateralAt({
      carryM: 100,
      totalM: 110,
      offlineM: 5,
      launchDirectionDeg: -3,
    });
    expect(z(0)).toBeCloseTo(0, 9);
    expect(z(5)).toBeLessThan(0);
    expect(z(100)).toBeCloseTo(5, 6);
  });
});
