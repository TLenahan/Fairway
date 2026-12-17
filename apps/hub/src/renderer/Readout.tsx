import { ShotRowDto } from '../shared/protocol';
import { TourBar } from './TourBar';
import {
  PathRange,
  readPathRange,
  readTour,
  TourReading,
  TourRow,
} from './tour';
import { useCountUp } from './use-motion';
import {
  deg,
  fmt,
  M_TO_YD,
  MS_TO_MPH,
  rpm,
  side,
  smash,
  STRIKE_GUESS_LABEL,
  strike,
} from './format';

/**
 * One readout tile. `estimate` marks a number the sensor did not see — the
 * flight model's distances, the face estimated from start line and path — so
 * a modelled value is never mistaken for a measured one.
 */
interface Tile {
  /** the engine metrics this tile shows, for marking the one being trained */
  metrics: string[];
  label: string;
  value: string;
  unit: string;
  sub: string;
  estimate: boolean;
  /**
   * Where the number sits against tour for the club in hand; null when the
   * shot has no such number or tour has no reference for the club, and
   * absent for tiles that have no tour reference at all.
   */
  reading?: TourReading | null;
}

const scaled = (value: number | null, scale: number): number | null =>
  value === null ? null : value * scale;

const signedRpm = (value: number): string =>
  `${value > 0 ? '+' : ''}${Math.round(value)}`;

const direction = (
  value: number | null,
  negative: string,
  positive: string,
): string =>
  value === null || value === 0 ? '' : value < 0 ? negative : positive;

const FACE_METRICS = ['faceAngleDeg', 'faceToPathDeg', 'dynamicLoftDeg'];

/** Measured face when the stickers gave one, otherwise the estimate, labelled. */
function faceTile(shot: ShotRowDto): Tile {
  if (shot.faceAngleDeg !== null) {
    return {
      metrics: FACE_METRICS,
      label: 'Face',
      value: deg(shot.faceAngleDeg),
      unit: '°',
      sub:
        shot.faceToPathDeg === null
          ? 'to target'
          : `to path ${deg(shot.faceToPathDeg)}°`,
      estimate: false,
    };
  }
  return {
    metrics: FACE_METRICS,
    label: '~Face',
    value: deg(shot.estFaceDeg),
    unit: '°',
    sub: 'from start line + path',
    estimate: true,
  };
}

function contactSub(shot: ShotRowDto): string {
  if (shot.strikeHMm !== null && shot.strikeVMm !== null) {
    return `strike ${strike(shot.strikeHMm, shot.strikeVMm)} mm`;
  }
  const guess = STRIKE_GUESS_LABEL[shot.estStrike ?? 'centred'];
  return guess === '' ? '' : `~strike ${guess}`;
}

export function tilesFor(
  shot: ShotRowDto,
  tour: TourRow | null,
  pathRange: PathRange | null,
): Tile[] {
  return [
    {
      metrics: ['ballSpeedMs'],
      label: 'Ball speed',
      value: fmt(shot.ballSpeedMs, MS_TO_MPH),
      unit: 'mph',
      sub: '',
      estimate: false,
      reading: readTour(
        'ballSpeedMph',
        scaled(shot.ballSpeedMs, MS_TO_MPH),
        tour,
      ),
    },
    {
      metrics: ['clubSpeedMs'],
      label: 'Club speed',
      value: fmt(shot.clubSpeedMs, MS_TO_MPH),
      unit: 'mph',
      sub: '',
      estimate: false,
      reading: readTour(
        'clubSpeedMph',
        scaled(shot.clubSpeedMs, MS_TO_MPH),
        tour,
      ),
    },
    {
      metrics: ['smash', 'strikeHMm', 'strikeVMm'],
      label: 'Smash',
      value: smash(shot.smashFactor),
      unit: '',
      sub: contactSub(shot),
      estimate: false,
      reading: readTour('smash', shot.smashFactor, tour),
    },
    {
      metrics: ['launchDeg', 'launchDirDeg'],
      label: 'Launch',
      value: fmt(shot.launchAngleDeg),
      unit: '°',
      sub: `start ${deg(shot.launchDirectionDeg)}° ${direction(shot.launchDirectionDeg, 'L', 'R')}`,
      estimate: false,
      reading: readTour('launchDeg', shot.launchAngleDeg, tour),
    },
    {
      metrics: ['backspinRpm', 'sidespinRpm', 'spinLoftDeg'],
      label: 'Spin',
      value: rpm(shot.backspinRpm),
      unit: 'rpm',
      sub: `side ${signedRpm(shot.sidespinRpm)}`,
      estimate: false,
      reading: readTour('spinRpm', shot.backspinRpm, tour),
    },
    {
      metrics: ['clubPathDeg'],
      label: 'Path',
      value: deg(shot.clubPathDeg),
      unit: '°',
      sub: direction(shot.clubPathDeg, 'out-to-in', 'in-to-out'),
      estimate: false,
      reading: readPathRange(shot.clubPathDeg, pathRange),
    },
    {
      metrics: ['attackAngleDeg'],
      label: 'Attack',
      value: deg(shot.attackAngleDeg),
      unit: '°',
      sub: direction(shot.attackAngleDeg, 'descending', 'ascending'),
      estimate: false,
      reading: readTour('attackDeg', shot.attackAngleDeg, tour),
    },
    faceTile(shot),
    {
      metrics: ['offlineM'],
      label: 'Side',
      value: fmt(shot.offlineM, M_TO_YD),
      unit: 'yd',
      sub: side(shot.offlineM),
      estimate: true,
    },
    {
      metrics: ['curveM'],
      label: 'Curve',
      value: fmt(shot.curveM, M_TO_YD),
      unit: 'yd',
      sub: side(shot.curveM),
      estimate: true,
    },
    {
      metrics: ['apexM'],
      label: 'Height',
      value: fmt(shot.apexM, M_TO_YD, 0),
      unit: 'yd',
      sub: 'apex',
      estimate: true,
      reading: readTour('heightYd', scaled(shot.apexM, M_TO_YD), tour),
    },
    {
      metrics: [],
      label: 'Descent',
      value: fmt(shot.descentDeg),
      unit: '°',
      sub: 'landing angle',
      estimate: true,
      reading: readTour('descentDeg', shot.descentDeg, tour),
    },
  ];
}

