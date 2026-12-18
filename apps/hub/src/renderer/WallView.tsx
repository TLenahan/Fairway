import { useRef, useState } from 'react';

import type { Clip, ClipView } from '@golf/types';

import { ShotRowDto } from '../shared/protocol';
import { SWING_SPEEDS, SwingSync } from './clip-sync';
import { ClipPlayer, FrameViewer } from './ImpactView';
import { CaptureProps } from './ShotTable';
import { CapturedShot } from './use-captures';
import { useKeys } from './use-keys';
import {
  WALL_PANEL_LABEL,
  WallLayout,
  WallPanel,
  hiddenPanels,
  hidePanel,
  loadWallLayout,
  moveDivider,
  movePanel,
  saveWallLayout,
  showPanel,
  videoPair,
} from './wall-layout';

const clipFor = (entry: CapturedShot, view: ClipView): Clip | null =>
  entry.clips.find((clip) => clip.view === view) ?? null;

/**
 * The Live view with the swing video and impact frames beside it, for a wide
 * monitor (Tim, 2026-12-18). Every panel shows the shot the Live view shows:
 * the newest, or the one picked, and the videos play each new one on a loop.
 * Which panels show, their order and their widths are yours to change
 * (Layout), and kept in this browser. Before a session's first ball the
 * panels show the last shot from before, so a restart doesn't blank them.
 */
