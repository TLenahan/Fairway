import { CaptureRequest, CaptureRequestSchema } from '@golf/types';

/**
 * The camera's half of the capture endpoints — poll for asks, send the answer
 * back quoting the id. The EYE MINI image client runs inside the hub process
 * and could reach the registry directly; it goes over HTTP anyway so the seam
 * has exactly one shape, the same one the phone speaks.
 */
export interface ClipSeam {
  /** Every live ask; the caller filters to the camera it is. */
  pending(): Promise<CaptureRequest[]>;
  /** Send a whole impact-frame set. Throws unless the hub files it. */
  uploadFrames(
    request: CaptureRequest,
    imagesAt: number,
    frames: { name: string; bytes: Buffer }[],
  ): Promise<void>;
}

export function createHttpClipSeam(baseUrl: string): ClipSeam {
  const root = baseUrl.replace(/\/$/, '');
  return {
    async pending() {
      const res = await fetch(`${root}/api/clips/pending`);
      if (!res.ok) throw new Error(`pending → ${res.status}`);
      const body = (await res.json()) as { requests: unknown };
      // Parsed, not cast: a client that misreads a request files the wrong
      // shot, and the shape is the only thing tying the two halves together.
      return CaptureRequestSchema.array().parse(body.requests);
    },

    async uploadFrames(request, imagesAt, frames) {
      const res = await fetch(
        `${root}/api/impact-frames?request=${encodeURIComponent(request.id)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            imagesAt,
            frames: frames.map((f) => ({
              name: f.name,
              data: f.bytes.toString('base64'),
            })),
          }),
        },
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`frames upload → ${res.status} ${detail}`.trim());
      }
    },
  };
}
