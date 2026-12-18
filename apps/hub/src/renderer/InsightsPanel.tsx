import type {
  BucketStatusWire,
  FindingWire,
  InsightsWire,
} from '@golf/insights';

import { fmt, pct } from './format';
import {
  CERTIFICATION_WORDS,
  certificationClass,
  FAILURE_WORDS,
  METRIC_WORDS,
} from './insight-words';

const MAX_FINDINGS = 8;

/**
 * Counts, never scores: the engine's own numbers read back as "9 of 12", so a
 * finding stays falsifiable and nothing here looks like a grade.
 */
function FindingLine({ finding }: { finding: FindingWire }): React.JSX.Element {
  const { counts, practice_days_seen: days } = finding;
  return (
    <li>
      <span className="accent">
        {finding.club_name} · {finding.intent}
      </span>{' '}
      — {FAILURE_WORDS[finding.failure_mode]}: {METRIC_WORDS[finding.metric]}{' '}
      runs {finding.direction}{' '}
      <span className="dim">
        ({counts.bad_beyond_great_range} of {counts.bad} outside your great-shot
        range, {days} practice day{days === 1 ? '' : 's'})
      </span>
    </li>
  );
}

function Changepoint({
  verdict,
}: {
  verdict: BucketStatusWire['changepoint'];
}): React.JSX.Element {
  if (verdict === 'new-swing') {
    return <span className="warn">new swing — re-baseline</span>;
  }
  if (verdict === 'bad-day') return <span className="dim">rough session</span>;
  return <span className="dim">—</span>;
}

export function InsightsPanel({
  wire,
}: {
  wire: InsightsWire;
}): React.JSX.Element {
  // Most-supported first — the count of bad shots outside the great range is
  // the evidence, so it is also the ranking.
  const ranked = [...wire.findings].sort(
    (a, b) => b.counts.bad_beyond_great_range - a.counts.bad_beyond_great_range,
  );
  const shown = ranked.slice(0, MAX_FINDINGS);
  const hidden = ranked.length - shown.length;

  return (
    <section className="card">
      <h2>Insights</h2>
      {wire.findings.length === 0 && wire.buckets.length === 0 && (
        <span className="dim">
          No trends yet — the engine needs a few practice days per club.
        </span>
      )}

      {shown.length > 0 && (
        <ul className="list">
          {shown.map((finding) => (
            <FindingLine
              key={`${finding.club_id}:${finding.intent}:${finding.failure_mode}:${finding.metric}`}
              finding={finding}
            />
          ))}
          {hidden > 0 && <li className="dim">+{hidden} more</li>}
        </ul>
      )}

      {wire.buckets.length > 0 && (
        <table className="grid-table">
          <thead>
            <tr>
              <th>Club</th>
              <th>Intent</th>
              <th>Shots</th>
              <th>Great</th>
              <th>Certification</th>
              <th>Dispersion</th>
              <th>Trend</th>
            </tr>
          </thead>
          <tbody>
            {wire.buckets.map((bucket) => (
              <tr key={`${bucket.club_id}:${bucket.intent}`}>
                <td>{bucket.club_name}</td>
                <td>{bucket.intent}</td>
                <td>{bucket.n_total}</td>
                <td>{pct(bucket.great_rate)}</td>
                <td className={certificationClass(bucket.certification)}>
                  {CERTIFICATION_WORDS[bucket.certification]}
                </td>
                <td>{fmt(bucket.dispersion_index, 1, 2)}</td>
                <td>
                  <Changepoint verdict={bucket.changepoint} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
