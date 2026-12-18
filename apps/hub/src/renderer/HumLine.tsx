import { useEffect, useRef, useState } from 'react';

import type { HumWire } from '../shared/protocol';
import { HumPhrases, playHum, syllables } from './hum';

/**
 * A rung's phrase, its syllables lit in time as the hum plays. It plays
 * when the wrist sensor arms at address (you're still, ready to swing), and
 * on a tap, to hear the pace first.
 */
export function HumLine({
  hum,
  phrases,
  armed,
}: {
  hum: HumWire;
  phrases: HumPhrases;
  armed: boolean;
}): React.JSX.Element {
  const [lit, setLit] = useState<number | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const words = syllables(phrases[hum.rung]);

  const play = (): void => {
    stop.current?.();
    stop.current = playHum(hum, setLit);
  };

  // armed at address: the hum's go. Once per arming; already armed when it
  // first shows counts as an arming too.
  const wasArmed = useRef(false);
  useEffect(() => {
    if (armed && !wasArmed.current) play();
    wasArmed.current = armed;
  });
  useEffect(() => () => stop.current?.(), []);

  return (
    <span className="hum">
      <span className="hum-words">
        {words.map((w, i) => (
          <span key={i} className={lit === i ? 'lit' : ''}>
            {w}
          </span>
        ))}
      </span>
      <button className="compact" onClick={play}>
        Hear it
      </button>
      <span className="dim">starts as you settle: hum it over the ball</span>
    </span>
  );
}
