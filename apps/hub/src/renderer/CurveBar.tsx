import { CurveReading } from './curve';

/**
 * The curve between a hook (far left) and a slice (far right), with a marker
 * for this shot and its word and share of carry beneath, so the position is
 * never the only signal. Without a reading it holds the space.
 */
export function CurveBar({
  reading,
}: {
  reading: CurveReading | null;
}): React.JSX.Element {
  if (reading === null) {
    return <div className="tour-bar none" aria-hidden="true" />;
  }
  const percent = Math.round(Math.abs(reading.share) * 100);
  return (
    <div
      className={`tour-bar curve-bar ${reading.word}`}
      title={`${percent}% of carry`}
    >
      <div className="tour-track curve-track">
        <span className="tour-centre" />
        <span
          className="tour-marker"
          style={{ left: `${reading.position * 100}%` }}
        />
      </div>
      <div className="tour-words">
        <span className="tour-ref">hook</span>
        <span className="tour-verdict">
          {reading.word}
          {reading.word !== 'straight' && ` · ${percent}%`}
        </span>
        <span className="tour-ref">slice</span>
      </div>
    </div>
  );
}
