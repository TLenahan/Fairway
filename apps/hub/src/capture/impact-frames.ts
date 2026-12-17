import { readFile } from 'node:fs/promises';
import { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { ImpactFrameNameSchema, ImpactFrames } from '@golf/types';
import { z } from 'zod';

import { CaptureEndpointDeps } from './endpoint';
import { readStrike } from './eye-mini/strike';

/**
 * The impact-frame endpoints: the EYE MINI's stills for one shot go in, the
 * UI reads them back.
 *
 *   POST /api/impact-frames?request=<id>     JSON { imagesAt, frames: [{ name, data }] }
 *   GET  /api/impact-frames?shotId=<id> | ?sessionId=<id>
 *   GET  /api/impact-frames/<id>/<name>
 *
 * Same seam as a clip: the hub opens a capture request when the shot lands,
 * and a set is only accepted against a live `eye_mini` request, so it is
 * assigned to its shot rather than matched by timing. One upload is the whole
 * set — the request is single-use, and half a set filed now with the rest to
 * follow would be two answers to one ask.
 *
 * JSON with base64 frames rather than a multipart or archive body: a set is
 * ~65 small JPEGs, about 400 KB, so the encoding overhead costs nothing and
 * the body parses with the same schema tooling as everything else.
 */

/** ~400 KB a set in practice; the cap stops a stuck client, not a big shot. */
export const MAX_FRAMES_BODY_BYTES = 16 * 1024 * 1024;

const UploadSchema = z.object({
  /** when the Mini wrote ballimpact.jpg, by the Mini's clock (ms) */
  imagesAt: z.number(),
  frames: z
    .array(z.object({ name: ImpactFrameNameSchema, data: z.string().min(1) }))
    .min(1)
    .max(500),
});
export type ImpactFramesUpload = z.infer<typeof UploadSchema>;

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
    if (total > MAX_FRAMES_BODY_BYTES) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function handleUpload(
  deps: CaptureEndpointDeps,
  req: IncomingMessage,
  res: ServerResponse,
  params: URLSearchParams,
): Promise<void> {
  const requestId = params.get('request');
  if (!requestId) {
    json(res, 400, { error: 'Missing request id' });
    return;
  }
  // Looked at before it is claimed: a request for a video camera must stay
  // live for that camera, not be spent by a frame set quoting the wrong id.
  const live = deps.registry.pending().find((r) => r.id === requestId);
  if (live && live.source !== 'eye_mini') {
    json(res, 409, {
      error: `Request ${requestId} is for a ${live.source} clip, not impact frames`,
    });
    return;
  }
  const request = deps.registry.claim(requestId);
  if (!request) {
    json(res, 404, {
      error: `No open capture request ${requestId} — unknown, expired or already fulfilled`,
    });
    return;
  }

  const body = await readBody(req);
  if (body === null) {
    json(res, 413, { error: `Frame set exceeds ${MAX_FRAMES_BODY_BYTES} bytes` });
    return;
  }
  let upload: ImpactFramesUpload;
  try {
    upload = UploadSchema.parse(JSON.parse(body.toString('utf8')));
  } catch (err) {
    json(res, 400, { error: err instanceof Error ? err.message : String(err) });
    return;
  }
  const names = upload.frames.map((f) => f.name);
  if (new Set(names).size !== names.length) {
    json(res, 400, { error: 'Duplicate frame names' });
    return;
  }

  const frames = upload.frames
    .map((f) => ({ name: f.name, bytes: Buffer.from(f.data, 'base64') }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const path = await deps.clips.writeFrames(request, frames);
  // Read on ingest, once: a set never changes after it is filed.
  const strike = readStrike(frames);
  const set = await deps.data.insertImpactFrames({
    shotId: request.shotId,
    sessionId: request.sessionId,
    path,
    frames: frames.map((f) => f.name),
    bytes: frames.reduce((sum, f) => sum + f.bytes.length, 0),
    imagesAt: upload.imagesAt,
    strikeToeMm: strike?.toeMm ?? null,
    capturedAt: request.requestedAt,
  });
  json(res, 201, set);
}

async function handleList(
  deps: CaptureEndpointDeps,
  res: ServerResponse,
  params: URLSearchParams,
): Promise<void> {
  const shotId = params.get('shotId');
  const sessionId = params.get('sessionId');
  if (shotId && sessionId) {
    json(res, 400, { error: 'Pass shotId or sessionId, not both' });
    return;
  }
  let sets: ImpactFrames[];
  if (shotId) sets = await deps.data.listImpactFramesByShot(shotId);
  else if (sessionId) sets = await deps.data.listImpactFrames(sessionId);
  else {
    json(res, 400, { error: 'Pass shotId or sessionId' });
    return;
  }
  json(res, 200, { sets });
}

async function handleFrame(
  deps: CaptureEndpointDeps,
  res: ServerResponse,
  setId: string,
  name: string,
): Promise<void> {
  const set = await deps.data.getImpactFrames(setId);
  if (!set) {
    json(res, 404, { error: `No impact frames ${setId}` });
    return;
  }
  // Only a name the row lists is served, so nothing off the wire becomes a
  // path on its own.
  if (!set.frames.includes(name)) {
    json(res, 404, { error: `Set ${setId} has no frame ${name}` });
    return;
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(join(deps.clips.resolve(set.path), name));
  } catch {
    json(res, 410, { error: `Set ${setId} has no file for ${name}` });
    return;
  }
  res
    .writeHead(200, {
      'content-type': 'image/jpeg',
      'content-length': String(bytes.length),
      // A set never changes once filed.
      'cache-control': 'private, max-age=31536000, immutable',
    })
    .end(bytes);
}

/** Route the impact-frame endpoints; false when the path is not one of ours. */
export async function handleImpactFramesRequest(
  deps: CaptureEndpointDeps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const frameMatch = /^\/api\/impact-frames\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  if (frameMatch && req.method === 'GET') {
    await handleFrame(
      deps,
      res,
      decodeURIComponent(frameMatch[1]),
      decodeURIComponent(frameMatch[2]),
    );
    return true;
  }
  if (url.pathname !== '/api/impact-frames') return false;
  if (req.method === 'POST') {
    await handleUpload(deps, req, res, url.searchParams);
    return true;
  }
  if (req.method === 'GET') {
    await handleList(deps, res, url.searchParams);
    return true;
  }
  json(res, 405, {
    error: `${req.method ?? 'unknown'} not allowed on /api/impact-frames`,
  });
  return true;
}
