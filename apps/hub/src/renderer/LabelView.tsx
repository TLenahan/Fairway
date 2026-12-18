import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import {
  FrameLabel,
  LabelBox,
  LabelClip,
  LabelClipSchema,
  LabelPoint,
  labelBoxes,
} from '../shared/club-labels';
import { useKeys } from './use-keys';

const BOX_COLOUR: Record<LabelBox['label'], string> = {
  head: '#5cff7a',
  shaft: '#ff5c5c',
  hands: '#5ce1ff',
};

const VIEW_NAME = { down_the_line: 'down the line', face_on: 'face on' };

const ClipsSchema = z.object({ clips: z.array(LabelClipSchema) });

interface Place {
  clip: number;
  frame: number;
}

/** The first frame not yet labelled, or the very last one when all are. */
function firstOpen(clips: LabelClip[]): Place {
  for (let clip = 0; clip < clips.length; clip += 1) {
    const done = new Set(clips[clip].labels.map((label) => label.t));
    const frame = clips[clip].frames.findIndex((f) => !done.has(f.t));
    if (frame >= 0) return { clip, frame };
  }
  const last = clips.length - 1;
  return {
    clip: Math.max(0, last),
    frame: Math.max(0, (clips[last]?.frames.length ?? 1) - 1),
  };
}

/**
 * Labelling the club for training (shared/club-labels.ts), opened at
 * /#label. Click the club head; the hands are placed from the body tracking,
 * Shift-click moves them. Enter keeps the frame and goes on, X marks a frame
 * where the club can't be seen; ← goes back, keeping a finished click.
 */
