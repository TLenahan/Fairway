import {
  DEFAULT_WALL_LAYOUT,
  MIN_SHARE,
  WallLayout,
  hiddenPanels,
  hidePanel,
  loadWallLayout,
  moveDivider,
  movePanel,
  saveWallLayout,
  showPanel,
} from './wall-layout';

const total = (layout: WallLayout): number =>
  layout.slots.reduce((sum, slot) => sum + slot.share, 0);

const memory = (initial: string | null = null) => {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
};

describe('wall layout', () => {
  it('opens with the swing video and impact frames side by side, numbers beside', () => {
    expect(DEFAULT_WALL_LAYOUT.slots.map((s) => s.panel)).toEqual([
      'down_the_line',
      'impact',
      'numbers',
    ]);
    expect(total(DEFAULT_WALL_LAYOUT)).toBeCloseTo(1);
    expect(hiddenPanels(DEFAULT_WALL_LAYOUT)).toEqual(['face_on']);
  });

  it('moves a panel left or right, and not past either end', () => {
    const moved = movePanel(DEFAULT_WALL_LAYOUT, 'impact', -1);
    expect(moved.slots.map((s) => s.panel)).toEqual([
      'impact',
      'down_the_line',
      'numbers',
    ]);
    expect(movePanel(moved, 'impact', -1)).toBe(moved);
    expect(movePanel(moved, 'numbers', 1)).toBe(moved);
  });

  it('hides a panel and lets the others fill its width', () => {
    const hidden = hidePanel(DEFAULT_WALL_LAYOUT, 'numbers');
    expect(hidden.slots.map((s) => s.panel)).toEqual([
      'down_the_line',
      'impact',
    ]);
    expect(hidden.slots[0].share).toBeCloseTo(0.5);
    expect(total(hidden)).toBeCloseTo(1);
  });

  it('adds a panel back on the right at an even share', () => {
    const shown = showPanel(DEFAULT_WALL_LAYOUT, 'face_on');
    expect(shown.slots.map((s) => s.panel)).toEqual([
      'down_the_line',
      'impact',
      'numbers',
      'face_on',
    ]);
    expect(shown.slots[3].share).toBeCloseTo(0.25);
    expect(total(shown)).toBeCloseTo(1);
    expect(showPanel(shown, 'face_on')).toBe(shown);
  });

  it('drags a divider between two panels, never below the narrowest share', () => {
    const wider = moveDivider(DEFAULT_WALL_LAYOUT, 0, 0.1);
    expect(wider.slots[0].share).toBeCloseTo(0.52);
    expect(wider.slots[1].share).toBeCloseTo(0.32);
    expect(total(wider)).toBeCloseTo(1);
    const squeezed = moveDivider(DEFAULT_WALL_LAYOUT, 0, 5);
    expect(squeezed.slots[1].share).toBeCloseTo(MIN_SHARE);
    expect(moveDivider(DEFAULT_WALL_LAYOUT, 2, 0.1)).toBe(DEFAULT_WALL_LAYOUT);
  });

  it('keeps the layout in this browser and reads it back', () => {
    const storage = memory();
    const layout = hidePanel(DEFAULT_WALL_LAYOUT, 'numbers');
    saveWallLayout(layout, storage);
    expect(loadWallLayout(storage)).toEqual(layout);
  });

  it('falls back to the default for nothing saved, a broken save or an empty one', () => {
    expect(loadWallLayout(memory())).toBe(DEFAULT_WALL_LAYOUT);
    expect(loadWallLayout(memory('{not json'))).toBe(DEFAULT_WALL_LAYOUT);
    expect(
      loadWallLayout(memory('{"slots":[{"panel":"gopro","share":1}]}')),
    ).toBe(DEFAULT_WALL_LAYOUT);
    expect(loadWallLayout(memory('{"slots":[]}'))).toBe(DEFAULT_WALL_LAYOUT);
  });

  it('reads a save with repeated panels or loose shares as each panel once, adding to 1', () => {
    const layout = loadWallLayout(
      memory(
        JSON.stringify({
          slots: [
            { panel: 'impact', share: 2 },
            { panel: 'impact', share: 1 },
            { panel: 'numbers', share: 2 },
          ],
        }),
      ),
    );
    expect(layout.slots.map((s) => s.panel)).toEqual(['impact', 'numbers']);
    expect(total(layout)).toBeCloseTo(1);
  });
});
