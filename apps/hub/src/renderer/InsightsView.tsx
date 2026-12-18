import {
  HubInsightsPayload,
  RecapsPayload,
  TrainingDayWire,
} from '../shared/protocol';
import { CoachPanel } from './CoachPanel';
import { InsightsPanel } from './InsightsPanel';
import { WarmUpCard } from './WarmUpCard';

/** The between-sessions read: what the coach said, what the engine sees. */
export function InsightsView({
  insights,
  recaps,
  plan,
}: {
  insights: HubInsightsPayload | null;
  recaps: RecapsPayload | null;
  plan: TrainingDayWire | null;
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
        <WarmUpCard plan={plan} />
      </div>
      <div className="column">
        {insights?.held ? (
          <section className="card dim">
            Insights wait for the end of today&rsquo;s practice. End the day
            after your last visit to see them.
          </section>
        ) : insights ? (
          <InsightsPanel wire={insights.insights} />
        ) : (
          <section className="card dim">Loading insights…</section>
        )}
      </div>
    </div>
  );
}