export function LabelView(): React.JSX.Element {
  const [clips, setClips] = useState<LabelClip[] | null>(null);
  const [place, setPlace] = useState<Place>({ clip: 0, frame: 0 });
  const [draft, setDraft] = useState<FrameLabel | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [note, setNote] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);

  useEffect(() => {
    let disposed = false;
    fetch('/api/labels')
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const parsed = ClipsSchema.safeParse(body);
        if (disposed) return;
        if (!parsed.success) {
          setNote('Could not load the clips from the hub.');
          return;
        }
        setClips(parsed.data.clips);
        setPlace(firstOpen(parsed.data.clips));
      })
      .catch(() => setNote('Could not reach the hub.'));
    return () => {
      disposed = true;
    };
  }, []);

  const clip = clips?.[place.clip] ?? null;
  const frame = clip?.frames[place.frame] ?? null;
  const saved =
    clip && frame ? (clip.labels.find((l) => l.t === frame.t) ?? null) : null;
  // Hands fall back to the body tracking's guess, even on a frame once marked
  // unseen: a frame kept with a head always has hands too.
  const base = frame
    ? (draft ?? saved ?? { t: frame.t, head: null, hands: null })
    : null;
  const label: FrameLabel | null =
    base && frame ? { ...base, hands: base.hands ?? frame.handsGuess } : null;

  // The next frame's picture is fetched ahead, so moving on doesn't wait on ffmpeg.
  const next = clips ? step(clips, place, 1) : null;
  const nextFrame = next && clips ? clips[next.clip].frames[next.frame] : null;
  useEffect(() => {
    if (!next || !nextFrame || !clips) return;
    const ahead = new Image();
    ahead.src = frameUrl(clips[next.clip].clipId, nextFrame.t);
  }, [clips, next?.clip, next?.frame, nextFrame]);

  const go = (to: Place | null): void => {
    setDraft(null);
    setNote(null);
    if (to) {
      setSize(null);
      setPlace(to);
    } else setNote('That was the last frame. Export when you are ready.');
  };

  /** Saves go one after another, so a later one can't be overwritten by an earlier. */
  const saving = useRef<Promise<void>>(Promise.resolve());

  /** Saves this frame's label and moves one frame on or back. */
  const keep = (value: FrameLabel, by: 1 | -1): void => {
    if (!clips || !clip) return;
    const labels = [...clip.labels.filter((l) => l.t !== value.t), value];
    const updated = clips.map((c, i) =>
      i === place.clip ? { ...c, labels } : c,
    );
    setClips(updated);
    const body = JSON.stringify({ frames: labels });
    const url = `/api/labels/${clip.clipId}`;
    saving.current = saving.current.then(() =>
      fetch(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body,
      })
        .then((response) => {
          if (!response.ok) setNote('The hub did not save a frame.');
        })
        .catch(() => setNote('The hub did not save a frame.')),
    );
    go(step(updated, place, by));
  };

  const pointAt = (event: React.MouseEvent): LabelPoint | null => {
    const rect = image.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? [x, y] : null;
  };

  const onClick = (event: React.MouseEvent): void => {
    if (!label) return;
    const at = pointAt(event);
    if (!at) return;
    setNote(null);
    setDraft(event.shiftKey ? { ...label, hands: at } : { ...label, head: at });
  };

  useKeys((event) => {
    if (!clips || !label) return false;
    switch (event.key) {
      case 'Enter':
      case 'ArrowRight':
        if (!label.head) {
          setNote('Click the club head first, or press X if you can’t see it.');
          return true;
        }
        if (!label.hands) {
          setNote('No body was tracked here: Shift-click the hands too.');
          return true;
        }
        keep(label, 1);
        return true;
      case 'x':
      case 'X':
        keep({ t: label.t, head: null, hands: null }, 1);
        return true;
      case 'ArrowLeft':
        // A finished click is kept on the way back too.
        if (draft && label.head && label.hands) keep(label, -1);
        else go(step(clips, place, -1));
        return true;
      case 'Backspace':
        setDraft({ ...label, head: null });
        return true;
      default:
        return false;
    }
  }, clips !== null);

  const runExport = (): void => {
    setNote('Exporting…');
    fetch('/api/labels/export', { method: 'POST' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const parsed = z
          .object({ images: z.number(), missing: z.number() })
          .safeParse(body);
        setNote(
          parsed.success
            ? `Exported ${parsed.data.images} frames for training.` +
                (parsed.data.missing > 0
                  ? ` ${parsed.data.missing} labelled frames had no picture and were left out.`
                  : '')
            : 'The export failed.',
        );
      })
      .catch(() => setNote('The export failed.'));
  };

  if (!clips) {
    return <div className="label-view dim pad">{note ?? 'Loading clips…'}</div>;
  }
  if (!clip || !frame || !label) {
    return (
      <div className="label-view dim pad">
        No clips to label yet: film a few shots first.
      </div>
    );
  }

  const done = clips.reduce((sum, c) => sum + c.labels.length, 0);
  const total = clips.reduce((sum, c) => sum + c.frames.length, 0);
  const boxes = size
    ? labelBoxes(label, frame.torso, size.width, size.height)
    : [];
  const unseen = saved !== null && saved.head === null && draft === null;

  return (
    <div className="label-view">
      <header className="label-head">
        <strong>Label the club</strong>
        <span className="dim">
          Clip {place.clip + 1} of {clips.length} · {VIEW_NAME[clip.view]} ·
          frame {place.frame + 1} of {clip.frames.length} · {done} of {total}{' '}
          done
        </span>
        <span className="spacer" />
        <button onClick={runExport}>Export for training</button>
      </header>
      <p className="dim label-help">
        Click the club head. Shift-click to move the hands. Enter: keep and go
        on. X: can’t see the club. ←: back.
      </p>
      <div className="label-stage">
        <div className="label-picture" onClick={onClick}>
          <img
            ref={image}
            key={`${clip.clipId}-${frame.t}`}
            src={frameUrl(clip.clipId, frame.t)}
            alt=""
            draggable={false}
            onLoad={(event) =>
              setSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
          />
          {size && (
            <svg
              viewBox={`0 0 ${size.width} ${size.height}`}
              preserveAspectRatio="none"
            >
              {boxes.map((box) => (
                <rect
                  key={box.label}
                  x={box.x - box.width / 2}
                  y={box.y - box.height / 2}
                  width={box.width}
                  height={box.height}
                  fill="none"
                  stroke={BOX_COLOUR[box.label]}
                  strokeWidth={size.height / 300}
                />
              ))}
              {!label.head && label.hands && (
                <circle
                  cx={label.hands[0] * size.width}
                  cy={label.hands[1] * size.height}
                  r={size.height / 80}
                  fill="none"
                  stroke={BOX_COLOUR.hands}
                  strokeWidth={size.height / 300}
                />
              )}
            </svg>
          )}
        </div>
      </div>
      {(note || unseen) && (
        <p className="label-note">{note ?? 'Marked: club can’t be seen.'}</p>
      )}
    </div>
  );
}

const frameUrl = (clipId: string, t: number): string =>
  `/api/labels/${clipId}/frame?t=${t}`;

/** One frame on or back, across clips; null past either end. */
function step(clips: LabelClip[], from: Place, by: 1 | -1): Place | null {
  let { clip, frame } = from;
  frame += by;
  while (clip >= 0 && clip < clips.length) {
    if (frame >= 0 && frame < clips[clip].frames.length) return { clip, frame };
    clip += by;
    if (clip < 0 || clip >= clips.length) return null;
    frame = by === 1 ? 0 : clips[clip].frames.length - 1;
  }
  return null;
}
