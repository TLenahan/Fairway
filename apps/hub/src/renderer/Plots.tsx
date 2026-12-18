import { M_TO_YD } from './format';
import { PatternEllipse, gridStep } from './geometry';
import {
  ellipseOutline,
  landed,
  planYd,
  PlotShot,
  profileYd,
  svgPath,
} from './plot-shots';
import { useSize } from './use-size';

const ticks = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let v = Math.ceil(from / step) * step; v <= to + 1e-9; v += step) {
    out.push(Math.round(v * 1000) / 1000);
  }
  return out;
};

const roundUp = (value: number, step: number): number =>
  Math.ceil(value / step) * step;

function EmptyPlot({ text }: { text: string }): React.JSX.Element {
  return <div className="plot-empty">{text}</div>;
}

/**
 * Side view: height against distance downrange, in yards. Height is drawn
 * taller than distance — at true scale a 30-yard apex over 160 yards is a
 * sliver — and the grid labels both axes so the stretch is never hidden.
 */
export function SideProfile({
  focus,
  ghosts,
}: {
  focus: PlotShot | null;
  ghosts: PlotShot[];
}): React.JSX.Element {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const all = [...ghosts, ...(focus ? [focus] : [])]
    .map((p) => ({ plot: p, path: profileYd(p.shot) }))
    .filter((p) => p.path !== null);

  const maxX = Math.max(
    40,
    ...all.map(
      ({ plot }) => (plot.shot.totalM ?? plot.shot.carryM ?? 0) * M_TO_YD,
    ),
  );
  const maxY = Math.max(
    8,
    ...all.flatMap(({ path }) => (path ?? []).map((p) => p.y)),
  );
  const xStep = gridStep(maxX, 5);
  const yStep = gridStep(maxY, 3);
  const xMax = roundUp(maxX * 1.04, xStep);
  const yMax = roundUp(maxY * 1.15, yStep);

  const pad = { left: 34, right: 14, top: 12, bottom: 22 };
  const w = Math.max(1, width - pad.left - pad.right);
  const h = Math.max(1, height - pad.top - pad.bottom);
  const sx = (x: number): number => pad.left + (x / xMax) * w;
  const sy = (y: number): number => pad.top + h - (y / yMax) * h;

  const focusPath = focus ? profileYd(focus.shot) : null;
  const top = focusPath?.reduce((best, p) => (p.y > best.y ? p : best));

  return (
    <div className="plot" ref={ref}>
      {width > 0 && all.length > 0 && (
        <svg width={width} height={height}>
          {ticks(0, xMax, xStep).map((x) => (
            <g key={`x${x}`}>
              <line
                className="grid"
                x1={sx(x)}
                x2={sx(x)}
                y1={sy(0)}
                y2={sy(yMax)}
              />
              <text
                className="axis"
                x={sx(x)}
                y={height - 6}
                textAnchor="middle"
              >
                {x}
              </text>
            </g>
          ))}
          {ticks(0, yMax, yStep).map((y) => (
            <g key={`y${y}`}>
              <line
                className="grid"
                x1={sx(0)}
                x2={sx(xMax)}
                y1={sy(y)}
                y2={sy(y)}
              />
              <text
                className="axis"
                x={pad.left - 6}
                y={sy(y) + 4}
                textAnchor="end"
              >
                {y}
              </text>
            </g>
          ))}
          <line
            className="ground"
            x1={sx(0)}
            x2={sx(xMax)}
            y1={sy(0)}
            y2={sy(0)}
          />
          {ghosts.map((ghost) => {
            const path = profileYd(ghost.shot);
            return path === null ? null : (
              <path
                key={ghost.shot.id}
                className="ghost"
                stroke={ghost.color}
                d={svgPath(path.map((p) => ({ sx: sx(p.x), sy: sy(p.y) })))}
              />
            );
          })}
          {focus && focusPath && (
            <g key={focus.shot.id}>
              <path
                className="tracer"
                stroke={focus.color}
                pathLength={1}
                d={svgPath(
                  focusPath.map((p) => ({ sx: sx(p.x), sy: sy(p.y) })),
                )}
              />
              {top && (
                <g className="marker-in">
                  <line
                    className="apex-line"
                    x1={sx(top.x)}
                    x2={sx(top.x)}
                    y1={sy(top.y)}
                    y2={sy(0)}
                  />
                  <text
                    className="label"
                    x={sx(top.x)}
                    y={sy(top.y) - 8}
                    textAnchor="middle"
                  >
                    {top.y.toFixed(0)} yd high
                  </text>
                </g>
              )}
              <circle
                className="land marker-in"
                cx={sx(focusPath[focusPath.length - 1].x)}
                cy={sy(0)}
                r={5}
                fill={focus.color}
              />
            </g>
          )}
          <text
            className="axis-title"
            x={sx(xMax)}
            y={pad.top + 2}
            textAnchor="end"
          >
            height yd · side view
          </text>
        </svg>
      )}
      {all.length === 0 && (
        <EmptyPlot text="The tracer draws with the first shot." />
      )}
    </div>
  );
}

