import { parseListing, parseModifiedAt } from './image-server';

describe('Mini image server parsing', () => {
  it('dates a write to the microsecond from Apache’s ETag', () => {
    // ballimpact.jpg off the real Mini, 2026-12-17
    const at = parseModifiedAt(
      '"77d3-662db93eb8e62"',
      'Thu, 17 Dec 2026 22:04:39 GMT',
    );
    expect(new Date(at ?? 0).toISOString()).toBe('2026-12-17T22:04:39.311Z');
  });

  it('falls back to Last-Modified when the ETag is not Apache’s shape', () => {
    expect(parseModifiedAt('"opaque"', 'Thu, 17 Dec 2026 22:04:39 GMT')).toBe(
      Date.parse('2026-12-17T22:04:39Z'),
    );
    expect(parseModifiedAt(null, null)).toBeNull();
  });

  it('reads the jpg names out of an autoindex page, and nothing else', () => {
    const html = `
      <a href="?C=N;O=D">Name</a><a href="/SCAMIMG/">Parent Directory</a>
      <a href="image1_0000.jpg">image1_0000.jpg</a>
      <a href="ballimpact.jpg">ballimpact.jpg</a>
      <a href="image0_0000.jpg">image0_0000.jpg</a>
      <a href="image.txt">image.txt</a>`;
    expect(parseListing(html)).toEqual([
      'ballimpact.jpg',
      'image0_0000.jpg',
      'image1_0000.jpg',
    ]);
  });
});
