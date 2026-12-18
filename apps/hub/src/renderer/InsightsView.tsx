import { HubInsightsPayload, RecapsPayload } from '../shared/protocol';
import { CoachPanel } from './CoachPanel';
import { InsightsPanel } from './InsightsPanel';

/** The between-sessions read: what the coach said, what the engine sees. */
export function InsightsView({
  insights,
  recaps,
}: {
  insights: HubInsightsPayload | null;
  recaps: RecapsPayload | null;
}): React.JSX.Element {
  return (
    <div className="insights-view">
      <div className="column">
        {recaps ? (
          <CoachPanel payload={recaps} />
        ) : (
          <section className="card dim">
            Loading the coach&rsquo;s recap…
          </section>
        )}
      </div>
      <div className="column">
        {insights ? (
          <InsightsPanel wire={insights} />
        ) : (
          <section className="card dim">Loading insights…</section>
        )}
      </div>
    </div>
  );
}