export interface PatternOverlay {
  ellipse: PatternEllipse;
  color: string;
}

/**
 * The flight from behind the ball, looking at the target: the tee at the
 * bottom, the target line up the middle. Side-to-side may be drawn wider than
 * downrange so a 6-yard miss is visible on a 160-yard shot, but never more
 * than MAX_LATERAL_STRETCH times: fitted to the widest landing alone, a
 * 14-yard draw over 213 yards came out ~13× stretched and read as a hook.
 * The lateral grid is labelled so it reads true.
 */
const MAX_LATERAL_STRETCH = 3;

export function FlightPlan({
  focus,
  ghosts,
  pattern,
}: {
  focus: PlotShot | null;
  ghosts: PlotShot[];
  pattern: PatternOverlay | null;
}): React.JSX.Element {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const shots = [...ghosts, ...(focus ? [focus] : [])];
  const lands = shots.map((p) => landed(p.shot)).filter((l) => l !== null);

  const maxDown = Math.max(
    40,
    ...lands.map((l) => l.totalYd ?? l.carryYd),
    ...(pattern ? [pattern.ellipse.centerX + pattern.ellipse.semiMajor] : []),
  );
  const maxSide = Math.max(
    12,
    ...lands.map((l) => Math.abs(l.offlineYd)),
    ...(pattern
      ? [Math.abs(pattern.ellipse.centerZ) + pattern.ellipse.lateralSpread]
      : []),
  );
  const pad = { left: 12, right: 12, top: 14, bottom: 22 };
  const w = Math.max(1, width - pad.left - pad.right);
  const h = Math.max(1, height - pad.top - pad.bottom);

  const downStep = gridStep(maxDown, 5);
  const downMax = roundUp(maxDown * 1.05, downStep);
  // half-width in yards at which a lateral yard is MAX_LATERAL_STRETCH times
  // as many pixels as a downrange yard
  const minSide = (w / 2) * (downMax / h) / MAX_LATERAL_STRETCH;
  const sideSpan = Math.max(maxSide * 1.2, minSide);
  const sideStep = gridStep(sideSpan, 2);
  const sideMax = roundUp(sideSpan, sideStep);
  const sx = (z: number): number => pad.left + w / 2 + (z / sideMax) * (w / 2);
  const sy = (x: number): number => pad.top + h - (x / downMax) * h;
  const project = (p: {
    x: number;
    z: number;
  }): { sx: number; sy: number } => ({
    sx: sx(p.z),
    sy: sy(p.x),
  });

  const focusPath = focus ? planYd(focus.shot) : null;

  return (
    <div className="plot" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height}>
          <defs>
            <linearGradient id="fairway-band" x1="0" x2="0" y1="1" y2="0">
              <stop offset="0" stopColor="var(--turf)" stopOpacity="0.02" />
              <stop offset="1" stopColor="var(--turf)" stopOpacity="0.14" />
            </linearGradient>
          </defs>
          <rect
            x={sx(-Math.min(sideMax, 20))}
            width={sx(Math.min(sideMax, 20)) - sx(-Math.min(sideMax, 20))}
            y={sy(downMax)}
            height={sy(0) - sy(downMax)}
            fill="url(#fairway-band)"
          />
          {ticks(downStep, downMax, downStep).map((x) => (
            <g key={`d${x}`}>
              <line
                className="grid"
                x1={sx(-sideMax)}
                x2={sx(sideMax)}
                y1={sy(x)}
                y2={sy(x)}
              />
              <text className="axis" x={pad.left + 2} y={sy(x) - 4}>
                {x}
              </text>
            </g>
          ))}
          {ticks(-sideMax, sideMax, sideStep)
            .filter((z) => z !== 0)
            .map((z) => (
              <g key={`s${z}`}>
                <line
                  className="grid faint"
                  x1={sx(z)}
                  x2={sx(z)}
                  y1={sy(0)}
                  y2={sy(downMax)}
                />
                <text
                  className="axis"
                  x={sx(z)}
                  y={height - 6}
                  textAnchor="middle"
                >
                  {Math.abs(z)}
                  {z < 0 ? 'L' : 'R'}
                </text>
              </g>
            ))}
          <line
            className="target-line"
            x1={sx(0)}
            x2={sx(0)}
            y1={sy(0)}
            y2={sy(downMax)}
          />
          {pattern && (
            <path
              className="pattern"
              stroke={pattern.color}
              fill={pattern.color}
              d={`${svgPath(ellipseOutline(pattern.ellipse).map(project))}Z`}
            />
          )}
          {ghosts.map((ghost) => {
            const l = landed(ghost.shot);
            return l === null ? null : (
              <circle
                key={ghost.shot.id}
                className="ghost-dot"
                cx={sx(l.offlineYd)}
                cy={sy(l.carryYd)}
                r={3.5}
                fill={ghost.color}
              />
            );
          })}
          {focus && focusPath && (
            <g key={focus.shot.id}>
              {/* The start line: where the ball launched, straight on to the
                  end of the plot, so the curve shows as its departure from it. */}
              <line
                className="start-line"
                stroke={focus.color}
                x1={sx(0)}
                y1={sy(0)}
                x2={sx(downMax * Math.tan((focus.shot.launchDirectionDeg * Math.PI) / 180))}
                y2={sy(downMax)}
              />
              <path
                className="tracer"
                stroke={focus.color}
                pathLength={1}
                d={svgPath(focusPath.flight.map(project))}
              />
              {focusPath.roll.length === 2 && (
                <path
                  className="roll marker-in"
                  stroke={focus.color}
                  d={svgPath(focusPath.roll.map(project))}
                />
              )}
              <circle
                className="land marker-in"
                cx={sx(focusPath.flight[focusPath.flight.length - 1].z)}
                cy={sy(focusPath.flight[focusPath.flight.length - 1].x)}
                r={6}
                fill={focus.color}
              />
            </g>
          )}
          <circle className="tee" cx={sx(0)} cy={sy(0)} r={4} />
          <text
            className="axis-title"
            x={width - pad.right}
            y={pad.top + 2}
            textAnchor="end"
          >
            yd · from behind
          </text>
        </svg>
      )}
      {lands.length === 0 && <EmptyPlot text="Shots land here." />}
    </div>
  );
}

