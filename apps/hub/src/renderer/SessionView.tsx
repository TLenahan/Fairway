import { useState } from 'react';

import type { Club } from '@golf/types';

import { ShotRowDto } from '../shared/protocol';
import { clubColor, counts } from './clubs';
import { deg, M_TO_YD, MS_TO_MPH } from './format';
import { LeanValue } from './LeanValue';
import { meanSd } from './geometry';
import { DispersionPlot, PatternGroup, SideProfile } from './Plots';
import { PATTERN_SIGMAS, patternYd } from './plot-shots';
import { CaptureProps, ShotTable } from './ShotTable';

type Filter = 'all' | string;

interface ClubGroup {
  clubId: string;
  name: string;
  color: string;
  shots: ShotRowDto[];
}

function groupByClub(shots: ShotRowDto[], clubs: Club[]): ClubGroup[] {
  const groups = new Map<string, ClubGroup>();
  // oldest first, so clubs list in the order they were hit
  for (const shot of [...shots].reverse()) {
    const group = groups.get(shot.clubId) ?? {
      clubId: shot.clubId,
      name: shot.clubName,
      color: clubColor(clubs, shot.clubId),
      shots: [],
    };
    group.shots.push(shot);
    groups.set(shot.clubId, group);
  }
  return [...groups.values()];
}

/** "152 ±4" — a mean and its spread, or a dash when nothing was measured. */
/** How a mean reads: plain, signed (up/down), or left/right with an arrow. */
type Reading = 'plain' | 'signed' | 'lr' | 'lr-diagonal';

function avg(
  values: (number | null)[],
  scale: number,
  digits: number,
  reading: Reading = 'plain',
): React.JSX.Element {
  const stats = meanSd(values);
  if (stats === null) return <span className="dim">—</span>;
  const mean = stats.mean * scale;
  return (
    <>
      {reading === 'lr' || reading === 'lr-diagonal' ? (
        <LeanValue
          value={mean}
          digits={digits}
          arrows={reading === 'lr' ? 'flat' : 'diagonal'}
        />
      ) : reading === 'signed' ? (
        deg(mean)
      ) : (
        mean.toFixed(digits)
      )}
      {stats.n > 1 && (
        <span className="sd"> ±{(stats.sd * scale).toFixed(digits)}</span>
      )}
    </>
  );
}

function ClubStats({ groups }: { groups: ClubGroup[] }): React.JSX.Element {
  return (
    <table className="grid-table stats-table">
      <thead>
        <tr>
          <th>Club</th>
          <th>Shots</th>
          <th>Carry yd</th>
          <th>Total yd</th>
          <th>Ball mph</th>
          <th>Club mph</th>
          <th>Smash</th>
          <th>Launch</th>
          <th>Spin</th>
          <th>Path</th>
          <th>AoA</th>
          <th title="mean side yd; the arrow shows which way">Side yd</th>
          <th title={`pattern half-width and half-depth at ${PATTERN_SIGMAS}σ`}>
            Pattern yd
          </th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => {
          const kept = group.shots.filter(counts);
          const ellipse = patternYd(kept);
          return (
            <tr key={group.clubId}>
              <td>
                <span className="swatch" style={{ background: group.color }} />
                {group.name}
              </td>
              <td>{kept.length}</td>
              <td className="strong">
                {avg(
                  kept.map((s) => s.carryM),
                  M_TO_YD,
                  0,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.totalM),
                  M_TO_YD,
                  0,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.ballSpeedMs),
                  MS_TO_MPH,
                  1,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.clubSpeedMs),
                  MS_TO_MPH,
                  1,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.smashFactor),
                  1,
                  2,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.launchAngleDeg),
                  1,
                  1,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.backspinRpm),
                  1,
                  0,
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.clubPathDeg),
                  1,
                  1,
                  'lr-diagonal',
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.attackAngleDeg),
                  1,
                  1,
                  'signed',
                )}
              </td>
              <td>
                {avg(
                  kept.map((s) => s.offlineM),
                  M_TO_YD,
                  1,
                  'lr',
                )}
              </td>
              <td>
                {ellipse === null ? (
                  <span className="dim">needs 3</span>
                ) : (
                  `±${ellipse.lateralSpread.toFixed(0)} × ±${ellipse.depthSpread.toFixed(0)}`
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The session at a glance: where the balls landed, club by club, how high
 * they flew, the per-club averages, and every shot. Warmup and discarded
 * balls stay in the table but never shape a pattern or an average.
 */
export function SessionView({
  shots,
  clubs,
  numbers,
  focusId,
  onSelect,
  capture,
}: {
  shots: ShotRowDto[];
  clubs: Club[];
  numbers: Map<string, number>;
  focusId: string | null;
  onSelect(shotId: string): void;
  capture: CaptureProps;
}): React.JSX.Element {
  const [filter, setFilter] = useState<Filter>('all');
  const groups = groupByClub(shots, clubs);
  const shown = groups.filter((g) => filter === 'all' || g.clubId === filter);
  const shownShots = shots.filter(
    (s) => filter === 'all' || s.clubId === filter,
  );
  const plotted = shown.flatMap((g) =>
    g.shots.filter(counts).map((shot) => ({ shot, color: g.color })),
  );
  const patterns: PatternGroup[] = shown.map((g) => ({
    key: g.clubId,
    label: g.name,
    color: g.color,
    ellipse: patternYd(g.shots.filter(counts)),
  }));
  const focus = plotted.find((p) => p.shot.id === focusId) ?? null;
  const excluded = shownShots.length - plotted.length;

  return (
    <div className="session-view">
      <div className="filter-row">
        <button
          className={`chip${filter === 'all' ? ' active' : ''}`}
          onClick={() => setFilter('all')}
        >
          All clubs · {shots.length}
        </button>
        {groups.map((group) => (
          <button
            key={group.clubId}
            className={`chip${filter === group.clubId ? ' active' : ''}`}
            onClick={() => setFilter(group.clubId)}
          >
            <span className="swatch" style={{ background: group.color }} />
            {group.name} · {group.shots.length}
          </button>
        ))}
        <span className="dim push">
          Ellipses hold {PATTERN_SIGMAS}σ of each club&rsquo;s landings
          {excluded > 0 && ` · ${excluded} warmup/discarded not plotted`}
        </span>
      </div>

      <div className="session-plots">
        <section className="card plot-card dispersion">
          <header className="plot-head">
            <h2>Dispersion</h2>
            <span className="dim">click a landing to inspect it</span>
          </header>
          <DispersionPlot
            shots={plotted}
            groups={patterns}
            focusId={focusId}
            onSelect={onSelect}
          />
        </section>
        <div className="session-side">
          <section className="card plot-card profile">
            <header className="plot-head">
              <h2>Trajectories</h2>
              <span className="dim">{plotted.length} shots overlaid</span>
            </header>
            <SideProfile
              focus={focus}
              ghosts={plotted.filter((p) => p.shot.id !== focusId)}
            />
          </section>
          <section className="card stats-card">
            <h2>By club</h2>
            {shown.length === 0 ? (
              <span className="dim">No shots this session yet.</span>
            ) : (
              <ClubStats groups={shown} />
            )}
          </section>
        </div>
      </div>

      <section className="card table-card">
        <ShotTable
          shots={shownShots}
          clubs={clubs}
          numbers={numbers}
          focusId={focusId}
          onSelect={onSelect}
          capture={capture}
        />
      </section>
    </div>
  );
}
