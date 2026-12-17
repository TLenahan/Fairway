import {
  BAR_MATCH,
  BAR_NEAR,
  GRADE_WORDS,
  readTour,
  TourMetric,
  TourRow,
} from './tour';

/** How each tour reference is written: the same precision as its tile. */
const TOUR_DIGITS: Record<TourMetric, number> = {
  ballSpeedMph: 0,
  clubSpeedMph: 0,
  smash: 2,
  launchDeg: 1,
  spinRpm: 0,
  attackDeg: 1,
  heightYd: 0,
  descentDeg: 0,
  carryYd: 0,
};

/**
 * Where a number sits against the tour average for the club in hand: a bar
 * centred on tour with the match window in the middle and the a-bit-off band
 * either side, a marker for this shot, and the verdict in words so the colour
 * is never the only signal. Draws nothing for a club tour publishes no
 * numbers for.
 */
export function TourBar({
  metric,
  value,
  tour,
}: {
  metric: TourMetric;
  value: number | null;
  tour: TourRow | null;
}): React.JSX.Element | null {
  const reading = readTour(metric, value, tour);
  if (reading === null || tour === null) {
    return <div className="tour-bar none" aria-hidden="true" />;
  }
  const words = GRADE_WORDS[reading.grade][reading.direction];
  const reference = reading.tour.toFixed(TOUR_DIGITS[metric]);
  return (
    <div
      className={`tour-bar ${reading.grade}`}
      title={`Tour ${tour.label} average ${reference}, carry and height adjusted for altitude. This shot: ${words}.`}
    >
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
        <span className="tour-ref">tour {reference}</span>
      </div>
    </div>
  );
}