export function WallView({
  shots,
  numbers,
  focus,
  following,
  onSelect,
  live,
  capture,
  earlier,
  keys,
  standalone,
}: {
  shots: ShotRowDto[];
  numbers: Map<string, number>;
  /** the shot the Live view shows */
  focus: ShotRowDto | null;
  following: boolean;
  /** pick a shot; null goes back to the latest */
  onSelect(shotId: string | null): void;
  /** the Live view, readout and plots, for its panel */
  live: React.ReactNode;
  capture: CaptureProps;
  /** the newest shot with video from before, shown until there is a shot */
  earlier: CapturedShot | null;
  /** off while an overlay owns the keyboard */
  keys: boolean;
  /** the whole window, opened at /#wall for a second monitor */
  standalone: boolean;
}): React.JSX.Element {
  const [layout, setLayout] = useState<WallLayout>(loadWallLayout);
  const [editing, setEditing] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  /** Both swing videos on the same moment of the swing, lined up on impact. */
  const [sync] = useState(() => new SwingSync());
  const [speed, setSpeed] = useState<number>(1);
  const changeSpeed = (rate: number): void => {
    setSpeed(rate);
    sync.setSpeed(rate);
  };

  const change = (next: WallLayout): void => {
    setLayout(next);
    saveWallLayout(next);
  };

  const capturedOf = (shot: ShotRowDto): CapturedShot => ({
    sets: capture.framesByShot.get(shot.id) ?? [],
    clips: capture.clipsByShot.get(shot.id) ?? [],
  });
  const current = focus ? capturedOf(focus) : earlier;

  useKeys(
    (event) => {
      switch (event.key) {
        case 'ArrowLeft':
        case ',':
          sync.step(-1);
          return true;
        case 'ArrowRight':
        case '.':
          sync.step(1);
          return true;
        case ' ':
        case 'k':
          sync.playPause();
          return true;
        case 'i':
          sync.toImpact();
          return true;
        default:
          return false;
      }
    },
    keys && !editing && current !== null && current.clips.length > 0,
  );

  /** Drags the divider after slot `index`, measured against the row's width. */
  const startDrag = (
    index: number,
    event: React.PointerEvent<HTMLDivElement>,
  ): void => {
    const width = row.current?.clientWidth ?? 0;
    if (width <= 0) return;
    const startX = event.clientX;
    const from = layout;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    let latest = from;
    const onMove = (move: PointerEvent): void => {
      latest = moveDivider(from, index, (move.clientX - startX) / width);
      setLayout(latest);
    };
    const onUp = (): void => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      saveWallLayout(latest);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const panelBody = (panel: WallPanel): React.JSX.Element => {
    if (panel === 'live') return <div className="wall-live">{live}</div>;
    if (!current) return <div className="dim pad">No shot yet.</div>;
    switch (panel) {
      case 'down_the_line':
      case 'face_on': {
        const clip = clipFor(current, panel);
        return clip ? (
          <ClipPlayer key={clip.id} clip={clip} autoPlay sync={sync} compact />
        ) : (
          <div className="dim pad">
            No {WALL_PANEL_LABEL[panel].toLowerCase()} for this shot.
          </div>
        );
      }
      case 'impact': {
        const set = current.sets[0];
        return set ? (
          // Its own scrubber; the arrow keys go to the swing videos when there are any.
          <FrameViewer
            key={set.id}
            set={set}
            keys={keys && !editing && current.clips.length === 0}
            autoPlay
            compact
          />
        ) : (
          <div className="dim pad">No impact frames for this shot.</div>
        );
      }
    }
  };

  const hidden = hiddenPanels(layout);

  return (
    <div className="wall-view">
      <header className="wall-head">
        <select
          value={focus?.id ?? ''}
          onChange={(event) => {
            const id = event.target.value;
            onSelect(id === shots[0]?.id ? null : id);
          }}
          disabled={shots.length === 0}
        >
          {shots.map((shot) => {
            const { sets, clips } = capturedOf(shot);
            return (
              <option key={shot.id} value={shot.id}>
                Shot {numbers.get(shot.id)} · {shot.clubName}
                {sets.length + clips.length > 0 ? ' · video' : ''}
              </option>
            );
          })}
        </select>
        {!focus && earlier ? (
          <span className="dim">
            Last shot from before · new shots replace it
          </span>
        ) : following ? (
          <span className="dim">Following the latest shot</span>
        ) : (
          <button onClick={() => onSelect(null)}>Back to latest</button>
        )}
        <span className="spacer" />
        <a href="/#label" target="_blank" rel="noreferrer">
          Label the club
        </a>
        {!standalone && (
          <a href="/#wall" target="_blank" rel="noreferrer">
            Open in its own window
          </a>
        )}
        {editing &&
          hidden.map((panel) => (
            <button
              key={panel}
              onClick={() => change(showPanel(layout, panel))}
            >
              + {WALL_PANEL_LABEL[panel]}
            </button>
          ))}
        <button
          className={editing ? 'active' : ''}
          onClick={() => setEditing((e) => !e)}
        >
          {editing ? 'Done' : 'Layout'}
        </button>
      </header>

      <div className="wall-row" ref={row}>
        {layout.slots.map((slot, index) => (
          <div
            key={slot.panel}
            className="wall-slot"
            style={{ flexGrow: slot.share }}
          >
            <section className="wall-panel card">
              {editing && (
                <div className="wall-panel-edit">
                  <button
                    className="icon-button"
                    title="Move left"
                    disabled={index === 0}
                    onClick={() => change(movePanel(layout, slot.panel, -1))}
                  >
                    ◀
                  </button>
                  <strong>{WALL_PANEL_LABEL[slot.panel]}</strong>
                  <button
                    className="icon-button"
                    title="Move right"
                    disabled={index === layout.slots.length - 1}
                    onClick={() => change(movePanel(layout, slot.panel, 1))}
                  >
                    ▶
                  </button>
                  <button
                    className="icon-button"
                    title="Hide"
                    disabled={layout.slots.length === 1}
                    onClick={() => change(hidePanel(layout, slot.panel))}
                  >
                    ✕
                  </button>
                </div>
              )}
              <div className="wall-panel-body">{panelBody(slot.panel)}</div>
            </section>
            {current &&
            current.clips.length > 0 &&
            videoPair(slot.panel, layout.slots[index + 1]?.panel) ? (
              // The two swing videos share one set of controls, between them.
              <div className="wall-video-controls">
                <button
                  onClick={() => sync.playPause()}
                  title="Play / pause (Space)"
                >
                  ▶❚❚
                </button>
                <button
                  onClick={() => sync.toImpact()}
                  title="Pause both on impact (I)"
                >
                  Impact
                </button>
                <div className="pair">
                  <button
                    onClick={() => sync.step(-1)}
                    title="Back one frame (←)"
                  >
                    ‹
                  </button>
                  <button
                    onClick={() => sync.step(1)}
                    title="Forward one frame (→)"
                  >
                    ›
                  </button>
                </div>
                {SWING_SPEEDS.map((rate) => (
                  <button
                    key={rate}
                    className={rate === speed ? 'active' : ''}
                    onClick={() => changeSpeed(rate)}
                    title={`Both videos at ${rate === 1 ? 'full' : `1/${1 / rate}`} speed`}
                  >
                    {rate === 1 ? '1×' : `¹⁄${1 / rate}`}
                  </button>
                ))}
              </div>
            ) : (
              index < layout.slots.length - 1 && (
                <div
                  className={`wall-divider${editing ? ' editing' : ''}`}
                  title="Drag to resize"
                  onPointerDown={(event) => startDrag(index, event)}
                />
              )
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
