/**
 * The golfer this hub is for (Tim, 2026-12-18: 6' ¾"). Turns body-relative
 * lengths from the swing tracking into inches.
 */
export const GOLFER_HEIGHT_IN = 72.75;

/**
 * Shoulder joint to shoulder joint as a share of standing height: about
 * 0.23 for adult men (biacromial breadth). An average, so inches are close,
 * not exact.
 */
const SHOULDER_SHARE = 0.23;

/** A length in shoulder widths, in inches. */
export const shouldersToInches = (shoulders: number): number =>
  shoulders * SHOULDER_SHARE * GOLFER_HEIGHT_IN;
