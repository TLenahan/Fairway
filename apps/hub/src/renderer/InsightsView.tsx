import type { Club } from '@golf/types';

import { HubInsightsPayload, RecapsPayload } from '../shared/protocol';
import { CoachPanel } from './CoachPanel';
import { InsightsPanel } from './InsightsPanel';
import { TrainingPanel } from './TrainingPanel';

/** The between-sessions read: what the coach said, what the engine sees. */
export function InsightsView({
  insights,
  recaps,
  clubs,
}: {
  insights: HubInsightsPayload | null;
  recaps: RecapsPayload | null;
  clubs: Club[];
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
        {insights && insights.blocks.length > 0 && (
          <TrainingPanel blocks={insights.blocks} clubs={clubs} />
        )}
        {insights ? (
          <InsightsPanel wire={insights} />
        ) : (
          <section className="card dim">Loading insights…</section>
        )}
      </div>
    </div>
  );
}
