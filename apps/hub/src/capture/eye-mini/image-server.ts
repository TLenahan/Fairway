/**
 * The EYE MINI's impact-image server (BUILD_SPEC A.9): a stock Apache on
 * port 80 with an open directory listing at /SCAMIMG/CURRENT/, rewritten by
 * every shot.
 *
 * Seen on the real device (2026-12-17): per shot, 24 frames from each of two
 * cameras (`image0_NNNN.jpg`, `image1_NNNN.jpg`, 240×180), 8–9 ball crops per
 * camera (`ball0_*`, `ball1_*`), `ballimpact.jpg`, and `image.txt`. The JPEGs
 * are written ~1.2 s BEFORE the shot packet reaches the hub; `image.txt` ~1 s
 * after it. The device clock agreed with the Mac's to about a second.
 */
export interface MiniFileStamp {
  /** when the file was written, by the Mini's clock (ms) */
  modifiedAt: number;
  /** the server's ETag, which changes whenever the file is rewritten */
  etag: string;
  /** Mini clock minus host clock (ms), from the response's Date header */
  clockSkewMs: number;
}

export interface MiniImageServer {
  readonly address: string;
  /** When `name` in CURRENT was written, or null if it is not there. */
  stamp(name: string): Promise<MiniFileStamp | null>;
  /** The *.jpg names in CURRENT, as the directory listing gives them. */
  list(): Promise<string[]>;
  get(name: string): Promise<Buffer>;
}

const CURRENT = '/SCAMIMG/CURRENT/';

/**
 * Apache's default ETag is `"<size hex>-<mtime µs hex>"`, which dates the
 * write to the microsecond; Last-Modified only to the second. Use the ETag's
 * when it parses, the header's otherwise.
 */
export function parseModifiedAt(
  etag: string | null,
  lastModified: string | null,
): number | null {
  const micros = etag && /^(?:W\/)?"[0-9a-f]+-([0-9a-f]+)"$/i.exec(etag);
  if (micros) {
    const ms = parseInt(micros[1], 16) / 1_000;
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (lastModified) {
    const ms = Date.parse(lastModified);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/** The *.jpg hrefs in an Apache autoindex page, de-duplicated and sorted. */
export function parseListing(html: string): string[] {
  const names = new Set<string>();
  for (const match of html.matchAll(/href="([a-z0-9_]+\.jpg)"/gi)) {
    names.add(match[1]);
  }
  return [...names].sort();
}

export function createMiniImageServer(
  address: string,
  options: { timeoutMs?: number; now?(): number } = {},
): MiniImageServer {
  const timeoutMs = options.timeoutMs ?? 3_000;
  const now = options.now ?? Date.now;
  const url = (name = ''): string => `http://${address}${CURRENT}${name}`;
  const request = (target: string, method: 'GET' | 'HEAD'): Promise<Response> =>
    fetch(target, { method, signal: AbortSignal.timeout(timeoutMs) });

  return {
    address,

    async stamp(name) {
      const sentAt = now();
      const res = await request(url(name), 'HEAD');
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HEAD ${name} → ${res.status}`);
      const receivedAt = now();
      const etag = res.headers.get('etag');
      const modifiedAt = parseModifiedAt(
        etag,
        res.headers.get('last-modified'),
      );
      if (modifiedAt === null || !etag) {
        throw new Error(`HEAD ${name}: no usable ETag / Last-Modified`);
      }
      const date = Date.parse(res.headers.get('date') ?? '');
      // Date has whole-second resolution, so this is good to about a second —
      // which is all the freshness check needs.
      const clockSkewMs = Number.isFinite(date)
        ? date - (sentAt + receivedAt) / 2
        : 0;
      return { modifiedAt, etag, clockSkewMs };
    },

    async list() {
      const res = await request(url(), 'GET');
      if (!res.ok) throw new Error(`listing → ${res.status}`);
      return parseListing(await res.text());
    },

    async get(name) {
      const res = await request(url(name), 'GET');
      if (!res.ok) throw new Error(`GET ${name} → ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
