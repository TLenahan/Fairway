import { z } from 'zod';

/**
 * The Wall view's layout: which panels show, in what order left to right, and
 * how wide each is. Yours to change on the screen, kept in this browser, so
 * each monitor keeps its own.
 */

export const WALL_PANELS = [
  'down_the_line',
  'face_on',
  'impact',
  'live',
] as const;
export type WallPanel = (typeof WALL_PANELS)[number];

export const WALL_PANEL_LABEL: Record<WallPanel, string> = {
  down_the_line: 'Down the line video',
  face_on: 'Face on video',
  impact: 'Impact frames',
  live: 'Live view',
};

const PanelSlotSchema = z.object({
  panel: z.enum(WALL_PANELS),
  /** share of the width; the shares of the shown panels add up to 1 */
  share: z.number().positive(),
});
export type PanelSlot = z.infer<typeof PanelSlotSchema>;

const WallLayoutSchema = z.object({ slots: z.array(PanelSlotSchema) });
export type WallLayout = z.infer<typeof WallLayoutSchema>;

/** No panel gets narrower than this share of the screen. */
export const MIN_SHARE = 0.08;

/**
 * Both swing videos side by side with their controls between them, the
 * impact frames, then the Live view (Tim, 2026-12-18).
 */
export const DEFAULT_WALL_LAYOUT: WallLayout = {
  slots: [
    { panel: 'down_the_line', share: 0.2 },
    { panel: 'face_on', share: 0.2 },
    { panel: 'impact', share: 0.16 },
    { panel: 'live', share: 0.44 },
  ],
};

const VIDEO_PANELS: WallPanel[] = ['down_the_line', 'face_on'];

/** Whether two neighbouring panels are the two swing videos, in either order. */
export function videoPair(left: WallPanel, right: WallPanel | undefined): boolean {
  return (
    right !== undefined &&
    left !== right &&
    VIDEO_PANELS.includes(left) &&
    VIDEO_PANELS.includes(right)
  );
}

/** Shares scaled to add up to 1, each panel once. */
function normalize(slots: PanelSlot[]): WallLayout {
  const seen = new Set<WallPanel>();
  const unique = slots.filter((slot) => {
    if (seen.has(slot.panel)) return false;
    seen.add(slot.panel);
    return true;
  });
  const total = unique.reduce((sum, slot) => sum + slot.share, 0);
  if (total <= 0) return { slots: [] };
  return {
    slots: unique.map((slot) => ({ ...slot, share: slot.share / total })),
  };
}

/** Panels not on screen, in the order they can be added. */
export function hiddenPanels(layout: WallLayout): WallPanel[] {
  return WALL_PANELS.filter(
    (panel) => !layout.slots.some((slot) => slot.panel === panel),
  );
}

/** Moves a panel one place left (-1) or right (+1). */
export function movePanel(
  layout: WallLayout,
  panel: WallPanel,
  direction: -1 | 1,
): WallLayout {
  const at = layout.slots.findIndex((slot) => slot.panel === panel);
  const to = at + direction;
  if (at < 0 || to < 0 || to >= layout.slots.length) return layout;
  const slots = [...layout.slots];
  [slots[at], slots[to]] = [slots[to], slots[at]];
  return { slots };
}

/** Takes a panel off the screen; the others widen to fill it. */
export function hidePanel(layout: WallLayout, panel: WallPanel): WallLayout {
  return normalize(layout.slots.filter((slot) => slot.panel !== panel));
}

/** Puts a panel back on the right, at an even share. */
export function showPanel(layout: WallLayout, panel: WallPanel): WallLayout {
  if (layout.slots.some((slot) => slot.panel === panel)) return layout;
  const share = 1 / (layout.slots.length + 1);
  return normalize([
    ...layout.slots.map((slot) => ({
      ...slot,
      share: slot.share * (1 - share),
    })),
    { panel, share },
  ]);
}

/**
 * Drags the divider after slot `index` by `delta` of the screen's width: the
 * panel on its left grows by what the one on its right gives up, and neither
 * goes below MIN_SHARE.
 */
export function moveDivider(
  layout: WallLayout,
  index: number,
  delta: number,
): WallLayout {
  const left = layout.slots[index];
  const right = layout.slots[index + 1];
  if (!left || !right) return layout;
  const pair = left.share + right.share;
  const share = Math.min(
    pair - MIN_SHARE,
    Math.max(MIN_SHARE, left.share + delta),
  );
  const slots = [...layout.slots];
  slots[index] = { ...left, share };
  slots[index + 1] = { ...right, share: pair - share };
  return { slots };
}

const STORAGE_KEY = 'fairway.wall.layout';

/** The saved layout, or the default when none is saved or it no longer reads. */
export function loadWallLayout(
  storage: Pick<Storage, 'getItem'> = localStorage,
): WallLayout {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_WALL_LAYOUT;
    const parsed = WallLayoutSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return DEFAULT_WALL_LAYOUT;
    const layout = normalize(parsed.data.slots);
    return layout.slots.length > 0 ? layout : DEFAULT_WALL_LAYOUT;
  } catch {
    return DEFAULT_WALL_LAYOUT;
  }
}

export function saveWallLayout(
  layout: WallLayout,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(layout));
}
