import type { ShowAfter } from '@golf/types';

import { splitHidden } from './reveal';

const row = (id: string, capturedAt: number, showAfter: ShowAfter) => ({
  id,
  capturedAt,
  showAfter,
});

describe('splitHidden', () => {
  it('hides after-visit balls captured since the last show, never after-ball ones', () => {
    const shots = [
      row('d', 400, 'visit'),
      row('c', 300, 'ball'),
      row('b', 200, 'visit'),
      row('a', 100, 'visit'),
    ];
    const { shown, hidden } = splitHidden(shots, 150);
    expect(hidden.map((s) => s.id)).toEqual(['d', 'b']);
    expect(shown.map((s) => s.id)).toEqual(['c', 'a']);
  });

  it('shows everything once revealed after the last ball', () => {
    const shots = [row('a', 100, 'visit')];
    expect(splitHidden(shots, 100).hidden).toEqual([]);
  });
});
