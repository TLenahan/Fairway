import { CaptureRequest, CaptureRequestSchema } from '@golf/types';

/**
 * A hub-side client's half of the capture endpoints (the Mini's impact
 * frames): poll for asks, send the answer back quoting the id. It goes over
 * HTTP though it runs in the hub process, so the seam has one shape for every
 * camera.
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
      // Parsed, not cast: a driver that misreads a request captures the wrong
      // swing, and the shape is the only thing tying the two halves together.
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
