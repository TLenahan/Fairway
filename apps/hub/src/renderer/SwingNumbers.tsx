import { useMemo } from 'react';
import type { Clip, SwingPose } from '@golf/types';
import { bodyMetrics } from './body-metrics';
import { shouldersToInches } from './golfer';

const inches = (widths: number): string =>
  `${Math.abs(shouldersToInches(widths)).toFixed(1)}″`;

/** Which way the head moved, said in words: + is toward the target. */
function sway(widths: number): string {
  if (Math.abs(shouldersToInches(widths)) < 0.5) return 'still';
  return `${inches(widths)} ${widths > 0 ? 'toward target' : 'away'}`;
}

/**
 * Tempo, turn and head movement read off the face-on tracking. Shown only
 * when the strike's sound placed impact (`fine`): every number is measured
 * from it.
 */
export function SwingNumbers({
  clip,
  pose,
}: {
  clip: Clip;
  pose: SwingPose;
}): React.JSX.Element | null {
  const shown = clip.view === 'face_on' && clip.sync === 'fine';
  const impactMs = shown ? clip.impactOffsetMs : null;
  const m = useMemo(
    () => (impactMs === null ? null : bodyMetrics(pose, impactMs)),
    [pose, impactMs],
  );
  if (!m) return null;
  const rows: [string, string][] = [];
  rows.push([
    'Tempo',
    `${m.tempo.ratio.toFixed(1)} : 1 (${m.tempo.backswingS.toFixed(2)}s / ${m.tempo.downswingS.toFixed(2)}s)`,
  ]);
  if (m.shoulderTurnDeg !== null)
    rows.push([
      'Shoulder turn',
      `${Math.round(m.shoulderTurnDeg)}°${m.shoulderTurnAtLeast ? ' or more' : ''}`,
    ]);
  if (m.hipTurnDeg !== null)
    rows.push(['Hip turn', `${Math.round(m.hipTurnDeg)}°`]);
  if (m.head) {
    rows.push(['Head at top', sway(m.head.swayAtTop)]);
    const drop = shouldersToInches(m.head.dropAtImpact);
    rows.push([
      'Head at impact',
      `${sway(m.head.swayAtImpact)}${Math.abs(drop) < 0.5 ? '' : `, ${inches(m.head.dropAtImpact)} ${drop > 0 ? 'lower' : 'higher'}`}`,
    ]);
  }
  return (
    <dl className="swing-numbers">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
