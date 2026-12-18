import { RecapsPayload, RecapWire } from '../shared/protocol';

type RecapIssue = RecapWire['verdict']['issues'][number];

const SEVERITY_CLASS: Record<RecapIssue['severity'], string> = {
  high: 'bad',
  medium: 'warn',
  low: 'dim',
};

/**
 * The coach writes prose, not a blob: blank lines are paragraph breaks and are
 * rendered as such. Single newlines inside a paragraph are left in the text and
 * survive via `white-space: pre-line`, because the coach uses them for lists
 * and this has no business guessing which ones were meant to be structural.
 */
function paragraphs(narrative: string): string[] {
  return narrative
    .split(/\n[ \t]*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== '');
}

const recapDate = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

/**
 * One recap, verdict first. The headline leads because it is the coach's own
 * one-line answer; the prose is the argument for it. Empty verdict sections are
 * dropped rather than shown as bare headings — a recap with no drills should
 * read as a recap with no drills, not as a broken panel.
 */
function Recap({
  recap,
  earlier,
}: {
  recap: RecapWire;
  earlier: number;
}): React.JSX.Element {
  const { verdict } = recap;
  return (
    <>
      <div className="recap-headline">{verdict.headline}</div>

      <div className="recap-prose">
        {paragraphs(recap.narrative).map((block, index) => (
          <p key={index}>{block}</p>
        ))}
      </div>

      {verdict.issues.length > 0 && (
        <>
          <h3>Issues</h3>
          <ul className="list">
            {verdict.issues.map((issue, index) => (
              <li key={index}>
                <div className="row">
                  <span className={`tag ${SEVERITY_CLASS[issue.severity]}`}>
                    {issue.severity}
                  </span>
                  <span className="accent">{issue.area}</span>
                </div>
                <div>{issue.why}</div>
                <div className="dim">{issue.evidence}</div>
              </li>
            ))}
          </ul>
        </>
      )}

      {verdict.strengths.length > 0 && (
        <>
          <h3>Strengths</h3>
          <ul className="list">
            {verdict.strengths.map((strength, index) => (
              <li key={index}>
                <span className="good">{strength.area}</span>
                <div className="dim">{strength.evidence}</div>
              </li>
            ))}
          </ul>
        </>
      )}

      {verdict.drills.length > 0 && (
        <>
          <h3>Drills</h3>
          <ul className="list">
            {verdict.drills.map((drill, index) => (
              <li key={index}>
                <span className="accent">
                  {recap.drill_names[drill.name] ?? drill.name}
                </span>{' '}
                — {drill.goal}
              </li>
            ))}
          </ul>
        </>
      )}

      {verdict.caveats.length > 0 && (
        <>
          <h3>Caveats</h3>
          <ul className="list">
            {verdict.caveats.map((caveat, index) => (
              <li key={index} className="dim">
                {caveat}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="recap-footer dim">
        <div>
          Session {recapDate(recap.session_started_at_ms)} · written by{' '}
          {recap.model}
        </div>
        {earlier > 0 && (
          <div>
            +{earlier} earlier recap{earlier === 1 ? '' : 's'}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * What the coach said about the last session. Only the latest recap is shown
 * — earlier ones are a count, not a browser.
 */
export function CoachPanel({
  payload,
}: {
  payload: RecapsPayload;
}): React.JSX.Element {
  // Newest first regardless of how the endpoint happened to order them, so
  // "latest" is decided here rather than assumed off the wire.
  const ordered = [...payload.recaps].sort(
    (a, b) => b.created_at_ms - a.created_at_ms,
  );
  const latest = ordered[0];

  return (
    <section className="card">
      <h2>Coach</h2>
      {payload.status === 'running' ? (
        <span className="row">
          <span className="dot pulse" /> Writing today&rsquo;s recap…
        </span>
      ) : payload.status === 'error' ? (
        <div className="bad">
          The recap failed to generate — your session and shots are saved, only
          the write-up is missing.
          {payload.error !== null && <div className="dim">{payload.error}</div>}
        </div>
      ) : latest === undefined ? (
        <span className="dim">
          No recap yet. It comes once you end the practice day (an API key must be set).
        </span>
      ) : (
        <Recap recap={latest} earlier={ordered.length - 1} />
      )}
    </section>
  );
}
