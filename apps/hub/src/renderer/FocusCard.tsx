import { useState } from 'react';

import type { CueInHead, TargetFrom } from '@golf/types';

import { FocusWire } from '../shared/protocol';

const pct = (x: number): number => Math.round(x * 100);

const one = (x: number): string => (Math.round(x * 10) / 10).toFixed(1);

/** What set the target, said on the card (§12). */
const TARGET_FROM: Record<TargetFrom, string> = {
  'good-balls': ', where it sits on your good balls',
  coach: ', your coach’s amount: your call, not your data',
  rebuild: ', two spreads for your coach’s rebuild: your call, not your data',
  'half-spread': ', half a spread your coach’s way: your call, not your data',
};

const IN_HEAD: { value: CueInHead; label: string }[] = [
  { value: 'other', label: 'Something else' },
  { value: 'nothing', label: 'Nothing' },
];

/** What the focus needs from you now: a cue to pick or write. */
function NeedPrompt({
  focus,
  onChoose,
  onWrite,
}: {
  focus: FocusWire;
  onChoose(cueId: string): void;
  onWrite(text: string): void;
}): React.JSX.Element | null {
  const [text, setText] = useState('');
  const need = focus.need;
  if (!need) return null;
  if (need.kind === 'choose-cue') {
    return (
      <div className="focus-need">
        <p>
          The cue pick couldn&rsquo;t tell your two cues apart. Pick the one to
          keep; it starts tomorrow.
        </p>
        <div className="segmented small">
          {focus.cues
            .filter((c) => c.role === 'pick')
            .map((c) => (
              <button key={c.id} onClick={() => onChoose(c.id)}>
                {c.text}
              </button>
            ))}
        </div>
      </div>
    );
  }
  return (
    <div className="focus-need">
      <p>
        {need.kind === 'tone-down'
          ? 'Your cued balls went more than a spread past the target. Write a toned-down cue.'
          : need.more
            ? 'Step 1 failed: the cued balls fell short of halfway. Write a new cue that asks for more than feels right.'
            : 'Step 1 failed with this cue. Write a new one.'}{' '}
        Short, hummable, a feel. It starts tomorrow.
      </p>
      <form
        className="focus-cue-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() === '') return;
          onWrite(text);
          setText('');
        }}
      >
        <input
          value={text}
          maxLength={60}
          placeholder="Your cue"
          onChange={(e) => setText(e.target.value)}
        />
        <button className="primary" type="submit">
          Save cue
        </button>
      </form>
    </div>
  );
}

/**
 * The focus (training design §2, §3, §5): the move and its target, the cue,
 * the proof steps and how fast it is coming. `full` is the Insights card;
 * the Live card shows only what needs you: the after-visit tap and a cue to
 * pick or write.
 */
export function FocusCard({
  focus,
  full,
  onChoose,
  onWrite,
  onInHead,
}: {
  focus: FocusWire;
  full: boolean;
  onChoose(cueId: string): void;
  onWrite(text: string): void;
  onInHead(sessionId: string, answer: CueInHead): void;
}): React.JSX.Element | null {
  const tap = focus.afterVisit;
  const need = (
    <NeedPrompt focus={focus} onChoose={onChoose} onWrite={onWrite} />
  );
  if (!full) {
    if (!tap && !focus.need) return null;
    return (
      <section className="card focus live">
        {tap && (
          <div className="focus-tap">
            <span>What was in your head on that visit?</span>
            <div className="segmented small">
              <button onClick={() => onInHead(tap.sessionId, 'cue')}>
                {tap.cueText ? `The cue: ${tap.cueText}` : 'The cue'}
              </button>
              {IN_HEAD.map(({ value, label }) => (
                <button
                  key={value}
                  onClick={() => onInHead(tap.sessionId, value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {need}
      </section>
    );
  }

  const u = focus.unit;
  const pickCues = focus.cues.filter((c) => c.role === 'pick');
  const pickBalls = (id: string): number =>
    focus.pick.counted.find((c) => c.cueId === id)?.balls ?? 0;
  return (
    <section className="card focus">
      <h2>
        Focus: {focus.clubName} {focus.moveLabel.toLowerCase()}
      </h2>
      <p>
        From {one(focus.baseline)}
        {u} to {one(focus.target)}
        {u}
        {TARGET_FROM[focus.targetFrom]}. Your spread is {one(focus.spread)}
        {u}, so that is {one(focus.agreed)} spreads
        {focus.bigChange ? ': it runs as a big change.' : '.'}
        {focus.waiting
          ? ` Starts tomorrow: the cue pick runs on its first two days.`
          : ` Day ${focus.day}.`}
      </p>

      {focus.workCue ? (
        <p>
          <strong>Cue:</strong> {focus.workCue.text}
          {focus.nextCue && (
            <span className="dim"> · from tomorrow: {focus.nextCue}</span>
          )}
        </p>
      ) : (
        <p>
          <strong>Cue pick:</strong>{' '}
          {pickCues
            .map((c) => `“${c.text}” ${pickBalls(c.id)} of 12`)
            .join(' · ')}
          {focus.pick.status === 'your-choice' &&
            !focus.nextCue &&
            ` · too close to call (${pct(Math.max(focus.pick.chance ?? 0, 1 - (focus.pick.chance ?? 0)))}%)`}
          {focus.nextCue && ` · “${focus.nextCue}” from tomorrow`}
        </p>
      )}
      {need}

      <ol className="focus-steps">
        <li>
          <strong>With the cue?</strong>{' '}
          {focus.step1.status === 'passed'
            ? 'Passed.'
            : focus.step1.status === 'running'
              ? `${focus.step1.counted} of ${focus.step1.of} cued balls.`
              : 'Starts the day after the cue is picked.'}
          {focus.step1.blocks.map((b) => (
            <span key={`${b.day}-${b.cueText}`} className="dim">
              {' '}
              “{b.cueText}”: {b.pastHalfway} of 24 past halfway, {b.status}
              {b.tooFar ? ', too far' : ''}.
            </span>
          ))}
        </li>
        <li>
          <strong>Without it, the same day?</strong>{' '}
          {focus.step2.status === 'passed'
            ? 'Passed.'
            : focus.step2.status === 'running'
              ? `${focus.step2.counted} of ${focus.step2.of} first balls.`
              : 'Waits for step 1.'}
          {focus.step2.blocks.map((b) => (
            <span key={b.day} className="dim">
              {' '}
              Average {one(b.average)}
              {u}, {b.status}.
            </span>
          ))}
        </li>
        <li>
          <strong>The next morning?</strong>{' '}
          {focus.step3.status === 'passed'
            ? 'Passed: the change is confirmed.'
            : focus.step3.chance !== null
              ? `Last look: ${pct(focus.step3.chance)}% sure half the change is there.`
              : `${focus.step3.mornings} of ${focus.step3.window} mornings for the first look.`}
          {focus.step3.nextLook !== null && (
            <span className="dim">
              {' '}
              Looked at once a week: next on day {focus.step3.nextLook}.
            </span>
          )}
        </li>
      </ol>

      <p className="dim">
        80% sure you get halfway in {focus.learning.halfway[0]} to{' '}
        {focus.learning.halfway[1]} practice days. About{' '}
        {pct(focus.learning.shareNext10)}% of the change is expected in the next
        10. So far the estimate puts you about{' '}
        {one(Math.abs(focus.learning.changeSoFar))}
        {u} {focus.learning.towardTarget ? 'toward the target' : 'away from it'}{' '}
        so far.
      </p>
    </section>
  );
}
