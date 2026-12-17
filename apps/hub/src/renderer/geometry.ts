/**
 * Pure geometry for the tracer and dispersion views, in world metres:
 * x = downrange, y = height, z = lateral (+ = right of the target line).
 *
 * The wire carries the flight model's summary numbers, not its path samples
 * (protocol.ts keeps trajectories off the snapshot push), so the tracer is
 * rebuilt from them: a curve that leaves at the measured launch angle, lands
 * at the computed carry and descent angle, and peaks at the computed apex.
 * It is a drawing of the model's numbers, never a second flight model — every
 * point it is pinned to comes from the one in @golf/flight-model.
 */

export interface Point2 {
  x: number;
  y: number;
}

export interface PlanPoint {
  x: number;
  z: number;
}

export interface ProfileInput {
  carryM: number;
  apexM: number;
  launchAngleDeg: number;
  descentDeg: number;
}

const RAD = Math.PI / 180;
const PROFILE_SAMPLES = 48;

function bezier(p: Point2[], t: number): Point2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x,
    y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y,
  };
}

function profileControls(input: ProfileInput, scale: number): Point2[] {
  const { carryM, launchAngleDeg, descentDeg } = input;
  // A ball climbs out longer than it falls: the rising handle is the longer
  // one, which puts the apex past halfway like a real flight.
  const rise = scale * carryM * 0.55;
  const fall = scale * carryM * 0.35;
  return [
    { x: 0, y: 0 },
    {
      x: rise * Math.cos(launchAngleDeg * RAD),
      y: rise * Math.sin(launchAngleDeg * RAD),
    },
    {
      x: carryM - fall * Math.cos(descentDeg * RAD),
      y: fall * Math.sin(descentDeg * RAD),
    },
    { x: carryM, y: 0 },
  ];
}

function sample(controls: Point2[]): Point2[] {
  const points: Point2[] = [];
  for (let i = 0; i <= PROFILE_SAMPLES; i += 1) {
    points.push(bezier(controls, i / PROFILE_SAMPLES));
  }
  return points;
}

const peak = (points: Point2[]): number =>
  points.reduce((max, p) => Math.max(max, p.y), 0);

/**
 * Side-profile tracer: launch at (0, 0), land at (carry, 0), peak at apex.
 * The handle length is found by bisection — peak height grows monotonically
 * with it — so the drawn apex matches the computed one.
 */
export function sideProfile(input: ProfileInput): Point2[] {
  if (input.carryM <= 0) return [{ x: 0, y: 0 }];
  let low = 0.01;
  let high = 3;
  for (let i = 0; i < 32; i += 1) {
    const mid = (low + high) / 2;
    if (peak(sample(profileControls(input, mid))) < input.apexM) low = mid;
    else high = mid;
  }
  return sample(profileControls(input, (low + high) / 2));
}

export interface PlanInput {
  carryM: number;
  totalM: number | null;
  offlineM: number;
  launchDirectionDeg: number;
}

export interface PlanPath {
  flight: PlanPoint[];
  roll: PlanPoint[];
}

/**
 * Top-down tracer: leaves along the measured start line and bends onto the
 * computed landing spot (carry, offline). The bend is a parabola in x, which
 * is what a constant-curvature flight looks like from above; the rollout
 * continues along the landing heading out to the computed total.
 */
/**
 * Lateral position along the flight as a function of distance downrange:
 * the start line plus a parabolic bend that lands on (carry, offline).
 */
export function lateralAt(input: PlanInput): (x: number) => number {
  const { carryM, offlineM } = input;
  if (carryM <= 0) return () => 0;
  const slope = Math.tan(input.launchDirectionDeg * RAD);
  const bend = offlineM - slope * carryM;
  return (x) => slope * x + bend * (x / carryM) * (x / carryM);
}

export function planPath(input: PlanInput): PlanPath {
  const { carryM, offlineM } = input;
  if (carryM <= 0) return { flight: [{ x: 0, z: 0 }], roll: [] };
  const slope = Math.tan(input.launchDirectionDeg * RAD);
  const bend = offlineM - slope * carryM;
  const zAt = lateralAt(input);
  const flight: PlanPoint[] = [];
  for (let i = 0; i <= PROFILE_SAMPLES; i += 1) {
    const x = (carryM * i) / PROFILE_SAMPLES;
    flight.push({ x, z: zAt(x) });
  }
  const total = input.totalM ?? carryM;
  if (total <= carryM) return { flight, roll: [] };
  const heading = slope + (2 * bend) / carryM;
  const length = total - carryM;
  const norm = Math.hypot(1, heading);
  return {
    flight,
    roll: [
      { x: carryM, z: offlineM },
      { x: carryM + length / norm, z: offlineM + (length * heading) / norm },
    ],
  };
}

export interface PatternEllipse {
  centerX: number;
  centerZ: number;
  /** semi-axes in metres at the requested σ */
  semiMajor: number;
  semiMinor: number;
  /** angle of the major axis from downrange toward the right, degrees */
  angleDeg: number;
  /** ± spread along each world axis at the requested σ */
  depthSpread: number;
  lateralSpread: number;
}

/**
 * The shot pattern as a covariance ellipse of the landing points, scaled to
 * `sigmas` standard deviations. Needs three landings — two points have a
 * spread but no shape.
 */
export function patternEllipse(
  points: PlanPoint[],
  sigmas: number,
): PatternEllipse | null {
  if (points.length < 3) return null;
  const n = points.length;
  const centerX = points.reduce((sum, p) => sum + p.x, 0) / n;
  const centerZ = points.reduce((sum, p) => sum + p.z, 0) / n;
  let xx = 0;
  let zz = 0;
  let xz = 0;
  for (const p of points) {
    const dx = p.x - centerX;
    const dz = p.z - centerZ;
    xx += dx * dx;
    zz += dz * dz;
    xz += dx * dz;
  }
  xx /= n - 1;
  zz /= n - 1;
  xz /= n - 1;
  const mean = (xx + zz) / 2;
  const root = Math.sqrt(((xx - zz) / 2) ** 2 + xz * xz);
  const major = Math.max(0, mean + root);
  const minor = Math.max(0, mean - root);
  return {
    centerX,
    centerZ,
    semiMajor: sigmas * Math.sqrt(major),
    semiMinor: sigmas * Math.sqrt(minor),
    angleDeg: (0.5 * Math.atan2(2 * xz, xx - zz)) / RAD,
    depthSpread: sigmas * Math.sqrt(xx),
    lateralSpread: sigmas * Math.sqrt(zz),
  };
}

/** A round grid step (1, 2, 5 × 10ⁿ) giving roughly `count` lines over `span`. */
export function gridStep(span: number, count: number): number {
  if (span <= 0 || count <= 0) return 1;
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const residual = raw / magnitude;
  const nice =
    residual < 1.5 ? 1 : residual < 3.5 ? 2 : residual < 7.5 ? 5 : 10;
  return nice * magnitude;
}

/** Mean and sample standard deviation of the non-null values. */
export function meanSd(
  values: (number | null)[],
): { mean: number; sd: number; n: number } | null {
  const present = values.filter((v): v is number => v !== null);
  const n = present.length;
  if (n === 0) return null;
  const mean = present.reduce((sum, v) => sum + v, 0) / n;
  const sd =
    n < 2
      ? 0
      : Math.sqrt(
          present.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1),
        );
  return { mean, sd, n };
}
