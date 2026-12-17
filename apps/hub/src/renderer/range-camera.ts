/**
 * The camera for the range view: raised up behind the ball, looking down the
 * target line. World units are yards — x downrange, y up, z right — and the
 * projection is a plain pinhole, so distance lines bunch toward the horizon
 * the way a real range does.
 */
export interface RangeCamera {
  /** yards behind the ball */
  back: number;
  /** eye height, yards */
  height: number;
  /** yards left (−) or right (+) of the target line */
  side: number;
  /** focal length, pixels */
  focal: number;
  horizonY: number;
  centerX: number;
}

export interface WorldPoint {
  x: number;
  y: number;
  z: number;
}

export const CAMERA_BACK_YD = 45;
export const CAMERA_HEIGHT_YD = 16;
/**
 * Off to the left of the line, like a tower camera beside the tee: straight
 * behind the ball, a flight going away from the lens collapses into a spike;
 * from a few yards over it bends across the frame and reads as an arc.
 */
export const CAMERA_SIDE_YD = -9;
/** downrange distance that sits in the middle of the frame */
const AIM_YD = 140;
/** bottom margin under the ball, top margin over the apex (pixels) */
const BOTTOM = 10;
const TOP = 26;
const SIDE = 18;
/** the climb a frame always has room for (a few yards over the eye line at 120 yards) */
const MIN_CLIMB = 0.06;

export function project(
  camera: RangeCamera,
  p: WorldPoint,
): { sx: number; sy: number } {
  const depth = Math.max(0.5, p.x + camera.back);
  return {
    sx: camera.centerX + (camera.focal * (p.z - camera.side)) / depth,
    sy: camera.horizonY + (camera.focal * (camera.height - p.y)) / depth,
  };
}

/**
 * Frame the shot: the ball on the bottom edge, the highest point of any
 * flight on the top edge, and the horizon wherever those two put it. A wide
 * miss narrows the lens instead; the ball then stays on the bottom edge and
 * the flight sits lower in the frame.
 */
export function fitCamera(
  width: number,
  height: number,
  points: WorldPoint[],
): RangeCamera {
  const back = CAMERA_BACK_YD;
  const eye = CAMERA_HEIGHT_YD;
  let climb = MIN_CLIMB;
  for (const p of points) {
    const depth = p.x + back;
    if (depth > 0) climb = Math.max(climb, (p.y - eye) / depth);
  }
  let focal = (height - BOTTOM - TOP) / (eye / back + climb);
  for (const p of points) {
    const depth = p.x + back;
    const lateral = Math.abs(p.z - CAMERA_SIDE_YD) + Math.abs(CAMERA_SIDE_YD);
    if (depth > 0) {
      focal = Math.min(focal, ((width / 2 - SIDE) * depth) / lateral);
    }
  }
  focal = Math.max(1, focal);
  return {
    back,
    height: eye,
    side: CAMERA_SIDE_YD,
    focal,
    horizonY: height - BOTTOM - (focal * eye) / back,
    // the target line crosses the middle of the frame at the aim distance
    centerX: width / 2 + (focal * CAMERA_SIDE_YD) / (AIM_YD + back),
  };
}