const TARGET_RINGS_YD = [5, 10, 15];

/** A line of constant distance from the ball, across the given lateral span. */
function distanceArc(
  r: number,
  zFrom: number,
  zTo: number,
): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i <= 24; i += 1) {
    const z = zFrom + ((zTo - zFrom) * i) / 24;
    if (Math.abs(z) < r) out.push({ x: Math.sqrt(r * r - z * z), z });
  }
  return out;
}

export interface PatternGroup {
  key: string;
  label: string;
  color: string;
  ellipse: PatternEllipse | null;
}

/**
 * The landing zone at true scale — a yard across is a yard deep — so the
 * shape of the pattern is the real shape. Framed on the shots, not the tee.
 */
export function DispersionPlot({
  shots,
  groups,
  focusId,
  onSelect,
}: {
  shots: PlotShot[];
  groups: PatternGroup[];
  focusId: string | null;
  onSelect(shotId: string): void;
}): React.JSX.Element {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const points = shots
    .map((p) => ({ plot: p, land: landed(p.shot) }))
    .filter((p) => p.land !== null);

  const xs: number[] = [];
  const zs: number[] = [0];
  for (const { land } of points) {
    if (land === null) continue;
    xs.push(land.carryYd);
    zs.push(land.offlineYd);
  }
  for (const group of groups) {
    if (!group.ellipse) continue;
    for (const p of ellipseOutline(group.ellipse, 16)) {
      xs.push(p.x);
      zs.push(p.z);
    }
  }

  const pad = 26;
  const w = Math.max(1, width - pad * 2);
  const h = Math.max(1, height - pad * 2);
  const xLo = xs.length ? Math.min(...xs) : 0;
  const xHi = xs.length ? Math.max(...xs) : 100;
  const zLo = Math.min(...zs);
  const zHi = Math.max(...zs);
  const xMid = (xLo + xHi) / 2;
  const zMid = (zLo + zHi) / 2;
  const dataDown = Math.max(20, (xHi - xLo) * 1.3);
  const dataSide = Math.max(20, (zHi - zLo) * 1.3);
  const scale = Math.min(h / dataDown, w / dataSide);
  const sx = (z: number): number => pad + w / 2 + (z - zMid) * scale;
  const sy = (x: number): number => pad + h / 2 - (x - xMid) * scale;
  const project = (p: {
    x: number;
    z: number;
  }): { sx: number; sy: number } => ({
    sx: sx(p.z),
    sy: sy(p.x),
  });

  const viewDown = h / scale;
  const viewSide = w / scale;
  const step = gridStep(Math.max(viewDown, viewSide), 8);
  const downTicks = ticks(xMid - viewDown / 2, xMid + viewDown / 2, step);
  const sideTicks = ticks(zMid - viewSide / 2, zMid + viewSide / 2, step);
  const focus = points.find((p) => p.plot.shot.id === focusId);
  // One club on show: rings on the target line at its average carry, so
  // every landing reads as "this far from where this club should finish".
  const single = groups.length === 1 ? groups[0].ellipse : null;
  const target = single ? single.centerX : null;

  return (
    <div className="plot" ref={ref}>
      {width > 0 && points.length > 0 && (
        <svg width={width} height={height}>
          {downTicks.map((r) => (
            <g key={`d${r}`}>
              <path
                className="grid arc"
                d={svgPath(
                  distanceArc(r, zMid - viewSide / 2, zMid + viewSide / 2).map(
                    project,
                  ),
                )}
              />
              <text className="axis" x={6} y={sy(r) - 4}>
                {r}
              </text>
            </g>
          ))}
          {target && (
            <g className="target-rings">
              {TARGET_RINGS_YD.map((ring) => (
                <circle
                  key={ring}
                  cx={sx(0)}
                  cy={sy(target)}
                  r={ring * scale}
                />
              ))}
              <text
                x={
                  sx(0) +
                  TARGET_RINGS_YD[TARGET_RINGS_YD.length - 1] * scale +
                  6
                }
                y={sy(target) + 4}
              >
                {TARGET_RINGS_YD.join(' / ')} yd
              </text>
              <circle className="target-pin" cx={sx(0)} cy={sy(target)} r={3} />
            </g>
          )}
          {sideTicks.map((z) =>
            z === 0 ? null : (
              <g key={`s${z}`}>
                <line
                  className="grid faint"
                  x1={sx(z)}
                  x2={sx(z)}
                  y1={0}
                  y2={height}
                />
                <text
                  className="axis"
                  x={sx(z)}
                  y={height - 6}
                  textAnchor="middle"
                >
                  {Math.abs(z)}
                  {z < 0 ? 'L' : 'R'}
                </text>
              </g>
            ),
          )}
          <line
            className="target-line"
            x1={sx(0)}
            x2={sx(0)}
            y1={0}
            y2={height}
          />
          {groups.map((group) =>
            group.ellipse === null ? null : (
              <g key={group.key}>
                <path
                  className="pattern"
                  stroke={group.color}
                  fill={group.color}
                  d={`${svgPath(ellipseOutline(group.ellipse).map(project))}Z`}
                />
                <path
                  className="center-mark"
                  stroke={group.color}
                  d={`M${sx(group.ellipse.centerZ) - 7},${sy(group.ellipse.centerX)}h14M${sx(group.ellipse.centerZ)},${sy(group.ellipse.centerX) - 7}v14`}
                />
              </g>
            ),
          )}
          {points.map(({ plot, land }) =>
            land === null ? null : (
              <circle
                key={plot.shot.id}
                className={`dot${plot.shot.id === focusId ? ' focus' : ''}`}
                cx={sx(land.offlineYd)}
                cy={sy(land.carryYd)}
                r={plot.shot.id === focusId ? 7 : 5}
                fill={plot.color}
                onClick={() => onSelect(plot.shot.id)}
              >
                <title>
                  {plot.shot.clubName}: {land.carryYd.toFixed(0)} yd,{' '}
                  {Math.abs(land.offlineYd).toFixed(1)}{' '}
                  {land.offlineYd < 0 ? 'L' : 'R'}
                </title>
              </circle>
            ),
          )}
          {focus?.land && (
            <circle
              className="focus-ring"
              cx={sx(focus.land.offlineYd)}
              cy={sy(focus.land.carryYd)}
              r={13}
            />
          )}
          <text className="axis-title" x={width - 8} y={16} textAnchor="end">
            carry yd · landing zone, true scale
          </text>
        </svg>
      )}
      {points.length === 0 && <EmptyPlot text="No landings to plot yet." />}
    </div>
  );
}
