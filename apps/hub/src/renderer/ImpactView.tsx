import { useEffect, useRef, useState } from 'react';

import { SwingPoseSchema } from '@golf/types';
import type { Clip, Club, ImpactFrames, SwingPose } from '@golf/types';

import { ShotRowDto } from '../shared/protocol';
import { clubColor } from './clubs';
import {
  deg,
  fmt,
  lr,
  M_TO_YD,
  MS_TO_MPH,
  smash,
  STRIKE_GUESS_LABEL,
} from './format';
import { LeanValue } from './LeanValue';
import { frameAt, frameLayout } from './frames';
import { SwingSync } from './clip-sync';
import { pictureRect, poseFrameAt, skeletonLines } from './pose-overlay';
import { CaptureProps, VIEW_LABEL } from './ShotTable';
import { useKeys } from './use-keys';

/**
 * The Mini saves its frames rotated 180°: in the raw files the clubhead sits
 * above the shaft, the club comes in from the right and the ball leaves to
 * the left and DOWN the frame. Seen from where the Mini sits (across the ball,
 * facing the golfer) a right-hander's club moves left to right and the ball
 * leaves right and rising, which a half-turn gives on both axes and a
 * vertical flip would not. Display only: the stored files stay exactly as
 * the device wrote them, and anything measured off them applies the same
 * turn itself.
 */
const MINI_FRAME_STYLE: React.CSSProperties = { transform: 'rotate(180deg)' };

const PLAYBACK_FPS = [4, 8, 16];

const frameSrc = (set: ImpactFrames, name: string): string =>
  `/api/impact-frames/${set.id}/${encodeURIComponent(name)}`;

/**
 * The strike, frame by frame: both cameras side by side on one scrubber,
 * opening on the middle frame, with playback for watching the face arrive.
 * Every frame is fetched up front so scrubbing never waits on the network.
 */
