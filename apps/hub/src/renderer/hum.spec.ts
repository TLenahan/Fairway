import {
  DEFAULT_PHRASES,
  humTimes,
  loadPhrases,
  phraseFits,
  syllables,
} from './hum';

describe('the hum (§12, a phrase per swing length)', () => {
  it('a syllable on each backswing beat over your backswing, the last on impact', () => {
    expect(
      humTimes({ rung: 'full', beats: 3, backswingMs: 720, downswingMs: 240 }),
    ).toEqual([0, 240, 480, 960]);
    expect(
      humTimes({ rung: 'low', beats: 1, backswingMs: 400, downswingMs: 240 }),
    ).toEqual([0, 640]);
  });

  it('every default phrase fits its swing: co-ca-co-la for the full', () => {
    expect(syllables(DEFAULT_PHRASES.full)).toEqual(['co', 'ca', 'co', 'la']);
    expect(phraseFits(DEFAULT_PHRASES.full, 'full')).toBe(true);
    expect(phraseFits(DEFAULT_PHRASES.mid, 'mid')).toBe(true);
    expect(phraseFits(DEFAULT_PHRASES.low, 'low')).toBe(true);
  });

  it('your own words, split on hyphens or spaces, must match the beats', () => {
    expect(phraseFits('one two three four', 'full')).toBe(true);
    expect(phraseFits('pa-ra-dise', 'full')).toBe(false);
    expect(phraseFits('pa-ra-dise', 'mid')).toBe(true);
  });

  it('with nothing saved, the defaults', () => {
    expect(loadPhrases()).toEqual(DEFAULT_PHRASES);
  });
});
