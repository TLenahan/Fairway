import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readStrike } from './strike';

/**
 * The first shot with a known strike: 7 iron, 2026-12-17, foot powder on the
 * face. The mark sat ~11 mm toward the heel from the centre of the scoring
 * lines, about mid-height (Tim's photo). First 9 frames of each camera.
 */
const SPRAY_HEEL_11MM = join(__dirname, 'fixtures/spray-heel-11mm');

const load = (dir: string): { name: string; bytes: Buffer }[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.jpg'))
    .map((name) => ({ name, bytes: readFileSync(join(dir, name)) }));

describe('readStrike', () => {
  it('reads both cameras at the first frame the ball moves', () => {
    const reading = readStrike(load(SPRAY_HEEL_11MM));
    expect(reading?.cameras.map((c) => [c.camera, c.frame])).toEqual([
      ['0', 'image0_0007.jpg'],
      ['1', 'image1_0007.jpg'],
    ]);
    // Uncalibrated scale: pinned so a detector change that moves it shows up.
    expect(reading?.toeMm).toBeCloseTo(-16.9, 0);
    // The two cameras agree to within a few mm.
    const [a, b] = reading?.cameras.map((c) => c.toeMm) ?? [];
    expect(Math.abs(a - b)).toBeLessThan(6);
  });

  it('drops a camera whose frames do not decode, and reads none from none', () => {
    const frames = load(SPRAY_HEEL_11MM).map((f) =>
      f.name.startsWith('image1_') ? { ...f, bytes: Buffer.from('not a jpeg') } : f,
    );
    expect(readStrike(frames)?.cameras.map((c) => c.camera)).toEqual(['0']);
    expect(readStrike([{ name: 'ballimpact.jpg', bytes: Buffer.from('x') }])).toBeNull();
  });

  it('gives no reading before the ball moves', () => {
    const still = load(SPRAY_HEEL_11MM).filter((f) => !/_000[78]\.jpg$/.test(f.name));
    expect(readStrike(still)).toBeNull();
  });
});
