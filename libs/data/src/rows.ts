import {
  AnalysisRecord,
  AnalysisRecordSchema,
  Clip,
  ClipSchema,
  ImpactFrames,
  ImpactFramesSchema,
  Club,
  ClubSchema,
  DrillRep,
  DrillRepSchema,
  Session,
  SessionSchema,
  ShotRecord,
  ShotRecordSchema,
  WristSwingRecord,
  WristSwingRecordSchema,
} from '@golf/types';

/**
 * Raw SQLite row shapes (schema v1, migrations.ts) and the pure mapping
 * functions to the `@golf/types` domain objects. Every read is validated
 * through the contract Zod schema so a corrupt row fails loudly instead of
 * leaking bad data — and NULL columns stay `null`, never 0.
 */

export interface ClubRow {
  id: string;
  name: string;
  category: string;
  sensor_mode: string;
  swing_tag: string | null;
  loft_deg: number | null;
  notes: string | null;
  tracer_color: string | null;
  focus_note: string | null;
  archived: number;
  created_at: number;
}

export function mapClubRow(row: ClubRow): Club {
  return ClubSchema.parse({
    id: row.id,
    name: row.name,
    category: row.category,
    sensorMode: row.sensor_mode,
    swingTag: row.swing_tag,
    loftDeg: row.loft_deg,
    notes: row.notes,
    tracerColor: row.tracer_color ?? null,
    focusNote: row.focus_note ?? null,
    archived: row.archived === 1,
    createdAt: row.created_at,
  });
}

export interface SessionRow {
  id: string;
  name: string | null;
  notes: string | null;
  started_at: number;
  ended_at: number | null;
  altitude_m: number;
  temperature_c: number | null;
  env_preset: string | null;
  default_intent: string;
  focus_club_id: string | null;
  visit_kind: string | null;
  visit_index: number | null;
  cue_id: string | null;
  cue_in_head: string | null;
  first_seen_at: number | null;
  created_at: number;
}

export function mapSessionRow(row: SessionRow): Session {
  return SessionSchema.parse({
    id: row.id,
    name: row.name,
    notes: row.notes,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    environment: {
      altitudeM: row.altitude_m,
      temperatureC: row.temperature_c,
      presetName: row.env_preset,
    },
    defaultIntent: row.default_intent,
    focusClubId: row.focus_club_id,
    visitKind: row.visit_kind,
    visitIndex: row.visit_index,
    cueId: row.cue_id,
    cueInHead: row.cue_in_head,
    firstSeenAt: row.first_seen_at ?? null,
    createdAt: row.created_at,
  });
}

export interface ShotRow {
  id: string;
  session_id: string;
  club_id: string;
  shot_guid: string;
  captured_at: number;
  impact_timestamp: number;
  discarded: number;
  intent: string;
  warmup: number;
  call_height: string;
  call_target_m: number | null;
  guess_side: string | null;
  guess_depth: string | null;
  show_after: string;
  ball_model: string | null;
  ball_temp_c: number | null;
  visit_ball: number | null;
  test_ball: number;
  wedge_target_id: string | null;
  handedness: string;
  // MEASURED (SI; NULL = not measured, never 0)
  ball_speed_ms: number;
  launch_angle_deg: number;
  launch_direction_deg: number;
  backspin_rpm: number;
  sidespin_rpm: number;
  rollspin_rpm: number;
  club_speed_ms: number | null;
  club_path_deg: number | null;
  face_angle_deg: number | null;
  attack_angle_deg: number | null;
  loft_deg: number | null;
  lie_deg: number | null;
  face_impact_h_mm: number | null;
  face_impact_v_mm: number | null;
  // assurance (auditable null-reason per club metric)
  assurance_spin: number;
  assurance_clubspeed: number;
  assurance_clubpath: number;
  assurance_faceangle: number;
  assurance_attackangle: number;
  assurance_loftangle: number;
  assurance_lieangle: number;
  assurance_faceimpact_lateral: number;
  assurance_faceimpact_vertical: number;
  club_calc_method: number | null;
  // DERIVED
  smash_factor: number | null;
  shot_img_path: string | null;
  // COMPUTED (FlightModel; NULL until computed)
  carry_m: number | null;
  total_m: number | null;
  apex_m: number | null;
  descent_deg: number | null;
  flight_time_s: number | null;
  offline_m: number | null;
  curve_m: number | null;
  rollout_m: number | null;
  landing_x_m: number | null;
  landing_z_m: number | null;
  flight_path_json: string | null;
  wrist_json: string | null;
  raw_json: string;
}

/**
 * Column view → `ShotRecord`. `flight` is null exactly when `carry_m` IS NULL
 * (the computed columns are written atomically, so `carry_m` is the sentinel).
 */
