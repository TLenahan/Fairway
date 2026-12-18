import {
  HubCommand,
  HubInsightsPayload,
  FocusWire,
  RecapsPayload,
  TrainingDayWire,
  WedgeGameWire,
} from '../shared/protocol';
import { CoachPanel } from './CoachPanel';
import { ExperimentCard } from './ExperimentCard';
import { FocusCard } from './FocusCard';
import { InsightsPanel } from './InsightsPanel';
import { WarmUpCard } from './WarmUpCard';

/** The between-sessions read: what the coach said, what the engine sees. */
export function InsightsView({
  insights,
  recaps,
  plan,
  wedgeGame,
  focus,
  send,
}: {
  insights: HubInsightsPayload | null;
  recaps: RecapsPayload | null;
  plan: TrainingDayWire | null;
  wedgeGame: WedgeGameWire | null;
  focus: FocusWire | null;
  send(command: HubCommand): void;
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
        {focus ? (
          <FocusCard
            focus={focus}
            full
            onChoose={(cueId) => send({ cmd: 'chooseCue', cueId })}
            onWrite={(text) => send({ cmd: 'writeCue', text })}
            onInHead={(sessionId, answer) =>
              send({ cmd: 'setCueInHead', sessionId, answer })
            }
          />
        ) : (
          <section className="card dim">
            No focus yet. After the 10-day baseline, the strokes ranking
            suggests one, and its proof steps show here.
          </section>
        )}
        <WarmUpCard plan={plan} />
        {wedgeGame && (
          <ExperimentCard
            game={wedgeGame}
            full
            onPredict={(prediction) =>
              send({ cmd: 'predictExperiment', prediction })
            }
            onClose={() => send({ cmd: 'closeExperiment' })}
          />
        )}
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