function TileView({
  tile,
  trained,
  index,
}: {
  tile: Tile;
  trained: boolean;
  /** position in the grid: tiles arrive one after another */
  index: number;
}): React.JSX.Element {
  return (
    <div
      className={`tile${tile.value === '—' ? ' empty' : ''}${trained ? ' trained' : ''}`}
      style={{ animationDelay: `${index * 35}ms` }}
    >
      <div className="tile-label">
        {tile.label}
        {tile.estimate && <span className="est">est</span>}
      </div>
      <div className="tile-value">
        {tile.value}
        {tile.value !== '—' && tile.unit !== '' && (
          <span className="tile-unit">{tile.unit}</span>
        )}
      </div>
      {tile.reading !== undefined && <TourBar reading={tile.reading} />}
      <div className="tile-sub">{tile.sub || '\u00a0'}</div>
    </div>
  );
}

/**
 * The shot as read from the hitting position: carry and total huge, the rest
 * in a grid big enough to read from a few metres back. Keyed on the shot so
 * every new ball replays the arrival animation.
 */
export function Readout({
  shot,
  number,
  live,
  color,
  tour,
  pathRange,
  trainedMetric,
}: {
  shot: ShotRowDto;
  number: number;
  live: boolean;
  color: string;
  /** tour averages for the club, when tour publishes them */
  tour: TourRow | null;
  /** the typical tour club path for the club's category, where one is known */
  pathRange: PathRange | null;
  /** the metric the active drill trains: its tile is the one to read */
  trainedMetric: string | null;
}): React.JSX.Element {
  // Carry and total run up as the ball flies, so they land with it.
  const carry = useCountUp(shot.carryM, shot.id);
  const total = useCountUp(shot.totalM, shot.id);
  return (
    <div className="readout" key={shot.id}>
      <div className="hero">
        <div className="hero-main">
          <div className="hero-label">
            Carry <span className="est">est</span>
          </div>
          <div className="hero-value">
            {fmt(carry, M_TO_YD, 0)}
            <span className="hero-unit">yd</span>
          </div>
          <TourBar
            reading={readTour('carryYd', scaled(shot.carryM, M_TO_YD), tour)}
          />
        </div>
        <div className="hero-side">
          <div className="hero-label">
            Total <span className="est">est</span>
          </div>
          <div className="hero-value small">
            {fmt(total, M_TO_YD, 0)}
            <span className="hero-unit">yd</span>
          </div>
          <div className="shot-tag">
            <span className="swatch" style={{ background: color }} />
            Shot {number} · {shot.clubName}
            {shot.warmup && <span className="tag dim">warmup</span>}
            {shot.discarded && <span className="tag bad">discarded</span>}
            {!live && <span className="tag review">review</span>}
          </div>
        </div>
      </div>
      <div className="tiles">
        {tilesFor(shot, tour, pathRange).map((tile, index) => (
          <TileView
            key={tile.label}
            index={index}
            tile={tile}
            trained={
              trainedMetric !== null && tile.metrics.includes(trainedMetric)
            }
          />
        ))}
      </div>
    </div>
  );
}
