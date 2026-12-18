import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import {
  BODY_JOINTS,
  BodyJoint,
  Clip,
  DataStore,
  PoseFrame,
  SwingPose,
  SwingPoseSchema,
} from '@golf/types';

import { z } from 'zod';

import { poseFrameAt } from '../renderer/pose-overlay';
import {
  ClipLabelsSchema,
  FrameLabelSchema,
  LabelBox,
  LabelClip,
  LabelFrame,
  LabelPoint,
  labelBoxes,
  labelTimes,
} from '../shared/club-labels';
import { ClipStore } from './clip-store';

/**
 * Club labelling (shared/club-labels.ts), the hub's half:
 *
 *   GET  /api/labels                     → every clip to label, its frames and taps so far
 *   GET  /api/labels/<clipId>/frame?t=   → one frame as a JPEG
 *   PUT  /api/labels/<clipId>            → that clip's taps, replacing what was there
 *   POST /api/labels/export              → images and boxes in Create ML's layout
 *
 * Taps live in `<dir>/<clipId>.json`, frames in `<dir>/frames/`, and the
 * export in `<dir>/export/`. All on the hub's own port only.
 */
export interface LabelDeps {
  dir: string;
  /** One frame of a video at clip ms `t`, written to `out` as a JPEG. */
  extractFrame(videoPath: string, t: number, out: string): Promise<void>;
}

interface Deps {
  data: DataStore;
  clips: ClipStore;
  labels: LabelDeps;
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify(body));
};

/** Labels are a few KB; anything far past that is not a labels body. */
const MAX_BODY_BYTES = 256 * 1024;

const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** Clip ms of a frame, as named on disk and in the export. */
const frameName = (clipId: string, t: number): string => `${clipId}_${t}.jpg`;

function joint(frame: PoseFrame, name: BodyJoint): LabelPoint | null {
  if (!frame.points) return null;
  const i = BODY_JOINTS.indexOf(name) * 3;
  return frame.points[i + 2] >= 0.3
    ? [frame.points[i], frame.points[i + 1]]
    : null;
}

const mid = (a: LabelPoint | null, b: LabelPoint | null): LabelPoint | null =>
  a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : (a ?? b);

/** How far past the wrists, along the forearms, the grip sits. */
const GRIP_BEYOND_WRISTS = 0.25;

/**
 * The hands from the body tracking: the middle of the wrists, moved a little
 * past them along the forearms, where the hands hold the grip.
 */
export function handsFromPose(frame: PoseFrame): LabelPoint | null {
  const wrists = mid(joint(frame, 'leftWrist'), joint(frame, 'rightWrist'));
  if (!wrists) return null;
  const elbows = mid(joint(frame, 'leftElbow'), joint(frame, 'rightElbow'));
  if (!elbows) return wrists;
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  return [
    clamp(wrists[0] + (wrists[0] - elbows[0]) * GRIP_BEYOND_WRISTS),
    clamp(wrists[1] + (wrists[1] - elbows[1]) * GRIP_BEYOND_WRISTS),
  ];
}

/** Neck to hips as a share of the frame's height; null without both. */
export function torsoFromPose(
  frame: PoseFrame,
  pose: SwingPose,
): number | null {
  const neck = joint(frame, 'neck');
  const root = joint(frame, 'root');
  if (!neck || !root) return null;
  const dx = (neck[0] - root[0]) * pose.width;
  const dy = (neck[1] - root[1]) * pose.height;
  const torso = Math.hypot(dx, dy) / pose.height;
  return torso >= 0.02 ? torso : null;
}