export function FrameViewer({
  set,
  keys,
  autoPlay = false,
  frameIndex,
  compact = false,
}: {
  set: ImpactFrames;
  keys: boolean;
  /** start playing on open, looping, as the Wall does for each new shot */
  autoPlay?: boolean;
  /**
   * The frame to show, set from outside: the Wall drives the frames from the
   * swing videos' shared controls, so this viewer shows only the frames.
   */
  frameIndex?: number;
  /** the frames only, no thumbnails or stills, to fit a panel (the Wall) */
  compact?: boolean;
}): React.JSX.Element {
  const driven = frameIndex !== undefined;
  const layout = frameLayout(set.frames);
  const last = Math.max(0, layout.length - 1);
  const [index, setIndex] = useState(Math.floor(layout.length / 2));
  const [playing, setPlaying] = useState(autoPlay);
  const [fps, setFps] = useState(PLAYBACK_FPS[1]);
  const shown = Math.max(0, Math.min(frameIndex ?? index, last));

  useEffect(() => {
    const images = set.frames.map((name) => {
      const image = new Image();
      image.src = frameSrc(set, name);
      return image;
    });
    return () => {
      for (const image of images) image.src = '';
    };
  }, [set]);

  useEffect(() => {
    if (driven || !playing || layout.length < 2) return;
    const timer = window.setInterval(
      () => setIndex((i) => (Math.min(i, last) >= last ? 0 : i + 1)),
      1000 / fps,
    );
    return () => window.clearInterval(timer);
  }, [driven, playing, fps, last, layout.length]);

  const step = (delta: number): void => {
    setPlaying(false);
    setIndex((i) => Math.max(0, Math.min(last, Math.min(i, last) + delta)));
  };

  useKeys((event) => {
    switch (event.key) {
      case 'ArrowLeft':
      case ',':
        step(event.shiftKey ? -5 : -1);
        return true;
      case 'ArrowRight':
      case '.':
        step(event.shiftKey ? 5 : 1);
        return true;
      case 'Home':
        step(-last);
        return true;
      case 'End':
        step(last);
        return true;
      case ' ':
      case 'k':
        setPlaying((p) => !p);
        return true;
      default:
        return false;
    }
  }, keys && !driven);

  return (
    <div className="frame-viewer">
      {layout.cameras.length === 0 ? (
        <div className="dim pad">This set has no camera sequences.</div>
      ) : (
        <div className="cameras">
          {layout.cameras.map((sequence) => {
            const name = frameAt(sequence, shown);
            return (
              <figure key={sequence.camera} className="camera">
                <div className="frame-box">
                  <img
                    src={frameSrc(set, name)}
                    alt={`camera ${sequence.camera}, ${name}`}
                    style={MINI_FRAME_STYLE}
                    draggable={false}
                  />
                </div>
                <figcaption>
                  <span>Camera {Number(sequence.camera) + 1}</span>
                  <span className="dim">{name}</span>
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}

      {!driven && layout.length > 1 && (
        <div className="scrubber">
          <button
            className="icon-button"
            onClick={() => setPlaying((p) => !p)}
            title="Play / pause (Space)"
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <button
            className="icon-button"
            onClick={() => step(-1)}
            title="Previous frame (←)"
          >
            ‹
          </button>
          <input
            type="range"
            min={0}
            max={last}
            value={shown}
            onChange={(e) => {
              setPlaying(false);
              setIndex(Number(e.target.value));
            }}
            aria-label="frame"
          />
          <button
            className="icon-button"
            onClick={() => step(1)}
            title="Next frame (→)"
          >
            ›
          </button>
          <span className="frame-count">
            {shown + 1}
            <span className="dim"> / {layout.length}</span>
          </span>
          <div className="segmented small">
            {PLAYBACK_FPS.map((rate) => (
              <button
                key={rate}
                className={rate === fps ? 'active' : ''}
                onClick={() => setFps(rate)}
              >
                {rate} fps
              </button>
            ))}
          </div>
        </div>
      )}

      {!compact && layout.cameras[0] && layout.length > 1 && (
        <div className="filmstrip">
          {layout.cameras[0].frames.map((name, i) => (
            <button
              key={name}
              className={`film-frame${i === shown ? ' current' : ''}`}
              onClick={() => {
                setPlaying(false);
                setIndex(i);
              }}
              title={`Frame ${i + 1}`}
            >
              <img
                src={frameSrc(set, name)}
                alt=""
                style={MINI_FRAME_STYLE}
                draggable={false}
              />
            </button>
          ))}
        </div>
      )}

      {!compact && (
      <div className="stills">
        {layout.composite && (
          <figure className="still composite">
            <img
              src={frameSrc(set, layout.composite)}
              alt="impact composite"
              style={MINI_FRAME_STYLE}
            />
            <figcaption className="dim">Composite</figcaption>
          </figure>
        )}
        {layout.ballCrops.length > 0 && (
          <figure className="still crops">
            <div className="crop-strip">
              {layout.ballCrops.map((name) => (
                <img
                  key={name}
                  src={frameSrc(set, name)}
                  alt={name}
                  title={name}
                  style={MINI_FRAME_STYLE}
                />
              ))}
            </div>
            <figcaption className="dim">Ball crops</figcaption>
          </figure>
        )}
        <div className="still meta dim">
          {set.frames.length} frames · {Math.round(set.bytes / 1024)} KB
          <br />← → step · Shift jumps 5 · Space plays · [ ] changes shot
        </div>
      </div>
      )}
    </div>
  );
}

/**
 * A clip's tracked pose, fetched once per clip. Null while there is none: the
 * phone posts it seconds after the clip, so it is asked for again for about a
 * minute, then left alone (tracking failed or was skipped).
 */
function useClipPose(clipId: string): SwingPose | null {
  const [pose, setPose] = useState<SwingPose | null>(null);
  useEffect(() => {
    setPose(null);
    let disposed = false;
    let timer: number | undefined;
    let tries = 0;
    const retry = (): void => {
      tries += 1;
      if (!disposed && tries < POSE_TRIES)
        timer = window.setTimeout(load, POSE_RETRY_MS);
    };
    const load = (): void => {
      fetch(`/api/clips/${encodeURIComponent(clipId)}/pose`)
        .then((response) => (response.ok ? response.json() : null))
        .then((body: unknown) => {
          if (disposed) return;
          const parsed = body === null ? null : SwingPoseSchema.safeParse(body);
          if (parsed?.success) setPose(parsed.data);
          else retry();
        })
        .catch(retry);
    };
    load();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [clipId]);
  return pose;
}

const POSE_RETRY_MS = 4000;
const POSE_TRIES = 15;

/** Draws the tracked skeleton over the playing video, frame by frame. */
function PoseOverlay({
  pose,
  video,
}: {
  pose: SwingPose;
  video: HTMLVideoElement;
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0;
    const draw = (): void => {
      raf = window.requestAnimationFrame(draw);
      const target = canvas.current;
      const ctx = target?.getContext('2d');
      if (!target || !ctx) return;
      const ratio = window.devicePixelRatio || 1;
      const width = video.clientWidth;
      const height = video.clientHeight;
      // Sit exactly over the video, wherever its box is in the stage.
      const box = target.style;
      const place = (key: 'left' | 'top' | 'width' | 'height', px: number): void => {
        if (box[key] !== `${px}px`) box[key] = `${px}px`;
      };
      place('left', video.offsetLeft);
      place('top', video.offsetTop);
      place('width', width);
      place('height', height);
      if (target.width !== Math.round(width * ratio))
        target.width = Math.round(width * ratio);
      if (target.height !== Math.round(height * ratio))
        target.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const frame = poseFrameAt(
        pose.frames,
        video.currentTime * 1000,
        pose.fps,
      );
      if (!frame) return;
      const rect = pictureRect(
        { width, height },
        { width: video.videoWidth, height: video.videoHeight },
      );
      ctx.strokeStyle = '#3ddc84';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (const line of skeletonLines(frame, rect)) {
        ctx.beginPath();
        ctx.moveTo(...line.from);
        ctx.lineTo(...line.to);
        ctx.stroke();
      }
    };
    draw();
    return () => window.cancelAnimationFrame(raf);
  }, [pose, video]);
  return <canvas ref={canvas} className="pose-overlay" />;
}

export function ClipPlayer({
  clip,
  autoPlay = false,
  sync,
  compact = false,
}: {
  clip: Clip;
  /** play on open, muted and looping, as the Wall does for each new shot */
  autoPlay?: boolean;
  /** keeps this video on the same moment as the shot's other videos */
  sync?: SwingSync;
  /** one short line above the video, so the picture gets the room (the Wall) */
  compact?: boolean;
}): React.JSX.Element {
  // Open at impact, not at the top. The run-up is context; the strike is the
  // thing being looked at, and `#t=` is honoured by the video element.
  const start =
    clip.impactOffsetMs === null
      ? ''
      : `#t=${(clip.impactOffsetMs / 1000).toFixed(2)}`;
  const pose = useClipPose(clip.id);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [showPose, setShowPose] = useState(true);
  useEffect(() => {
    if (!video || !sync) return;
    return sync.add(video, (clip.impactOffsetMs ?? 0) / 1000, clip.fps);
  }, [video, sync, clip.impactOffsetMs, clip.fps]);
  const poseToggle = pose ? (
    <label className="pose-toggle">
      <input
        type="checkbox"
        checked={showPose}
        onChange={(event) => setShowPose(event.target.checked)}
      />{' '}
      body{compact ? '' : ` tracked · ${pose.frames.length} frames`}
    </label>
  ) : (
    <span>body not tracked yet</span>
  );
  return (
    <div className={`clip-player${compact ? ' compact' : ''}`}>
      {compact ? (
        <div className="row dim">
          <strong className="text">{VIEW_LABEL[clip.view]}</strong>
          {clip.impactOffsetMs === null && <span>impact not located</span>}
          <span className="spacer" />
          {poseToggle}
        </div>
      ) : (
      <div className="row dim">
        <strong className="text">
          {VIEW_LABEL[clip.view]} · {clip.source}
        </strong>
        <span>
          {(clip.durationMs / 1000).toFixed(1)}s @ {clip.fps}fps · {clip.width}×
          {clip.height}
        </span>
        <span>
          {/* Said out loud because it is the difference between "the pose
              metrics are measured from the right frame" and "roughly". */}
          impact{' '}
          {clip.impactOffsetMs === null
            ? 'not located'
            : `${(clip.impactOffsetMs / 1000).toFixed(2)}s (${clip.sync})`}
        </span>
        {poseToggle}
      </div>
      )}
      {/* Keyed on the clip so switching shots reloads the element rather than
          seeking the old one. Range requests are what make this scrub. */}
      <div className="clip-stage">
        <video
          key={clip.id}
          ref={setVideo}
          src={`/api/clips/${clip.id}/file${start}`}
          // On the Wall the shared controls between the videos drive both.
          controls={!sync}
          preload={autoPlay ? 'auto' : 'metadata'}
          autoPlay={autoPlay}
          muted={autoPlay}
          loop={autoPlay}
          playsInline
        />
        {pose && video && showPose && <PoseOverlay pose={pose} video={video} />}
      </div>
    </div>
  );
}

/** The numbers that matter when looking at a strike, beside the strike. */
export function StrikeFacts({ shot }: { shot: ShotRowDto }): React.JSX.Element {
  const facts: [string, React.ReactNode][] = [
    ['Carry', `${fmt(shot.carryM, M_TO_YD, 0)} yd`],
    ['Ball', `${fmt(shot.ballSpeedMs, MS_TO_MPH)} mph`],
    ['Smash', smash(shot.smashFactor)],
    ['Path', <LeanValue value={shot.clubPathDeg} unit="°" arrows="diagonal" />],
    [
      shot.faceAngleDeg === null ? '~Face' : 'Face',
      <LeanValue
        value={shot.faceAngleDeg ?? shot.estFaceDeg}
        unit="°"
        arrows="diagonal"
      />,
    ],
    ['AoA', `${deg(shot.attackAngleDeg)}°`],
    ['~Strike', STRIKE_GUESS_LABEL[shot.estStrike ?? 'centred'] || 'centred'],
  ];
  return (
    <div className="strike-facts">
      {facts.map(([label, value]) => (
        <div key={label} className="fact">
          <span className="fact-label">{label}</span>
          <span className="fact-value">{value}</span>
        </div>
      ))}
    </div>
  );
}

interface CapturedShot {
  shot: ShotRowDto;
  sets: ImpactFrames[];
  clips: Clip[];
}

/**
 * Impact review: every shot with frames or clips down the side, the open one
 * large. Opening this view with nothing chosen shows the latest strike.
 */
export function ImpactView({
  shots,
  clubs,
  numbers,
  capture,
  keys,
}: {
  shots: ShotRowDto[];
  clubs: Club[];
  numbers: Map<string, number>;
  capture: CaptureProps;
  /** off while an overlay owns the keyboard */
  keys: boolean;
}): React.JSX.Element {
  const captured: CapturedShot[] = shots
    .map((shot) => ({
      shot,
      sets: capture.framesByShot.get(shot.id) ?? [],
      clips: capture.clipsByShot.get(shot.id) ?? [],
    }))
    .filter((c) => c.sets.length > 0 || c.clips.length > 0);

  const openSet =
    captured
      .flatMap((c) => c.sets)
      .find((s) => s.id === capture.openFramesId) ?? null;
  const openClip =
    captured.flatMap((c) => c.clips).find((c) => c.id === capture.openClipId) ??
    null;
  const current = captured.find(
    (c) =>
      c.sets.some((s) => s.id === openSet?.id) ||
      c.clips.some((k) => k.id === openClip?.id),
  );

  const open = (entry: CapturedShot): void => {
    if (entry.sets[0]) capture.onOpenFrames(entry.sets[0].id);
    else if (entry.clips[0]) capture.onOpenClip(entry.clips[0].id);
  };

  // Nothing chosen: open the newest strike, so the view is never blank when
  // there is something to look at.
  const newest = captured[0];
  useEffect(() => {
    if (!openSet && !openClip && newest) open(newest);
  });

  useKeys((event) => {
    if (event.key !== '[' && event.key !== ']') return false;
    const at = current ? captured.indexOf(current) : -1;
    // the list is newest first: ']' goes to the next (older) shot
    const next = captured[at + (event.key === ']' ? 1 : -1)];
    if (next) open(next);
    return true;
  }, keys);

  if (captured.length === 0) {
    return (
      <div className="impact-empty">
        <div className="live-empty-title">No impact frames yet</div>
        <div className="dim">
          The hub pulls the EYE MINI&rsquo;s two-camera stills a moment after
          every shot; clips appear here too when a camera is configured.
        </div>
      </div>
    );
  }

  return (
    <div className="impact-view">
      <aside className="impact-rail">
        {captured.map((entry) => (
          <button
            key={entry.shot.id}
            className={`rail-shot${entry === current ? ' active' : ''}`}
            onClick={() => open(entry)}
          >
            <span
              className="swatch"
              style={{ background: clubColor(clubs, entry.shot.clubId) }}
            />
            <span className="rail-n">#{numbers.get(entry.shot.id)}</span>
            <span className="rail-club">{entry.shot.clubName}</span>
            <span className="rail-carry">
              {fmt(entry.shot.carryM, M_TO_YD, 0)}
              <span className="dim"> yd</span>
            </span>
            <span className="rail-meta dim">
              path {lr(entry.shot.clubPathDeg, '', 1, 1, 'diagonal')} · ~face{' '}
              {lr(entry.shot.estFaceDeg, '', 1, 1, 'diagonal')}
            </span>
          </button>
        ))}
      </aside>

      <section className="impact-main card">
        {current && (
          <header className="impact-head">
            <h2>
              Shot {numbers.get(current.shot.id)} · {current.shot.clubName}
            </h2>
            <div className="segmented">
              {current.sets.map((set) => (
                <button
                  key={set.id}
                  className={set.id === openSet?.id ? 'active' : ''}
                  onClick={() => capture.onOpenFrames(set.id)}
                >
                  Impact frames
                </button>
              ))}
              {current.clips.map((clip) => (
                <button
                  key={clip.id}
                  className={clip.id === openClip?.id ? 'active' : ''}
                  onClick={() => capture.onOpenClip(clip.id)}
                >
                  {VIEW_LABEL[clip.view]} video
                </button>
              ))}
            </div>
          </header>
        )}
        {current && <StrikeFacts shot={current.shot} />}
        {openSet ? (
          <FrameViewer key={openSet.id} set={openSet} keys={keys} />
        ) : openClip ? (
          <ClipPlayer clip={openClip} />
        ) : null}
      </section>
    </div>
  );
}
