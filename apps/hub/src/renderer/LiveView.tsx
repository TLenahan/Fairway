import type { Club } from '@golf/types';
import type { TrainingBlockWire } from '@golf/program';

import { ShotRowDto } from '../shared/protocol';
import { clubColor, counts } from './clubs';
import { atAltitude, TOUR_PATH_RANGE, tourRowFor } from './tour';
import { fmt, M_TO_YD } from './format';
import { blockTargets, toleranceWords } from './insight-words';
import { meanSd } from './geometry';
import { FlightPlan, SideProfile } from './Plots';
import { patternYd } from './plot-shots';
import { RangeView } from './RangeView';
import { Readout } from './Readout';

/** Enough ghosts to show a pattern without burying the shot in front of you. */
const MAX_GHOSTS = 30;
const RECENT = 12;

function RecentStrip({
  shots,
  clubs,
  numbers,
  focusId,
  onSelect,
}: {
  shots: ShotRowDto[];
  clubs: Club[];
  numbers: Map<string, number>;
  focusId: string;
  onSelect(shotId: string): void;
}): React.JSX.Element {
  return (
    <div className="recent">
      {shots.slice(0, RECENT).map((shot) => (
        <button
          key={shot.id}
          className={`recent-shot${shot.id === focusId ? ' active' : ''}${counts(shot) ? '' : ' muted'}`}
          onClick={() => onSelect(shot.id)}
        >
          <span
            className="swatch"
            style={{ background: clubColor(clubs, shot.clubId) }}
          />
          <span className="recent-n">#{numbers.get(shot.id)}</span>
          <span className="recent-carry">{fmt(shot.carryM, M_TO_YD, 0)}</span>
          <span className="recent-side">
            {shot.offlineM === null
              ? ''
              : `${Math.abs(shot.offlineM * M_TO_YD).toFixed(0)}${shot.offlineM < 0 ? 'L' : 'R'}`}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * The prescribed drill for the club in hand, stated as the engine issued it.
 * Context only: the shot-by-shot in/out-of-band scoreboard is the live
 * feedback loop, which is its own build step.
 */
function DrillStrip({
  block,
}: {
  block: TrainingBlockWire;
}): React.JSX.Element {
  const band = toleranceWords(block.tolerance);
  return (
    <div className="drill-strip">
      <span className="tag accent-tag">Training</span>
      <strong>{block.drill_name}</strong>
      <span className="dim">{blockTargets(block)}</span>
      {band !== null && <span>{band}</span>}
    </div>
  );
}

export function LiveView({
  shots,
  clubs,
  numbers,
  focus,
  following,
  ballReady,
  altitudeM,
  activeClub,
  block,
  onSelect,
}: {
  shots: ShotRowDto[];
  clubs: Club[];
  numbers: Map<string, number>;
  focus: ShotRowDto | null;
  following: boolean;
  ballReady: boolean;
  /** where the flight model flies the ball: tour carries are adjusted to it */
  altitudeM: number;
  activeClub: Club | null;
  block: TrainingBlockWire | null;
  onSelect(shotId: string): void;
}): React.JSX.Element {
  if (focus === null) {
    return (
      <div className="live-empty">
        <div className={`ready-orb${ballReady ? ' on' : ''}`} />
        <div className="live-empty-title">
          {ballReady ? 'Ball ready — swing away' : 'Waiting for the first ball'}
        </div>
        <div className="dim">
          {activeClub
            ? `Shots will be filed under ${activeClub.name}.`
            : 'Pick a club first (press C).'}
        </div>
        {block && <DrillStrip block={block} />}
      </div>
    );
  }

  const color = clubColor(clubs, focus.clubId);
  const club = clubs.find((candidate) => candidate.id === focus.clubId);
  const row = club ? tourRowFor(club) : null;
  const tour = row ? atAltitude(row, altitudeM) : null;
  const sameClub = shots.filter((s) => s.clubId === focus.clubId && counts(s));
  const ghosts = sameClub
    .filter((s) => s.id !== focus.id)
    .slice(0, MAX_GHOSTS)
    .map((shot) => ({ shot, color }));
  const ellipse = patternYd(sameClub);
  const carryStats = meanSd(sameClub.map((s) => s.carryM));

  return (
    <div className="live-view">
      <div className="live-readout">
        <Readout
          shot={focus}
          number={numbers.get(focus.id) ?? 0}
          live={following}
          color={color}
          tour={tour}
          pathRange={club ? TOUR_PATH_RANGE[club.category] : null}
          trainedMetric={block?.target_metric ?? null}
        />
        {block && <DrillStrip block={block} />}
      </div>
      <div className="live-plots">
        <section className="card plot-card range-card">
          <header className="plot-head overlay-head">
            <h2>Range</h2>
            <span className="dim">
              {sameClub.length} {focus.clubName} shot
              {sameClub.length === 1 ? '' : 's'} this session
            </span>
          </header>
          <RangeView
            focus={{ shot: focus, color }}
            ghosts={ghosts}
            averageCarryYd={
              carryStats && carryStats.n >= 3 ? carryStats.mean * M_TO_YD : null
            }
          />
        </section>
        <div className="live-plots-row">
          <section className="card plot-card">
            <header className="plot-head">
              <h2>Top down</h2>
              {ellipse && (
                <span className="dim">
                  ±{ellipse.lateralSpread.toFixed(0)} wide · ±
                  {ellipse.depthSpread.toFixed(0)} deep
                </span>
              )}
            </header>
            <FlightPlan
              focus={{ shot: focus, color }}
              ghosts={ghosts}
              pattern={ellipse ? { ellipse, color } : null}
            />
          </section>
          <section className="card plot-card">
            <header className="plot-head">
              <h2>Side</h2>
            </header>
            <SideProfile focus={{ shot: focus, color }} ghosts={ghosts} />
          </section>
        </div>
      </div>
      <RecentStrip
        shots={shots}
        clubs={clubs}
        numbers={numbers}
        focusId={focus.id}
        onSelect={onSelect}
      />
    </div>
  );
}
