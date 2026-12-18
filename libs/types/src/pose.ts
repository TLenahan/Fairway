import { z } from 'zod';

/* ─────────────────────── swing pose (Phase 3, tracked on the iPhone) ──────────────────────
   The camera phone runs Apple Vision's body pose over the swing in each clip
   it sends, and posts the joints to the hub against that clip. Tracking runs
   on the phone, not the hub, so a Raspberry Pi hub only stores and draws it.

   Points are normalised to the upright video frame, origin top-left, so they
   draw straight over the clip as the browser shows it. Hands come from the
   wrist joints: Vision's own hand pose fails on two hands overlapping on a
   grip (VIDEO_TRACKING_RESEARCH.md). */

/** Vision's body joints, in the order each frame's `points` lists them. */
export const BODY_JOINTS = [
  'nose',
  'leftEye',
  'rightEye',
  'leftEar',
  'rightEar',
  'neck',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftWrist',
  'rightWrist',
  'root',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
] as const;
export type BodyJoint = (typeof BODY_JOINTS)[number];

/** Lines drawn between joints to show the skeleton. */
export const BODY_BONES: readonly [BodyJoint, BodyJoint][] = [
  ['nose', 'neck'],
  ['neck', 'leftShoulder'],
  ['neck', 'rightShoulder'],
  ['leftShoulder', 'leftElbow'],
  ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'],
  ['rightElbow', 'rightWrist'],
  ['neck', 'root'],
  ['root', 'leftHip'],
  ['root', 'rightHip'],
  ['leftHip', 'leftKnee'],
  ['leftKnee', 'leftAnkle'],
  ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'],
];

const unit = z.number().min(0).max(1);

export const PoseFrameSchema = z.object({
  /** milliseconds from the clip's first frame */
  t: z.number().min(0),
  /**
   * `[x, y, confidence]` for each of BODY_JOINTS in order, so 57 numbers. A
   * joint Vision did not find is `[0, 0, 0]`. Null when no body was found.
   */
  points: z.array(unit).length(BODY_JOINTS.length * 3).nullable(),
});
export type PoseFrame = z.infer<typeof PoseFrameSchema>;

/** Most frames a pose may hold: 10 s at 240 fps, far above a 3.5 s window. */
export const MAX_POSE_FRAMES = 2400;

export const SwingPoseSchema = z.object({
  model: z.literal('apple-vision-body-2d'),
  /** frames per second the tracking sampled, at most the clip's own */
  fps: z.number().positive(),
  /** the upright frame's size in pixels, which the points are fractions of */
  width: z.number().positive(),
  height: z.number().positive(),
  /** how long tracking took on the phone, for judging whether it keeps up */
  analysisMs: z.number().min(0),
  /** in time order, each later than the last: the overlay searches them */
  frames: z
    .array(PoseFrameSchema)
    .max(MAX_POSE_FRAMES)
    .refine((frames) => frames.every((f, i) => i === 0 || f.t > frames[i - 1].t), {
      message: 'frames must run forward in time',
    }),
});
export type SwingPose = z.infer<typeof SwingPoseSchema>;
