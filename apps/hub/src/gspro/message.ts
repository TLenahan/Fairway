import { z } from 'zod';

/**
 * GSPro Open Connect API v1 — the JSON a launch monitor sends GSPConnect over
 * a plain TCP socket (default port 921), and what GSPro answers.
 * Source: https://gsprogolf.com/GSProConnectV1.html
 *
 * The official page lists field names and which are required, but no units
 * or sign conventions. With `Units: "Yards"` the community convention (and
 * every shipping connector) is mph / rpm / degrees, yards for distances, and
 * positive HLA / SpinAxis / SideSpin = right. The VIEW Air comparison in
 * handoff/GSPRO_CLOUD.md is what confirms the sign on real hardware.
 *
 * Framing: none. Each message is one bare JSON object written to the socket;
 * replies arrive the same way and may be concatenated (see json-stream.ts).
 */
export const GSPRO_PORT = 921;
export const GSPRO_API_VERSION = '1';

const finite = z.number().finite();

export const BallDataSchema = z
  .object({
    Speed: finite.positive(), // mph
    SpinAxis: finite.min(-90).max(90), // deg, + = tilted right (fade for RH)
    TotalSpin: finite.min(0), // rpm
    // v1 lets BackSpin + SideSpin stand in for TotalSpin + SpinAxis; this
    // schema validates what the relay sends, which is always total + axis.
    BackSpin: finite.optional(), // rpm
    SideSpin: finite.optional(), // rpm, + = right
    HLA: finite.min(-90).max(90), // deg, + = right of target
    VLA: finite.min(-90).max(90), // deg
    CarryDistance: finite.optional(), // yd — never sent by the relay
  })
  .strict();
export type BallData = z.infer<typeof BallDataSchema>;

export const ClubDataSchema = z
  .object({
    Speed: finite.optional(), // mph
    AngleOfAttack: finite.optional(),
    FaceToTarget: finite.optional(),
    Lie: finite.optional(),
    Loft: finite.optional(),
    Path: finite.optional(),
    SpeedAtImpact: finite.optional(),
    VerticalFaceImpact: finite.optional(),
    HorizontalFaceImpact: finite.optional(),
    ClosureRate: finite.optional(),
  })
  .strict();
export type ClubData = z.infer<typeof ClubDataSchema>;

export const ShotDataOptionsSchema = z
  .object({
    ContainsBallData: z.boolean(),
    ContainsClubData: z.boolean(),
    LaunchMonitorIsReady: z.boolean().optional(),
    LaunchMonitorBallDetected: z.boolean().optional(),
    IsHeartBeat: z.boolean().optional(),
  })
  .strict();
export type ShotDataOptions = z.infer<typeof ShotDataOptionsSchema>;

export const OpenConnectMessageSchema = z
  .object({
    DeviceID: z.string().min(1),
    Units: z.literal('Yards').optional(),
    ShotNumber: z.number().int().nonnegative(),
    APIversion: z.literal(GSPRO_API_VERSION),
    BallData: BallDataSchema.optional(),
    ClubData: ClubDataSchema.optional(),
    ShotDataOptions: ShotDataOptionsSchema,
  })
  .strict()
  .superRefine((msg, ctx) => {
    const opts = msg.ShotDataOptions;
    if (opts.ContainsBallData && !msg.BallData) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BallData'],
        message: 'ContainsBallData is true but BallData is missing',
      });
    }
    if (opts.ContainsClubData && !msg.ClubData) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ClubData'],
        message: 'ContainsClubData is true but ClubData is missing',
      });
    }
    if (opts.IsHeartBeat && (opts.ContainsBallData || opts.ContainsClubData)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ShotDataOptions', 'IsHeartBeat'],
        message: 'a heartbeat must not carry ball or club data',
      });
    }
  });
export type OpenConnectMessage = z.infer<typeof OpenConnectMessageSchema>;

/** 200 = shot received, 201 = player information, 5xx = failure. */
export const GsproResponseSchema = z
  .object({
    Code: z.number().int(),
    Message: z.string().optional(),
    Player: z
      .object({
        Handed: z.string().optional(),
        Club: z.string().optional(),
        DistanceToTarget: z.number().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();
export type GsproResponse = z.infer<typeof GsproResponseSchema>;
