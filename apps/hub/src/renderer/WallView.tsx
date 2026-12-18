import { useEffect, useRef, useState } from 'react';

import type { Clip, ClipView, ImpactFrames } from '@golf/types';

import { ShotRowDto } from '../shared/protocol';
import { ClipPlayer, FrameViewer, StrikeFacts } from './ImpactView';
import { CaptureProps } from './ShotTable';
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
} from './wall-layout';

interface CapturedShot {
  shot: ShotRowDto;
  sets: ImpactFrames[];
  clips: Clip[];
}

const clipFor = (entry: CapturedShot, view: ClipView): Clip | null =>
  entry.clips.find((clip) => clip.view === view) ?? null;

/**
 * Everything about one strike at once, for a wide monitor: the swing video
 * and the impact frames side by side, with the numbers beside them. It
 * follows the newest shot with a clip or frames unless one is picked, and
 * plays each new one on a loop. Which panels show, their order and their
 * widths are yours to change (Layout), and kept in this browser.
 */
export function WallView({
  shots,
  numbers,
  capture,
  keys,
  standalone,
}: {
  shots: ShotRowDto[];
  numbers: Map<string, number>;
  capture: CaptureProps;
  /** off while an overlay owns the keyboard */
  keys: boolean;
  /** the whole window, opened at /#wall for a second monitor */
  standalone: boolean;
}): React.JSX.Element {
  const [layout, setLayout] = useState<WallLayout>(loadWallLayout);
  const [editing, setEditing] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const row = useRef<HTMLDivElement>(null);

  const change = (next: WallLayout): void => {
    setLayout(next);
    saveWallLayout(next);
  };

  const captured: CapturedShot[] = shots
    .map((shot) => ({
      shot,
      sets: capture.framesByShot.get(shot.id) ?? [],
      clips: capture.clipsByShot.get(shot.id) ?? [],
    }))
    .filter((c) => c.sets.length > 0 || c.clips.length > 0);
  const current =
    captured.find((c) => c.shot.id === pickedId) ?? captured[0] ?? null;
  const following = pickedId === null || current?.shot.id !== pickedId;

  // A picked shot that left the session (a new session started) lets go.
  useEffect(() => {
    if (pickedId !== null && !captured.some((c) => c.shot.id === pickedId))
      setPickedId(null);
  });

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
    if (!current)
      return <div className="dim pad">No shot with a clip or frames yet.</div>;
    switch (panel) {
      case 'down_the_line':
      case 'face_on': {
        const clip = clipFor(current, panel);
        return clip ? (
          <ClipPlayer key={clip.id} clip={clip} autoPlay />
        ) : (
          <div className="dim pad">
            No {WALL_PANEL_LABEL[panel].toLowerCase()} for this shot.
          </div>
        );
      }
      case 'impact': {
        const set = current.sets[0];
        return set ? (
          // Only the frames take the arrow keys: the videos have their own controls.
          <FrameViewer
            key={set.id}
            set={set}
            keys={keys && !editing}
            autoPlay
          />
        ) : (
          <div className="dim pad">No impact frames for this shot.</div>
        );
      }
      case 'numbers':
        return (
          <div className="wall-numbers">
            <div className="wall-shot">
              Shot {numbers.get(current.shot.id)}
              <span className="dim"> · {current.shot.clubName}</span>
            </div>
            <StrikeFacts shot={current.shot} />
          </div>
        );
    }
  };

  const hidden = hiddenPanels(layout);

  return (
    <div className="wall-view">
      <header className="wall-head">
        <select
          value={current?.shot.id ?? ''}
          onChange={(event) => {
            const id = event.target.value;
            setPickedId(id === captured[0]?.shot.id ? null : id);
          }}
          disabled={captured.length === 0}
        >
          {captured.map((entry) => (
            <option key={entry.shot.id} value={entry.shot.id}>
              Shot {numbers.get(entry.shot.id)} · {entry.shot.clubName}
            </option>
          ))}
        </select>
        {following ? (
          <span className="dim">Following the latest shot</span>
        ) : (
          <button onClick={() => setPickedId(null)}>Back to latest</button>
        )}
        <span className="spacer" />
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
            {index < layout.slots.length - 1 && (
              <div
                className={`wall-divider${editing ? ' editing' : ''}`}
                title="Drag to resize"
                onPointerDown={(event) => startDrag(index, event)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
