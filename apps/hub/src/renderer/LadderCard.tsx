import { useEffect, useRef, useState } from 'react';

import type { DrillRung, DrillRungPlan } from '@golf/types';

import type { DrillWire, HubCommand } from '../shared/protocol';
import { M_TO_YD } from './format';
import { HumLine } from './HumLine';
import {
  HumPhrases,
  phraseFits,
  playOutcome,
  savePhrases,
  syllablesFor,
} from './hum';

const RUNGS: DrillRung[] = ['full', 'mid', 'low'];
const RUNG_NAME: Record<DrillRung, string> = {
  full: 'Full',
  mid: 'Mid',
  low: 'Low',
};

const yd = (m: number): number => Math.round(m * M_TO_YD);

const STATUS: Record<DrillRungPlan['status'], string> = {
  collecting: 'swing full swings',
  needsFulls: 'after the full swings',
  calibrating: 'learning the angle',
  ready: 'ready',
};

/**
 * The wedge ladder (training design §12): nine stock swings, three wedges
 * by three lengths, in the free visit. Each rung's carry and lead-wrist
 * angle come from your own swings, never assumed; its hum plays when you
 * settle at address, and each swing gets an instant sound.
 */
export function LadderCard({
  drill,
  armed,
  wrist,
  phrases,
  onPhrases,
  send,
}: {
  drill: DrillWire | null;
  armed: boolean;
  /** the wrist sensor is connected: the ladder judges its swings */
  wrist: boolean;
  phrases: HumPhrases;
  onPhrases(phrases: HumPhrases): void;
  send(command: HubCommand): void;
}): React.JSX.Element {
  const [editing, setEditing] = useState(false);

  // each judged swing's sound, once
  const heard = useRef<number | null>(drill?.lastRep?.at ?? null);
  useEffect(() => {
    const rep = drill?.lastRep;
    if (!rep || rep.at === heard.current) return;
    heard.current = rep.at;
    // while a rung is still learning its angle there's nothing to confirm
    if (rep.outcome !== 'calibrating') playOutcome(rep.outcome);
  });

  if (!drill) {
    return (
      <section className="card ladder">
        <button
          className="primary"
          disabled={!wrist}
          onClick={() => send({ cmd: 'startDrill' })}
        >
          Wedge ladder
        </button>{' '}
        <span className="dim">
          {wrist
            ? 'Nine stock swings: three wedges, three lengths.'
            : 'Connect the wrist sensor first: the ladder reads your wrist at the top.'}
        </span>
      </section>
    );
  }

  const active = drill.active;
  const activeWedge = drill.wedges.find((w) => w.clubId === active?.clubId);
  const activeRung = activeWedge?.rungs.find((r) => r.rung === active?.rung);
  const rep = drill.lastRep;

  return (
    <section className="card ladder">
      <div className="ladder-head">
        <h2>Wedge ladder</h2>
        <button className="compact" onClick={() => setEditing(!editing)}>
          Words
        </button>
        <button className="compact" onClick={() => send({ cmd: 'endDrill' })}>
          End ladder
        </button>
      </div>
      {editing && <PhraseEditor phrases={phrases} onSave={onPhrases} />}
      <table className="ladder-grid">
        <thead>
          <tr>
            <th />
            {RUNGS.map((r) => (
              <th key={r}>{RUNG_NAME[r]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {drill.wedges.map((w) => (
            <tr key={w.clubId}>
              <th>{w.clubName}</th>
              {RUNGS.map((rung) => {
                const plan = w.rungs.find((x) => x.rung === rung);
                const chosen =
                  active?.clubId === w.clubId && active.rung === rung;
                return (
                  <td key={rung}>
                    <button
                      className={chosen ? 'rung chosen' : 'rung'}
                      onClick={() =>
                        send({ cmd: 'selectDrillRung', clubId: w.clubId, rung })
                      }
                    >
                      <strong>
                        {plan?.targetCarryM != null
                          ? `${yd(plan.targetCarryM)} yd`
                          : '—'}
                      </strong>
                      <span>
                        {plan?.targetAngleDeg != null
                          ? `${Math.round(plan.targetAngleDeg)}°`
                          : plan
                            ? STATUS[plan.status]
                            : ''}
                      </span>
                      <span className="dim">
                        {plan?.repCount ?? 0} reps
                        {plan?.carry && plan.carry.n > 1
                          ? ` · ±${yd(plan.carry.sdM)} yd`
                          : ''}
                      </span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {activeWedge && activeRung ? (
        <div className="ladder-now">
          <strong>
            {activeWedge.clubName} {RUNG_NAME[activeRung.rung].toLowerCase()}
            {activeRung.targetCarryM !== null &&
              ` to ${yd(activeRung.targetCarryM)} yd`}
          </strong>
          <span>
            {activeRung.targetAngleDeg !== null
              ? `lead wrist ${Math.round(activeRung.targetAngleDeg)}° at the top (±${Math.round(activeRung.toleranceDeg)}°)`
              : `${STATUS[activeRung.status]}: chase the carry`}
          </span>
          {activeRung.cue && (
            <HumLine
              hum={{ rung: activeRung.rung, ...activeRung.cue }}
              phrases={phrases}
              armed={armed}
            />
          )}
        </div>
      ) : (
        <p className="dim">Pick a rung to swing at.</p>
      )}
      {rep && rep.clubId === active?.clubId && rep.rung === active.rung && (
        <p className={`ladder-rep ${rep.outcome}`}>
          {rep.outcome === 'match'
            ? `On it: ${Math.round(rep.topAngleDeg)}°`
            : rep.outcome === 'calibrating'
              ? `${Math.round(rep.topAngleDeg)}° at the top: learning`
              : `${Math.round(rep.topAngleDeg)}°, ${Math.abs(Math.round(rep.deltaDeg ?? 0))}° ${rep.outcome === 'over' ? 'too far' : 'short'}`}
        </p>
      )}
    </section>
  );
}

/** The words for each swing length: a syllable per beat, and one for impact. */
function PhraseEditor({
  phrases,
  onSave,
}: {
  phrases: HumPhrases;
  onSave(phrases: HumPhrases): void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(phrases);
  const fits = RUNGS.every((r) => phraseFits(draft[r], r));
  return (
    <div className="ladder-words">
      <p className="dim">
        A phrase per swing, sung or said in your head: a syllable on each
        backswing beat and the last on impact. Split syllables with hyphens.
      </p>
      {RUNGS.map((rung) => (
        <label key={rung}>
          {RUNG_NAME[rung]} ({syllablesFor(rung)} syllables){' '}
          <input
            value={draft[rung]}
            onChange={(e) => setDraft({ ...draft, [rung]: e.target.value })}
          />
          {!phraseFits(draft[rung], rung) && (
            <span className="warn"> needs {syllablesFor(rung)}</span>
          )}
        </label>
      ))}
      <button
        className="compact"
        disabled={!fits}
        onClick={() => {
          savePhrases(draft);
          onSave(draft);
        }}
      >
        Save
      </button>
    </div>
  );
}
