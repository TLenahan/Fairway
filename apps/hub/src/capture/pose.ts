import { readFile } from 'node:fs/promises';
import { IncomingMessage, ServerResponse } from 'node:http';

import { SwingPoseSchema } from '@golf/types';

import { CaptureEndpointDeps } from './endpoint';

/**
 * The pose endpoints: the phone posts the body it tracked in a clip, the UI
 * reads it back to draw over the video.
 *
 *   POST /api/clips/<id>/pose     JSON SwingPose
 *   GET  /api/clips/<id>/pose
 *
 * Keyed on the clip, not a capture request: the phone tracks after the clip
 * is filed, so the clip id is what it holds by then, and a pose is about that
 * clip's frames and nothing else. One pose per clip, never replaced.
 */

/** A 3.5 s window at 120 fps is ~400 KB; the cap stops a stuck client. */
export const MAX_POSE_BODY_BYTES = 8 * 1024 * 1024;

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buffer.length;
    if (total > MAX_POSE_BODY_BYTES) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function handleUpload(
  deps: CaptureEndpointDeps,
  req: IncomingMessage,
  res: ServerResponse,
  clipId: string,
): Promise<void> {
  const clip = await deps.data.getClip(clipId);
  if (!clip) {
    json(res, 404, { error: `No clip ${clipId}` });
    return;
  }
  const body = await readBody(req);
  if (body === null) {
    // Leaving the read loop early already stops reading the request; the
    // socket closes once the 413 is sent.
    res.setHeader('connection', 'close');
    json(res, 413, { error: `Pose exceeds ${MAX_POSE_BODY_BYTES} bytes` });
    return;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body.toString('utf8'));
  } catch {
    json(res, 400, { error: 'Pose is not JSON' });
    return;
  }
  const parsed = SwingPoseSchema.safeParse(raw);
  if (!parsed.success) {
    json(res, 400, {
      error: `Invalid pose: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    });
    return;
  }
  const pose = parsed.data;
  const outside = pose.frames.find((f) => f.t > clip.durationMs);
  if (outside) {
    json(res, 400, {
      error: `Pose frame at ${outside.t} ms is past the clip's ${clip.durationMs} ms`,
    });
    return;
  }
  // Stored as validated, not as sent: whatever else the body carried does not
  // reach the UI.
  const written = await deps.clips.writePose(
    clip,
    Buffer.from(JSON.stringify(pose)),
  );
  if (written === null) {
    json(res, 409, { error: `Clip ${clipId} already has a pose` });
    return;
  }
  json(res, 201, { clipId, frames: pose.frames.length });
}

async function handleRead(
  deps: CaptureEndpointDeps,
  res: ServerResponse,
  clipId: string,
): Promise<void> {
  const clip = await deps.data.getClip(clipId);
  if (!clip) {
    json(res, 404, { error: `No clip ${clipId}` });
    return;
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(deps.clips.posePath(clip));
  } catch {
    json(res, 404, { error: `Clip ${clipId} has no pose` });
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(bytes);
}

const POSE_PATH = /^\/api\/clips\/([^/]+)\/pose$/;

/**
 * The phone's half: POST `/api/clips/<id>/pose`. Served on the camera port
 * too, so it never reads a pose back. False when the request is not that.
 */
export async function handlePoseUpload(
  deps: CaptureEndpointDeps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const match = POSE_PATH.exec(url.pathname);
  if (!match || req.method !== 'POST') return false;
  await handleUpload(deps, req, res, decodeURIComponent(match[1]));
  return true;
}

/** Route `/api/clips/<id>/pose` on the hub's own port; false when the path is not that. */
export async function handlePoseRequest(
  deps: CaptureEndpointDeps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (await handlePoseUpload(deps, req, res, url)) return true;
  const match = POSE_PATH.exec(url.pathname);
  if (!match) return false;
  if (req.method === 'GET')
    await handleRead(deps, res, decodeURIComponent(match[1]));
  else
    json(res, 405, {
      error: `${req.method ?? 'unknown'} not allowed on a pose`,
    });
  return true;
}
