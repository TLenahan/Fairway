import { z } from 'zod';

/* ─────────────────────────── swing clips (Phase 2 capture) ────────────────────
   Capture is RETROSPECTIVE. Both candidate sources hold a rolling pre-roll —
   the phone's ring buffer, the GoPro's Hindsight — and are triggered *after*
   the ball is struck, at monitor time T. So the hub already knows which shot
   it is asking for when it asks.

   That is the difference from the wrist sensor. HackMotion streams on its own
   clock and its swings must be matched to shots by nearest-neighbour join
   (@golf/store, ±1.5 s). A clip is not joined: the hub mints a CaptureRequest
   naming the shot, hands it to a camera, and the camera returns bytes against
   that id. The association is assigned, and therefore exact.

   The rule that falls out: a clip with no live request is REJECTED, not
   guessed at. A clip filed against the wrong shot is worse than a missing one
   — every pose metric Phase 3 derives from it would be attributed to a swing
   that did not produce it. */

/** Where the bytes came from. Both are ring-buffer devices; see GOPRO_CAPTURE.md. */
export const ClipSourceSchema = z.enum(['phone', 'gopro']);
export type ClipSource = z.infer<typeof ClipSourceSchema>;

/** Camera placement. The two-view station runs both at once. */
export const ClipViewSchema = z.enum(['down_the_line', 'face_on']);
export type ClipView = z.infer<typeof ClipViewSchema>;

/**
 * Who the hub can ask for footage of a shot. The two video cameras, plus the
 * EYE MINI itself, whose own high-speed cameras save a few dozen stills around
 * impact (BUILD_SPEC A.9). Wider than `ClipSource` on purpose: the Mini's
 * answer is a set of frames, not a clip, and is filed as `ImpactFrames`.
 */
export const CaptureSourceSchema = z.enum(['phone', 'gopro', 'eye_mini']);
export type CaptureSource = z.infer<typeof CaptureSourceSchema>;

/** Where the capture looks from. `impact` is the Mini's view of the strike. */
export const CaptureViewSchema = z.enum(['down_the_line', 'face_on', 'impact']);
export type CaptureView = z.infer<typeof CaptureViewSchema>;

/**
 * How the clip's timeline was aligned to impact (Phase 0 audit, decision 6):
 * `fine` means impact audio located the frame; `coarse` means it did not and
 * the offset is the trigger-time estimate. Recorded rather than assumed so a
 * pose metric can say how well it knows where impact was.
 */
export const ClipSyncSchema = z.enum(['coarse', 'fine']);
export type ClipSync = z.infer<typeof ClipSyncSchema>;

/**
 * A capture the hub has asked for but not yet received. Lives in memory on
 * the hub only — an unfulfilled request is not history, and a camera that
 * misses its window should leave nothing behind.
 */
export const CaptureRequestSchema = z.object({
  id: z.string(),
  shotId: z.string(),
  sessionId: z.string(),
  source: CaptureSourceSchema,
  view: CaptureViewSchema,
  /** host clock at the moment the shot landed — the trigger instant */
  requestedAt: z.number(),
  /** after this the request is dead; a late clip is a clip about nothing */
  expiresAt: z.number(),
});
export type CaptureRequest = z.infer<typeof CaptureRequestSchema>;

export const ClipSchema = z.object({
  id: z.string(),
  /** the shot this clip is OF — assigned at request time, never inferred */
  shotId: z.string(),
  sessionId: z.string(),
  source: ClipSourceSchema,
  view: ClipViewSchema,
  /** path relative to the hub's clips dir; absolute paths would not survive a
      data-dir move, and the data dir is already a configurable (FAIRWAY_DATA_DIR) */
  path: z.string(),
  bytes: z.number(),
  durationMs: z.number(),
  fps: z.number(),
  width: z.number(),
  height: z.number(),
  sync: ClipSyncSchema,
  /**
   * Milliseconds from the first frame to impact — the frame Phase 3 measures
   * everything against. Null while unlocated: the NULL-never-0 rule applies
   * here as hard as it does to a sensor channel, because 0 is a real answer
   * (impact on the first frame) and "we don't know" is not.
   */
  impactOffsetMs: z.number().nullable(),
  /** host clock at the trigger, carried over from the request */
  capturedAt: z.number(),
  createdAt: z.number(),
});
export type Clip = z.infer<typeof ClipSchema>;

/* ─────────────────────── impact frames (EYE MINI, BUILD_SPEC A.9) ──────────────────────
   The Mini's two cameras save stills around impact into /SCAMIMG/CURRENT/ —
   `image0_*` / `image1_*` (one sequence per camera), `ball0_*` / `ball1_*`
   (ball crops) and `ballimpact.jpg` — and the next shot overwrites the lot.
   The hub pulls them right after each shot, against a capture request the
   same as a clip, so the set is assigned to its shot rather than matched by
   timing. Kept as the device's own JPEGs: they are labelled training data
   (every stickered shot pairs them with a measured face), and re-encoding
   would throw away exactly the detail that would be learned from. */

/** A frame's file name as the Mini serves it, and as it is kept on disk. */
export const ImpactFrameNameSchema = z
  .string()
  .regex(/^[a-z0-9_]+\.jpg$/, "frame names are the device's own *.jpg names");

export const ImpactFramesSchema = z.object({
  id: z.string(),
  /** the shot these frames are OF — assigned at request time, never inferred */
  shotId: z.string(),
  sessionId: z.string(),
  /** directory relative to the hub's clips dir, as for a clip */
  path: z.string(),
  /** file names in the directory, sorted */
  frames: z.array(ImpactFrameNameSchema).min(1),
  bytes: z.number(),
  /**
   * When the Mini wrote `ballimpact.jpg`, by the Mini's clock (ms). The fetch
   * checks it against the shot before keeping the set; kept so a set can be
   * audited against its shot later.
   */
  imagesAt: z.number(),
  /**
   * Heel/toe read off the frames (hub capture/eye-mini/strike.ts): ball centre
   * from the shaft line in the contact frame, mm, + toward the toe. AN
   * UNCALIBRATED ESTIMATE — 0 is not face centre. Null when no camera's
   * contact frame read cleanly, or for sets filed before schema v14.
   */
  strikeToeMm: z.number().nullable(),
  /** host clock at the trigger, carried over from the request */
  capturedAt: z.number(),
  createdAt: z.number(),
});
export type ImpactFrames = z.infer<typeof ImpactFramesSchema>;