export function mapShotRow(row: ShotRow): ShotRecord {
  return ShotRecordSchema.parse({
    id: row.id,
    sessionId: row.session_id,
    clubId: row.club_id,
    shotGuid: row.shot_guid,
    capturedAt: row.captured_at,
    discarded: row.discarded === 1,
    intent: row.intent,
    warmup: row.warmup === 1,
    callHeight: row.call_height,
    callTargetM: row.call_target_m,
    guessSide: row.guess_side,
    guessDepth: row.guess_depth,
    showAfter: row.show_after,
    ballModel: row.ball_model,
    ballTempC: row.ball_temp_c,
    visitBall: row.visit_ball,
    testBall: row.test_ball === 1,
    wedgeTargetId: row.wedge_target_id,
    measured: {
      shotGuid: row.shot_guid,
      handedness: row.handedness,
      impactTimestamp: row.impact_timestamp,
      ball: {
        speedMs: row.ball_speed_ms,
        launchAngleDeg: row.launch_angle_deg,
        launchDirectionDeg: row.launch_direction_deg,
        backspinRpm: row.backspin_rpm,
        sidespinRpm: row.sidespin_rpm,
        rollspinRpm: row.rollspin_rpm,
        spinAssurance: row.assurance_spin,
      },
      club: {
        speedMs: row.club_speed_ms,
        pathDeg: row.club_path_deg,
        faceAngleDeg: row.face_angle_deg,
        attackAngleDeg: row.attack_angle_deg,
        loftDeg: row.loft_deg,
        lieDeg: row.lie_deg,
        faceImpactHMm: row.face_impact_h_mm,
        faceImpactVMm: row.face_impact_v_mm,
      },
      assurance: {
        spin: row.assurance_spin,
        clubSpeed: row.assurance_clubspeed,
        clubPath: row.assurance_clubpath,
        faceAngle: row.assurance_faceangle,
        attackAngle: row.assurance_attackangle,
        loftAngle: row.assurance_loftangle,
        lieAngle: row.assurance_lieangle,
        faceImpactLateral: row.assurance_faceimpact_lateral,
        faceImpactVertical: row.assurance_faceimpact_vertical,
        clubCalcMethod: row.club_calc_method,
      },
      smashFactor: row.smash_factor,
      shotImgPath: row.shot_img_path,
    },
    flight:
      row.carry_m === null
        ? null
        : {
            path: JSON.parse(row.flight_path_json ?? '[]') as unknown,
            carryM: row.carry_m,
            totalM: row.total_m,
            apexM: row.apex_m,
            descentDeg: row.descent_deg,
            flightTimeS: row.flight_time_s,
            offlineM: row.offline_m,
            curveM: row.curve_m,
            landing: { x: row.landing_x_m, z: row.landing_z_m },
            rolloutM: row.rollout_m,
            computed: true,
          },
    wrist: row.wrist_json ? (JSON.parse(row.wrist_json) as unknown) : undefined,
  });
}

export interface AnalysisRow {
  id: string;
  session_id: string;
  scope: string;
  model: string;
  created_at: number;
  verdict_json: string;
  narrative: string;
  input_summary_json: string;
}

/** Reads validate against `AnalysisRecordSchema` (contract rule). */
export function mapAnalysisRow(row: AnalysisRow): AnalysisRecord {
  return AnalysisRecordSchema.parse({
    id: row.id,
    sessionId: row.session_id,
    scope: row.scope,
    model: row.model,
    createdAt: row.created_at,
    verdict: JSON.parse(row.verdict_json) as unknown,
    narrative: row.narrative,
    inputSummary: JSON.parse(row.input_summary_json) as unknown,
  });
}

export interface DrillRepRow {
  id: string;
  club_id: string;
  rung: string;
  shot_id: string | null;
  t_ms: number;
  top_angle_deg: number;
  top_extension_deg: number | null;
  backswing_ms: number;
  downswing_ms: number;
  target_angle_deg: number | null;
  outcome: string;
  carry_m: number | null;
  created_at: number;
}

export function mapDrillRepRow(row: DrillRepRow): DrillRep {
  return DrillRepSchema.parse({
    id: row.id,
    clubId: row.club_id,
    rung: row.rung,
    shotId: row.shot_id,
    tMs: row.t_ms,
    topAngleDeg: row.top_angle_deg,
    topExtensionDeg: row.top_extension_deg,
    backswingMs: row.backswing_ms,
    downswingMs: row.downswing_ms,
    targetAngleDeg: row.target_angle_deg,
    outcome: row.outcome,
    carryM: row.carry_m,
    createdAt: row.created_at,
  });
}

export interface WristSwingRow {
  id: string;
  session_id: string;
  t_impact_ms: number;
  coach_json: string;
  created_at: number;
}

export function mapWristSwingRow(row: WristSwingRow): WristSwingRecord {
  return WristSwingRecordSchema.parse({
    id: row.id,
    sessionId: row.session_id,
    tImpactMs: row.t_impact_ms,
    coach: JSON.parse(row.coach_json) as unknown,
    createdAt: row.created_at,
  });
}

export interface ClipRow {
  id: string;
  shot_id: string;
  session_id: string;
  source: string;
  view: string;
  path: string;
  bytes: number;
  duration_ms: number;
  fps: number;
  width: number;
  height: number;
  sync: string;
  impact_offset_ms: number | null;
  captured_at: number;
  created_at: number;
}

/** Column view → `Clip`. */
export function mapClipRow(row: ClipRow): Clip {
  return ClipSchema.parse({
    id: row.id,
    shotId: row.shot_id,
    sessionId: row.session_id,
    source: row.source,
    view: row.view,
    path: row.path,
    bytes: row.bytes,
    durationMs: row.duration_ms,
    fps: row.fps,
    width: row.width,
    height: row.height,
    sync: row.sync,
    impactOffsetMs: row.impact_offset_ms,
    capturedAt: row.captured_at,
    createdAt: row.created_at,
  });
}

export interface ImpactFramesRow {
  id: string;
  shot_id: string;
  session_id: string;
  path: string;
  frames_json: string;
  bytes: number;
  images_at: number;
  captured_at: number;
  created_at: number;
}

/** Column view → `ImpactFrames`. */
export function mapImpactFramesRow(row: ImpactFramesRow): ImpactFrames {
  return ImpactFramesSchema.parse({
    id: row.id,
    shotId: row.shot_id,
    sessionId: row.session_id,
    path: row.path,
    frames: JSON.parse(row.frames_json) as unknown,
    bytes: row.bytes,
    imagesAt: row.images_at,
    capturedAt: row.captured_at,
    createdAt: row.created_at,
  });
}
