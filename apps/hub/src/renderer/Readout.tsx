import { ShotRowDto } from '../shared/protocol';
import { LeanValue } from './LeanValue';
import { useCountUp } from './use-motion';
import {
  deg,
  fmt,
  leanOf,
  lr,
  M_TO_YD,
  magnitude,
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
  label: string;
  value: string;
  unit: string;
  sub: string;
  estimate: boolean;
  /** a left/right reading, shown with its arrow (LeanValue) instead of `value` */
  leaning?: { value: number | null; scale?: number };
}

const direction = (
  value: number | null,
  negative: string,
  positive: string,
): string =>
  value === null || value === 0 ? '' : value < 0 ? negative : positive;

/** Measured face when the stickers gave one, otherwise the estimate, labelled. */
function faceTile(shot: ShotRowDto): Tile {
  if (shot.faceAngleDeg !== null) {
    return {
      label: 'Face',
      value: magnitude(shot.faceAngleDeg),
      unit: '°',
      sub:
        shot.faceToPathDeg === null
          ? 'to target'
          : `to path ${lr(shot.faceToPathDeg, '°')}`,
      estimate: false,
      leaning: { value: shot.faceAngleDeg },
    };
  }
  return {
    label: '~Face',
    value: magnitude(shot.estFaceDeg),
    unit: '°',
    sub: 'from start line + path',
    estimate: true,
    leaning: { value: shot.estFaceDeg },
  };
}

function contactSub(shot: ShotRowDto): string {
  if (shot.strikeHMm !== null && shot.strikeVMm !== null) {
    return `strike ${strike(shot.strikeHMm, shot.strikeVMm)} mm`;
  }
  const guess = STRIKE_GUESS_LABEL[shot.estStrike ?? 'centred'];
  return guess === '' ? '' : `~strike ${guess}`;
}

export function tilesFor(shot: ShotRowDto): Tile[] {
  return [
    {
      label: 'Ball speed',
      value: fmt(shot.ballSpeedMs, MS_TO_MPH),
      unit: 'mph',
      sub: '',
      estimate: false,
    },
    {
      label: 'Club speed',
      value: fmt(shot.clubSpeedMs, MS_TO_MPH),
      unit: 'mph',
      sub: '',
      estimate: false,
    },
    {
      label: 'Smash',
      value: smash(shot.smashFactor),
      unit: '',
      sub: contactSub(shot),
      estimate: false,
    },
    {
      label: 'Launch',
      value: fmt(shot.launchAngleDeg),
      unit: '°',
      sub: `start ${lr(shot.launchDirectionDeg, '°')}`,
      estimate: false,
    },
    {
      label: 'Spin',
      value: rpm(shot.backspinRpm),
      unit: 'rpm',
      sub: `side ${lr(shot.sidespinRpm, '', 1, 0)}`,
      estimate: false,
    },
    {
      label: 'Path',
      value: magnitude(shot.clubPathDeg),
      unit: '°',
      sub: direction(shot.clubPathDeg, 'out-to-in', 'in-to-out'),
      estimate: false,
      leaning: { value: shot.clubPathDeg },
    },
    {
      label: 'Attack',
      value: deg(shot.attackAngleDeg),
      unit: '°',
      sub: direction(shot.attackAngleDeg, 'descending', 'ascending'),
      estimate: false,
    },
    faceTile(shot),
    {
      label: 'Side',
      value: magnitude(shot.offlineM, M_TO_YD),
      unit: 'yd',
      sub: side(shot.offlineM),
      leaning: { value: shot.offlineM, scale: M_TO_YD },
      estimate: true,
    },
    {
      label: 'Curve',
      value: magnitude(shot.curveM, M_TO_YD),
      unit: 'yd',
      sub: side(shot.curveM),
      leaning: { value: shot.curveM, scale: M_TO_YD },
      estimate: true,
    },
    {
      label: 'Height',
      value: fmt(shot.apexM, M_TO_YD, 0),
      unit: 'yd',
      sub: 'apex',
      estimate: true,
    },
    {
      label: 'Descent',
      value: fmt(shot.descentDeg),
      unit: '°',
      sub: 'landing angle',
      estimate: true,
    },
  ];
}

function TileView({
  tile,
  index,
}: {
  tile: Tile;
  /** position in the grid: tiles arrive one after another */
  index: number;
}): React.JSX.Element {
  const lean = tile.leaning
    ? leanOf(tile.leaning.value, tile.leaning.scale)
    : null;
  return (
    <div
      className={`tile${tile.value === '—' ? ' empty' : ''}${lean ? ` lean-${lean}` : ''}`}
      style={{ animationDelay: `${index * 35}ms` }}
    >
      <div className="tile-label">
        {tile.label}
        {tile.estimate && <span className="est">est</span>}
      </div>
      <div className="tile-value">
        {tile.leaning ? (
          <LeanValue
            value={tile.leaning.value}
            scale={tile.leaning.scale}
            unit={tile.unit}
            unitClassName="tile-unit"
          />
        ) : (
          <>
            {tile.value}
            {tile.value !== '—' && tile.unit !== '' && (
              <span className="tile-unit">{tile.unit}</span>
            )}
          </>
        )}
      </div>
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
}: {
  shot: ShotRowDto;
  number: number;
  live: boolean;
  color: string;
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
        {tilesFor(shot).map((tile, index) => (
          <TileView key={tile.label} index={index} tile={tile} />
        ))}
      </div>
    </div>
  );
}
