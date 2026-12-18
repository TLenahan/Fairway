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
  videoPair,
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

/** One video, the impact frames and the Live view: easy shares to check. */
const THREE: WallLayout = {
  slots: [
    { panel: 'down_the_line', share: 0.28 },
    { panel: 'impact', share: 0.22 },
    { panel: 'live', share: 0.5 },
  ],
};

describe('wall layout', () => {
  it('opens with both swing videos side by side, the impact frames and the Live view beside', () => {
    expect(DEFAULT_WALL_LAYOUT.slots.map((s) => s.panel)).toEqual([
      'down_the_line',
      'face_on',
      'impact',
      'live',
    ]);
    expect(total(DEFAULT_WALL_LAYOUT)).toBeCloseTo(1);
    expect(hiddenPanels(DEFAULT_WALL_LAYOUT)).toEqual([]);
  });

  it('knows when the two swing videos are neighbours, for the controls between them', () => {
    expect(videoPair('down_the_line', 'face_on')).toBe(true);
    expect(videoPair('face_on', 'down_the_line')).toBe(true);
    expect(videoPair('down_the_line', 'live')).toBe(false);
    expect(videoPair('face_on', undefined)).toBe(false);
  });

  it('moves a panel left or right, and not past either end', () => {
    const moved = movePanel(THREE, 'impact', -1);
    expect(moved.slots.map((s) => s.panel)).toEqual([
      'impact',
      'down_the_line',
      'live',
    ]);
    expect(movePanel(moved, 'impact', -1)).toBe(moved);
    expect(movePanel(moved, 'live', 1)).toBe(moved);
  });

  it('hides a panel and lets the others fill its width', () => {
    const hidden = hidePanel(THREE, 'live');
    expect(hidden.slots.map((s) => s.panel)).toEqual([
      'down_the_line',
      'impact',
    ]);
    expect(hidden.slots[0].share).toBeCloseTo(0.56);
    expect(total(hidden)).toBeCloseTo(1);
  });

  it('adds a panel back on the right at an even share', () => {
    const shown = showPanel(THREE, 'face_on');
    expect(shown.slots.map((s) => s.panel)).toEqual([
      'down_the_line',
      'impact',
      'live',
      'face_on',
    ]);
    expect(shown.slots[3].share).toBeCloseTo(0.25);
    expect(total(shown)).toBeCloseTo(1);
    expect(showPanel(shown, 'face_on')).toBe(shown);
  });

  it('drags a divider between two panels, never below the narrowest share', () => {
    const wider = moveDivider(THREE, 0, 0.1);
    expect(wider.slots[0].share).toBeCloseTo(0.38);
    expect(wider.slots[1].share).toBeCloseTo(0.12);
    expect(total(wider)).toBeCloseTo(1);
    const squeezed = moveDivider(THREE, 0, 5);
    expect(squeezed.slots[1].share).toBeCloseTo(MIN_SHARE);
    expect(moveDivider(THREE, 2, 0.1)).toBe(THREE);
  });

  it('keeps the layout in this browser and reads it back', () => {
    const storage = memory();
    const layout = hidePanel(DEFAULT_WALL_LAYOUT, 'live');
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
            { panel: 'live', share: 2 },
          ],
        }),
      ),
    );
    expect(layout.slots.map((s) => s.panel)).toEqual(['impact', 'live']);
    expect(total(layout)).toBeCloseTo(1);
  });
});
