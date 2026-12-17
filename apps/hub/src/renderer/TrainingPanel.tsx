import type { Club } from '@golf/types';
import type { TrainingBlockWire } from '@golf/program';

import { blockTargets, toleranceWords } from './insight-words';

/**
 * The window size, not a progress bar: nothing on the wire says how many
 * qualifying shots have landed in the bucket since issue, and the live
 * snapshot only holds the current session — counting from it would report a
 * number the loop is not actually judging. When the runner has already
 * written a note on an active block, that note is its own progress line and
 * is shown verbatim underneath.
 */
function ActiveBlock({
  block,
  bucket,
}: {
  block: TrainingBlockWire;
  bucket: string;
}): React.JSX.Element {
  const band = toleranceWords(block.tolerance);
  return (
    <li>
      <div className="row">
        <span className="accent">{block.drill_name}</span>
        <span className="dim">{bucket}</span>
        <span className="dim push">
          re-measure after {block.remeasure_shots} shots
        </span>
      </div>
      <div>
        {blockTargets(block)}
        {band !== null && <span className="dim"> · {band}</span>}
      </div>
      {block.protocol !== '' && (
        <div className="protocol dim">{block.protocol}</div>
      )}
      {block.resolution_note !== null && (
        <div className="dim">{block.resolution_note}</div>
      )}
    </li>
  );
}

function ResolvedBlock({
  block,
  bucket,
}: {
  block: TrainingBlockWire;
  bucket: string;
}): React.JSX.Element {
  const graduated = block.status === 'graduated';
  return (
    <li className="resolved">
      <div className="row">
        <span>{block.drill_name}</span>
        <span className="dim">{bucket}</span>
        <span className={`push ${graduated ? 'good' : 'warn'}`}>
          {graduated ? 'graduated' : 'escalated'}
        </span>
      </div>
      {block.resolution_note !== null && (
        <div className="dim">{block.resolution_note}</div>
      )}
    </li>
  );
}

/** Active blocks, oldest first — the one nearest its re-measure has news next. */
export const activeBlocks = (
  blocks: TrainingBlockWire[],
): TrainingBlockWire[] =>
  blocks
    .filter((block) => block.status === 'active')
    .sort((a, b) => a.started_at_ms - b.started_at_ms);

/**
 * The prescription loop made visible: what is being trained now, and what the
 * loop already judged. `abandoned` blocks are deliberately absent — a
 * superseded block is history, not training.
 */
export function TrainingPanel({
  blocks,
  clubs,
}: {
  blocks: TrainingBlockWire[];
  clubs: Club[];
}): React.JSX.Element | null {
  // The wire carries club_id only; the snapshot is the one place club names
  // live, so the bucket is named from there rather than duplicated onto it.
  const clubName = new Map(clubs.map((club) => [club.id, club.name]));
  const bucketOf = (block: TrainingBlockWire): string =>
    block.club_id === null || block.intent === null
      ? 'program work'
      : `${clubName.get(block.club_id) ?? 'Unknown'} · ${block.intent}`;

  const active = activeBlocks(blocks);
  // Most recently judged first; a block missing resolvedAt falls back to when
  // it was issued so the ordering never collapses.
  const resolved = blocks
    .filter(
      (block) => block.status === 'graduated' || block.status === 'escalated',
    )
    .sort(
      (a, b) =>
        (b.resolved_at_ms ?? b.started_at_ms) -
        (a.resolved_at_ms ?? a.started_at_ms),
    );

  if (active.length === 0 && resolved.length === 0) return null;

  return (
    <section className="card">
      <h2>Training</h2>
      {active.length === 0 ? (
        <span className="dim">
          No active blocks — nothing prescribed right now.
        </span>
      ) : (
        <ul className="list">
          {active.map((block) => (
            <ActiveBlock
              key={block.id}
              block={block}
              bucket={bucketOf(block)}
            />
          ))}
        </ul>
      )}

      {resolved.length > 0 && (
        <>
          <h3>Resolved</h3>
          <ul className="list">
            {resolved.map((block) => (
              <ResolvedBlock
                key={block.id}
                block={block}
                bucket={bucketOf(block)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
