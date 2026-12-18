import { BAR_MATCH, BAR_NEAR, GRADE_WORDS, TourReading } from './tour';

/**
 * Where a number sits against tour for the club in hand: a bar centred on
 * tour with the match window in the middle and the a-bit-off band either
 * side, a marker for this shot, and the verdict in words so the colour is
 * never the only signal. Without a reading — no number, or no tour
 * reference for the club — it holds the space and draws nothing.
 */
export function TourBar({
  reading,
}: {
  reading: TourReading | null;
}): React.JSX.Element {
  if (reading === null) {
    return <div className="tour-bar none" aria-hidden="true" />;
  }
  const words = GRADE_WORDS[reading.grade][reading.direction];
  return (
    <div className={`tour-bar ${reading.grade}`} title={reading.title}>
      <div className="tour-track">
        <span
          className="tour-band near"
          style={{
            left: `${(0.5 - BAR_NEAR) * 100}%`,
            right: `${(0.5 - BAR_NEAR) * 100}%`,
          }}
        />
        <span
          className="tour-band match"
          style={{
            left: `${(0.5 - BAR_MATCH) * 100}%`,
            right: `${(0.5 - BAR_MATCH) * 100}%`,
          }}
        />
        <span className="tour-centre" />
        <span
          className="tour-marker"
          style={{ left: `${reading.position * 100}%` }}
        />
      </div>
      <div className="tour-words">
        <span className="tour-verdict">{words}</span>
        <span className="tour-ref">{reading.caption}</span>
      </div>
    </div>
  );
}
