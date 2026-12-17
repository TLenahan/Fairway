import { M_TO_YD } from './format';
import { gridStep } from './geometry';
import { flight3dYd, landed, PlotShot, Point3 } from './plot-shots';
import { fitCamera, project, RangeCamera, WorldPoint } from './range-camera';
import { easeFlight, FLIGHT_MS, ROLL_MS, useProgress } from './use-motion';
import { useSize } from './use-size';

/** Half-width of the mown strip, yards. */
const FAIRWAY_HALF = 18;
const STRIPE_YD = 12;

const path = (camera: RangeCamera, points: WorldPoint[]): string =>
  points
    .map((p, i) => {
      const s = project(camera, p);
      return `${i === 0 ? 'M' : 'L'}${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
    })
    .join('');

const quad = (
  camera: RangeCamera,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
): string =>
  `${path(camera, [
    { x: x0, y: 0, z: z0 },
    { x: x1, y: 0, z: z0 },
    { x: x1, y: 0, z: z1 },
    { x: x0, y: 0, z: z1 },
  ])}Z`;

/** A low, irregular tree line so the horizon reads as distance, not an edge. */
function treeLine(width: number, horizonY: number): string {
  const points: string[] = [`M0,${horizonY}`];
  for (let x = 0; x <= width; x += 8) {
    const h =
      10 +
      5 * Math.sin(x * 0.021) +
      3 * Math.sin(x * 0.067 + 1.3) +
      2 * Math.sin(x * 0.18 + 0.4);
    points.push(`L${x},${(horizonY - h).toFixed(1)}`);
  }
  points.push(`L${width},${horizonY}Z`);
  return points.join('');
}

/** The part of a polyline covered after fraction `t` of its length in x. */
function upTo(points: Point3[], t: number): Point3[] {
  if (points.length < 2 || t >= 1) return points;
  const last = points[points.length - 1].x;
  const target = last * t;
  const out: Point3[] = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (b.x <= target) {
      out.push(b);
      continue;
    }
    const f = (target - a.x) / Math.max(1e-6, b.x - a.x);
    out.push({
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      z: a.z + (b.z - a.z) * f,
    });
    break;
  }
  return out;
}

/**
 * The shot as seen from behind the ball: the range laid out in perspective,
 * the ball flown out over it on its tracer, earlier balls of the same club
 * as faint arcs, and a pin at the club's average carry. Drawn from the same
 * flight-model numbers as every other view.
 */
export function RangeView({
  focus,
  ghosts,
  averageCarryYd,
}: {
  focus: PlotShot | null;
  ghosts: PlotShot[];
  averageCarryYd: number | null;
}): React.JSX.Element {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  // One clock for the whole shot: the flight, then the rollout.
  const elapsed =
    useProgress(focus?.shot.id ?? 'none', FLIGHT_MS + ROLL_MS) *
    (FLIGHT_MS + ROLL_MS);
  const flightT = Math.min(1, elapsed / FLIGHT_MS);
  const rollShare = (elapsed - FLIGHT_MS) / ROLL_MS;

  const focusPath = focus ? flight3dYd(focus.shot) : null;
  const ghostPaths = ghosts
    .map((g) => ({ ghost: g, path: flight3dYd(g.shot) }))
    .filter((g) => g.path !== null);

  const longest = Math.max(
    100,
    ...[...(focus ? [focus] : []), ...ghosts].map(
      (p) => (p.shot.totalM ?? p.shot.carryM ?? 0) * M_TO_YD,
    ),
  );
  const step = gridStep(longest, 4);
  const view = Math.ceil((longest * 1.12) / step) * step;

  const fitted: WorldPoint[] = [
    ...(focusPath ? [...focusPath.flight, ...focusPath.roll] : []),
    ...ghostPaths.flatMap(({ path: p }) => (p ? p.flight : [])),
  ];
  const camera = fitCamera(width, height, fitted);

  const landAt = focusPath
    ? project(camera, focusPath.flight[focusPath.flight.length - 1])
    : null;
  const flown = focusPath ? upTo(focusPath.flight, easeFlight(flightT)) : [];
  const head = flown[flown.length - 1];
  const landedNow = flightT >= 1;
  const rolled =
    focusPath && landedNow && focusPath.roll.length === 2
      ? upTo(focusPath.roll, Math.max(0, Math.min(1, rollShare)))
      : [];
  const land = focus ? landed(focus.shot) : null;
  const ballAt = rolled.length > 1 ? rolled[rolled.length - 1] : head;

  // Distance lines every step, dropping any that would crowd the one before
  // it as they bunch toward the horizon.
  const distances: number[] = [];
  let lastY = Infinity;
  for (let x = step / 2; x <= view; x += step / 2) {
    const y = project(camera, { x, y: 0, z: 0 }).sy;
    if (lastY - y < 16) continue;
    distances.push(x);
    lastY = y;
  }

  return (
    <div className="plot range" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height}>
          <defs>
            <linearGradient id="range-sky" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#05080a" />
              <stop offset="1" stopColor="#0e1a1c" />
            </linearGradient>
            <linearGradient id="range-ground" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#0a140e" />
              <stop offset="1" stopColor="#173322" />
            </linearGradient>
            <radialGradient id="range-ball" cx="0.35" cy="0.35" r="0.7">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="1" stopColor="#c9d2cf" />
            </radialGradient>
            <filter
              id="range-glow"
              x="-50%"
              y="-50%"
              width="200%"
              height="200%"
            >
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <rect width={width} height={camera.horizonY} fill="url(#range-sky)" />
          <rect
            y={camera.horizonY}
            width={width}
            height={height - camera.horizonY}
            fill="url(#range-ground)"
          />
          <path d={treeLine(width, camera.horizonY)} fill="#09110d" />

          {Array.from({ length: Math.ceil(view / STRIPE_YD) }, (_, i) => (
            <path
              key={i}
              className={`stripe${i % 2 ? ' alt' : ''}`}
              d={quad(
                camera,
                i * STRIPE_YD,
                (i + 1) * STRIPE_YD,
                -FAIRWAY_HALF,
                FAIRWAY_HALF,
              )}
            />
          ))}

          {distances.map((x) => {
            const left = project(camera, { x, y: 0, z: -FAIRWAY_HALF * 1.6 });
            const right = project(camera, { x, y: 0, z: FAIRWAY_HALF * 1.6 });
            const size = Math.max(
              10,
              Math.min(20, (camera.focal * 2.2) / (x + camera.back)),
            );
            return (
              <g key={x}>
                <line
                  className="range-distance"
                  x1={left.sx}
                  x2={right.sx}
                  y1={left.sy}
                  y2={right.sy}
                />
                <text
                  className="range-label"
                  x={right.sx + 6}
                  y={right.sy + 4}
                  fontSize={size}
                >
                  {x}
                </text>
                <text
                  className="range-label"
                  x={left.sx - 6}
                  y={left.sy + 4}
                  fontSize={size}
                  textAnchor="end"
                >
                  {x}
                </text>
              </g>
            );
          })}

          <path
            className="range-target"
            d={path(camera, [
              { x: 0, y: 0, z: 0 },
              { x: view, y: 0, z: 0 },
            ])}
          />

          {averageCarryYd !== null && (
            <g className="range-pin">
              <path
                d={path(camera, [
                  { x: averageCarryYd, y: 0, z: 0 },
                  { x: averageCarryYd, y: 7, z: 0 },
                ])}
              />
              <path
                className="range-flag"
                d={`${path(camera, [
                  { x: averageCarryYd, y: 7, z: 0 },
                  { x: averageCarryYd, y: 5.8, z: 3.2 },
                  { x: averageCarryYd, y: 4.6, z: 0 },
                ])}Z`}
              />
              <text
                className="range-pin-label"
                x={project(camera, { x: averageCarryYd, y: 7, z: 0 }).sx + 6}
                y={project(camera, { x: averageCarryYd, y: 7, z: 0 }).sy - 4}
              >
                avg {Math.round(averageCarryYd)}
              </text>
            </g>
          )}

          {ghostPaths.map(({ ghost, path: p }) =>
            p === null ? null : (
              <g key={ghost.shot.id}>
                <path
                  className="range-ghost"
                  stroke={ghost.color}
                  d={path(camera, p.flight)}
                />
                <circle
                  className="range-ghost-land"
                  fill={ghost.color}
                  cx={project(camera, p.flight[p.flight.length - 1]).sx}
                  cy={project(camera, p.flight[p.flight.length - 1]).sy}
                  r={2.5}
                />
              </g>
            ),
          )}

          {focus && focusPath && flown.length > 1 && (
            <g>
              <path
                className="range-shadow"
                d={path(
                  camera,
                  flown.map((p) => ({ ...p, y: 0 })),
                )}
              />
              <path
                className="range-tracer"
                stroke={focus.color}
                filter="url(#range-glow)"
                d={path(camera, flown)}
              />
              {rolled.length > 1 && (
                <path
                  className="range-roll"
                  stroke={focus.color}
                  d={path(camera, rolled)}
                />
              )}
              {landedNow && land && landAt && (
                <g className="range-landing">
                  <ellipse
                    stroke={focus.color}
                    cx={landAt.sx}
                    cy={landAt.sy}
                    rx={Math.max(
                      8,
                      (camera.focal * 2.5) / (land.carryYd + camera.back),
                    )}
                    ry={Math.max(
                      3,
                      (camera.focal * 0.6) / (land.carryYd + camera.back),
                    )}
                  />
                </g>
              )}
              {ballAt && (
                <circle
                  fill="url(#range-ball)"
                  filter="url(#range-glow)"
                  cx={project(camera, ballAt).sx}
                  cy={project(camera, ballAt).sy}
                  r={Math.max(
                    3,
                    Math.min(
                      9,
                      (camera.focal * 0.5) / (ballAt.x + camera.back),
                    ),
                  )}
                />
              )}
              {landedNow && land && landAt && (
                <g className="range-callout">
                  <text x={landAt.sx} y={landAt.sy + 34} textAnchor="middle">
                    {Math.round(land.carryYd)}
                    <tspan className="unit"> yd</tspan>
                  </text>
                </g>
              )}
            </g>
          )}
        </svg>
      )}
      {!focusPath && (
        <div className="plot-empty">
          The range lights up with the first shot.
        </div>
      )}
    </div>
  );
}
