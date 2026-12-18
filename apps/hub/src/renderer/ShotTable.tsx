import { useEffect, useRef } from 'react';

import type { Clip, ClipView, Club, ImpactFrames } from '@golf/types';

import { ShotRowDto } from '../shared/protocol';
import { clubColor } from './clubs';
import {
  deg,
  fmt,
  M_TO_YD,
  MS_TO_MPH,
  rpm,
  smash,
  STRIKE_GUESS_LABEL,
  strike,
} from './format';
import { LeanValue } from './LeanValue';

export const VIEW_LABEL: Record<ClipView, string> = {
  down_the_line: 'DTL',
  face_on: 'FO',
};

export interface CaptureProps {
  clipsByShot: Map<string, Clip[]>;
  framesByShot: Map<string, ImpactFrames[]>;
  openClipId: string | null;
  openFramesId: string | null;
  onOpenClip(clipId: string): void;
  onOpenFrames(setId: string): void;
}

/**
 * Every shot of the session, newest first. Clicking a row makes it the shot
 * the plots and readout show; the capture buttons open that shot's frames or
 * clips in the Impact view.
 */
export function ShotTable({
  shots,
  clubs,
  numbers,
  focusId,
  onSelect,
  capture,
}: {
  shots: ShotRowDto[];
  clubs: Club[];
  numbers: Map<string, number>;
  focusId: string | null;
  onSelect(shotId: string): void;
  capture: CaptureProps;
}): React.JSX.Element {
  const focusRow = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    focusRow.current?.scrollIntoView({ block: 'nearest' });
  }, [focusId]);

  if (shots.length === 0) {
    return <div className="dim pad">No shots yet — hit one.</div>;
  }
  return (
    <table className="shot-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Club</th>
          <th>Intent</th>
          <th>Ball mph</th>
          <th>Smash</th>
          <th title="launch angle °">Launch</th>
          <th title="backspin rpm">Spin</th>
          <th>Carry yd</th>
          <th>Total yd</th>
          <th>Side yd</th>
          <th>Curve yd</th>
          <th title="club path °, − = out-to-in">Path</th>
          <th title="face angle at impact °, needs stickers">Face</th>
          <th
            className="dim"
            title="face ESTIMATED from start line and path, not measured: good to a degree or two on a centred strike"
          >
            ~Face
          </th>
          <th title="face − path °: + fades, − draws">F2P</th>
          <th title="attack angle °, − = descending">AoA</th>
          <th title="dynamic loft °, needs stickers">Loft</th>
          <th title="strike location mm, horizontal / vertical, needs stickers">
            Strike
          </th>
          <th
            className="dim"
            title="strike GUESSED from ball flight: heel/toe when the spin clearly disagrees with ~Face (gear effect), otherwise blank. A side, never a distance."
          >
            ~Strike
          </th>
          <th>Wrist</th>
          <th>Capture</th>
        </tr>
      </thead>
      <tbody>
        {shots.map((shot) => (
          <tr
            key={shot.id}
            ref={shot.id === focusId ? focusRow : undefined}
            className={shot.id === focusId ? 'selected' : ''}
            onClick={() => onSelect(shot.id)}
          >
            <td className="dim">{numbers.get(shot.id)}</td>
            <td className={shot.discarded ? 'discarded' : ''}>
              <span
                className="swatch"
                style={{ background: clubColor(clubs, shot.clubId) }}
              />
              {shot.clubName}
            </td>
            <td>
              {shot.warmup ? <span className="dim">warmup</span> : shot.intent}
            </td>
            <td>{fmt(shot.ballSpeedMs, MS_TO_MPH)}</td>
            <td>{smash(shot.smashFactor)}</td>
            <td>{fmt(shot.launchAngleDeg)}</td>
            <td>{rpm(shot.backspinRpm)}</td>
            <td className="strong">{fmt(shot.carryM, M_TO_YD, 0)}</td>
            <td>{fmt(shot.totalM, M_TO_YD, 0)}</td>
            <td>
              <LeanValue value={shot.offlineM} scale={M_TO_YD} />
            </td>
            <td>
              <LeanValue value={shot.curveM} scale={M_TO_YD} />
            </td>
            <td>
              <LeanValue value={shot.clubPathDeg} arrows="diagonal" />
            </td>
            <td>
              <LeanValue value={shot.faceAngleDeg} arrows="diagonal" />
            </td>
            <td className="dim">
              <LeanValue value={shot.estFaceDeg} arrows="diagonal" />
            </td>
            <td>
              <LeanValue value={shot.faceToPathDeg} arrows="diagonal" />
            </td>
            <td>{deg(shot.attackAngleDeg)}</td>
            <td>{fmt(shot.dynamicLoftDeg)}</td>
            <td>{strike(shot.strikeHMm, shot.strikeVMm)}</td>
            <td className="dim">
              {STRIKE_GUESS_LABEL[shot.estStrike ?? 'centred']}
            </td>
            <td>{shot.hasWrist ? '✓' : ''}</td>
            <td onClick={(e) => e.stopPropagation()}>
              <div className="capture-buttons">
                {/* One button per view — the two-view station puts two clips on
                  the same swing, and they are not interchangeable. Empty
                  means no camera answered. */}
                {(capture.clipsByShot.get(shot.id) ?? []).map((clip) => (
                  <button
                    key={clip.id}
                    className={`chip${clip.id === capture.openClipId ? ' active' : ''}`}
                    onClick={() => capture.onOpenClip(clip.id)}
                  >
                    {VIEW_LABEL[clip.view]}
                  </button>
                ))}
                {(capture.framesByShot.get(shot.id) ?? []).map((set) => (
                  <button
                    key={set.id}
                    className={`chip${set.id === capture.openFramesId ? ' active' : ''}`}
                    onClick={() => capture.onOpenFrames(set.id)}
                  >
                    Impact
                  </button>
                ))}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