async function readPose(deps: Deps, clip: Clip): Promise<SwingPose | null> {
  try {
    const parsed = SwingPoseSchema.safeParse(
      JSON.parse(await readFile(deps.clips.posePath(clip), 'utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * A clip's taps as kept on disk, each with the torso that sizes its boxes:
 * the export reads only these and the frame pictures, so it still has every
 * label after the hub clears the clip's video away (clip-sweep.ts).
 */
const StoredLabelsSchema = z.object({
  frames: z.array(
    FrameLabelSchema.extend({ torso: z.number().positive().nullable() }),
  ),
});
type StoredLabels = z.infer<typeof StoredLabelsSchema>;

const labelsPath = (deps: Deps, clipId: string): string =>
  join(deps.labels.dir, `${clipId}.json`);

/** A clip's stored taps; none when it has no file, 'unreadable' when it has a bad one. */
async function readStored(path: string): Promise<StoredLabels | 'unreadable'> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return { frames: [] };
  }
  try {
    const parsed = StoredLabelsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

type LabelledClip = Clip & { impactOffsetMs: number };

/**
 * Every clip whose impact was found (not guessed from the trigger), newest
 * first, with its frames: a guessed impact can land on the finish, and the
 * frames would miss the swing.
 */
const labellable = (clip: Clip): clip is LabelledClip =>
  clip.sync === 'fine' && clip.impactOffsetMs !== null;

/** A clip's frames to label, with the hands and torso from its body tracking. */
async function framesOf(deps: Deps, clip: LabelledClip): Promise<LabelFrame[]> {
  const pose = await readPose(deps, clip);
  return labelTimes(clip.impactOffsetMs, clip.durationMs, clip.fps).map((t) => {
    const tracked = pose ? poseFrameAt(pose.frames, t, pose.fps) : null;
    return {
      t,
      handsGuess: tracked ? handsFromPose(tracked) : null,
      torso: tracked && pose ? torsoFromPose(tracked, pose) : null,
    };
  });
}

async function labelClips(deps: Deps): Promise<LabelClip[]> {
  const clips = (await deps.data.listClipsBefore(Number.MAX_SAFE_INTEGER))
    .filter(labellable)
    .reverse();
  return Promise.all(
    clips.map(async (clip) => {
      const frames = await framesOf(deps, clip);
      const stored = await readStored(labelsPath(deps, clip.id));
      const offered = new Set(frames.map((f) => f.t));
      return {
        clipId: clip.id,
        view: clip.view,
        capturedAt: clip.capturedAt,
        frames,
        labels: (stored === 'unreadable' ? [] : stored.frames)
          .filter((label) => offered.has(label.t))
          .map(({ t, head, hands }) => ({ t, head, hands })),
      };
    }),
  );
}

async function handleFrame(
  deps: Deps,
  res: ServerResponse,
  clipId: string,
  t: number,
): Promise<void> {
  const clip = await deps.data.getClip(clipId);
  if (!clip || !labellable(clip)) {
    json(res, 404, { error: `No clip ${clipId} to label` });
    return;
  }
  if (!labelTimes(clip.impactOffsetMs, clip.durationMs, clip.fps).includes(t)) {
    json(res, 404, { error: `${t} is not a frame to label` });
    return;
  }
  const out = join(deps.labels.dir, 'frames', frameName(clipId, t));
  let bytes: Buffer;
  try {
    bytes = await readFile(out);
  } catch {
    await mkdir(join(deps.labels.dir, 'frames'), { recursive: true });
    const partial = `${out}.${randomUUID()}.jpg`;
    try {
      await deps.labels.extractFrame(deps.clips.resolve(clip.path), t, partial);
      await rename(partial, out);
    } finally {
      await rm(partial, { force: true });
    }
    bytes = await readFile(out);
  }
  res
    .writeHead(200, {
      'content-type': 'image/jpeg',
      'cache-control': 'max-age=86400',
    })
    .end(bytes);
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handleSave(
  deps: Deps,
  req: IncomingMessage,
  res: ServerResponse,
  clipId: string,
): Promise<void> {
  const clip = await deps.data.getClip(clipId);
  if (!clip || !labellable(clip)) {
    json(res, 404, { error: `No clip ${clipId} to label` });
    return;
  }
  const body = await readBody(req);
  let parsed: unknown = null;
  try {
    parsed = body === null ? null : JSON.parse(body);
  } catch {
    parsed = null;
  }
  const labels = ClipLabelsSchema.safeParse(parsed);
  if (!labels.success) {
    json(res, 400, { error: 'Not a set of labels' });
    return;
  }
  // The page sends the frames on offer. Labels it sends for frames no longer
  // offered (impact moved since it loaded) are dropped; labels already kept
  // for such frames stay, since their pictures are still right.
  const frames = await framesOf(deps, clip);
  const offered = new Set(frames.map((f) => f.t));
  await mkdir(deps.labels.dir, { recursive: true });
  const path = labelsPath(deps, clipId);
  const previous = await readStored(path);
  // A file that can't be read is set aside, not overwritten: it may hold work.
  // Another save may have set it aside already.
  if (previous === 'unreadable') {
    await rename(path, `${path}.unreadable-${Date.now()}`).catch(
      () => undefined,
    );
  }
  const stored: StoredLabels = {
    frames: [
      ...(previous === 'unreadable' ? [] : previous.frames).filter(
        (label) => !offered.has(label.t),
      ),
      ...labels.data.frames.flatMap((label) => {
        const frame = frames.find((f) => f.t === label.t);
        return frame ? [{ ...label, torso: frame.torso }] : [];
      }),
    ],
  };
  // Its own part file, so two saves can't trip over one another's.
  const partial = `${path}.${randomUUID()}.part`;
  await writeFile(partial, JSON.stringify(stored));
  await rename(partial, path);
  json(res, 200, { saved: stored.frames.length });
}

/** Width and height of a baseline or progressive JPEG, from its frame header. */
export function jpegSize(
  bytes: Buffer,
): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      return {
        height: bytes.readUInt16BE(at + 5),
        width: bytes.readUInt16BE(at + 7),
      };
    }
    at += 2 + length;
  }
  return null;
}

/** Pixels to a tenth: finer than any box is drawn. */
const tenth = (v: number): number => Math.round(v * 10) / 10;

interface ExportItem {
  image: string;
  annotations: {
    label: LabelBox['label'];
    coordinates: Omit<LabelBox, 'label'>;
  }[];
}

/** One export at a time: each clears the folder before writing it. */
let exporting: Promise<unknown> = Promise.resolve();

/**
 * Every labelled frame the club can be seen in, with its boxes, into
 * `<dir>/export/`: the images and `_annotations.createml.json`, the layout
 * Create ML trains from. Built from the label files and frame pictures alone,
 * so labels outlive their clips. Replaces the last export.
 */
function handleExport(deps: Deps, res: ServerResponse): Promise<void> {
  const run = exporting.then(() => writeExport(deps, res));
  exporting = run.catch(() => undefined);
  return run;
}

const LABEL_FILE = /^([A-Za-z0-9-]+)\.json$/;

async function writeExport(deps: Deps, res: ServerResponse): Promise<void> {
  const out = join(deps.labels.dir, 'export');
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const items: ExportItem[] = [];
  let missing = 0;
  for (const file of (await readdir(deps.labels.dir)).sort()) {
    const clipId = LABEL_FILE.exec(file)?.[1];
    if (!clipId) continue;
    const stored = await readStored(join(deps.labels.dir, file));
    if (stored === 'unreadable') continue;
    for (const label of stored.frames) {
      if (!label.head) continue;
      const name = frameName(clipId, label.t);
      let bytes: Buffer;
      try {
        bytes = await readFile(join(deps.labels.dir, 'frames', name));
      } catch {
        missing += 1;
        continue;
      }
      const size = jpegSize(bytes);
      if (!size) {
        missing += 1;
        continue;
      }
      await copyFile(join(deps.labels.dir, 'frames', name), join(out, name));
      items.push({
        image: name,
        annotations: labelBoxes(
          label,
          label.torso,
          size.width,
          size.height,
        ).map((box) => ({
          label: box.label,
          coordinates: {
            x: tenth(box.x),
            y: tenth(box.y),
            width: tenth(box.width),
            height: tenth(box.height),
          },
        })),
      });
    }
  }
  await writeFile(
    join(out, '_annotations.createml.json'),
    JSON.stringify(items),
  );
  json(res, 200, { images: items.length, missing, dir: out });
}

const FRAME_PATH = /^\/api\/labels\/([^/]+)\/frame$/;
const CLIP_PATH = /^\/api\/labels\/([^/]+)$/;

/** Route `/api/labels…`; false when the path is not one of ours. */
export async function handleLabelRequest(
  deps: Deps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (!url.pathname.startsWith('/api/labels')) return false;
  if (url.pathname === '/api/labels' && req.method === 'GET') {
    json(res, 200, { clips: await labelClips(deps) });
    return true;
  }
  if (url.pathname === '/api/labels/export' && req.method === 'POST') {
    await handleExport(deps, res);
    return true;
  }
  const frame = FRAME_PATH.exec(url.pathname);
  if (frame && req.method === 'GET') {
    // Ids are letters, digits and dashes: nothing to decode.
    const clipId = frame[1];
    const t = Number(url.searchParams.get('t'));
    if (!SAFE_ID.test(clipId) || !Number.isInteger(t)) {
      json(res, 400, { error: 'Pass a clip id and a whole-ms t' });
      return true;
    }
    await handleFrame(deps, res, clipId, t);
    return true;
  }
  const clip = CLIP_PATH.exec(url.pathname);
  if (clip && req.method === 'PUT') {
    const clipId = clip[1];
    if (!SAFE_ID.test(clipId)) {
      json(res, 400, { error: 'Not a clip id' });
      return true;
    }
    await handleSave(deps, req, res, clipId);
    return true;
  }
  json(res, 404, { error: `No ${req.method ?? ''} ${url.pathname}` });
  return true;
}

/** How long one frame may take before ffmpeg is stopped. */
const FRAME_TIMEOUT_MS = 20_000;

/** One frame at a time: a Pi decodes slowly. */
let queue: Promise<unknown> = Promise.resolve();

/** One frame of a video at clip ms `t` as a JPEG, upright, full size. */
export function extractFrameWithFfmpeg(
  videoPath: string,
  t: number,
  out: string,
): Promise<void> {
  const run = queue.then(
    () =>
      new Promise<void>((resolve, reject) => {
        const ffmpeg = spawn('ffmpeg', [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-ss',
          String(t / 1000),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-q:v',
          '2',
          '-an',
          out,
        ]);
        const timer = setTimeout(
          () => ffmpeg.kill('SIGKILL'),
          FRAME_TIMEOUT_MS,
        );
        let log = '';
        ffmpeg.stderr.on('data', (chunk: Buffer) => {
          log += chunk.toString();
        });
        ffmpeg.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        ffmpeg.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg exited ${code}: ${log.slice(-600)}`));
        });
      }),
  );
  queue = run.catch(() => undefined);
  return run;
}
