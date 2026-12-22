import {
  categoryToSensorMode,
  AnalysisRecord,
  Clip,
  ImpactFrames,
  Club,
  DataStore,
  DrillRep,
  CueRoleSchema,
  Experiment,
  ExperimentOptionSchema,
  FlightResult,
  Focus,
  FocusCue,
  MoveSchema,
  TargetFromSchema,
  MeasuredShot,
  PredictionSchema,
  Session,
  ShotRecord,
  ShowAfterSchema,
  WedgeTarget,
  WristSwingRecord,
} from '@golf/types';

import { SqlDatabase, SqlValue } from './database';
import {
  mapAnalysisRow,
  mapClipRow,
  mapImpactFramesRow,
  mapClubRow,
  mapDrillRepRow,
  mapSessionRow,
  mapShotRow,
  mapWristSwingRow,
  AnalysisRow,
  ClipRow,
  ImpactFramesRow,
  ClubRow,
  DrillRepRow,
  SessionRow,
  ShotRow,
  WristSwingRow,
} from './rows';

/** insertShot hit the shot_guid UNIQUE constraint — the shot already exists. */
export class DuplicateShotError extends Error {
  constructor(shotGuid: string) {
    super(`Shot already recorded: ${shotGuid}`);
    this.name = 'DuplicateShotError';
  }
}

export interface DataStoreOptions {
  now?(): number;
  newId?(): string;
}

const defaultNewId = (): string => {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && 'randomUUID' in cryptoApi) return cryptoApi.randomUUID();
  // Fallback for runtimes without WebCrypto (documented: time + random).
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/** A stored JSON list of numbers. */
function numbers(json: string): number[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) throw new Error(`not a list: ${json}`);
  const list: unknown[] = parsed;
  return list.map((x) => {
    if (typeof x !== 'number') throw new Error(`not a number list: ${json}`);
    return x;
  });
}

export function createDataStore(
  db: SqlDatabase,
  opts: DataStoreOptions = {},
): DataStore {
  const now = opts.now ?? Date.now;
  const newId = opts.newId ?? defaultNewId;

  async function getClub(id: string): Promise<Club> {
    const row = await db.getFirstAsync<ClubRow>(
      'SELECT * FROM clubs WHERE id = ?',
      [id],
    );
    if (!row) throw new Error(`Unknown club: ${id}`);
    return mapClubRow(row);
  }

  return {
    /* ── clubs ── */
    async createClub(input) {
      const club: Club = {
        ...input,
        id: newId(),
        createdAt: now(),
        sensorMode: categoryToSensorMode[input.category],
      };
      await db.runAsync(
        `INSERT INTO clubs (id, name, category, sensor_mode, swing_tag, loft_deg, notes, tracer_color, focus_note, archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          club.id,
          club.name,
          club.category,
          club.sensorMode,
          club.swingTag,
          club.loftDeg,
          club.notes,
          club.tracerColor,
          club.focusNote,
          club.archived ? 1 : 0,
          club.createdAt,
        ],
      );
      return club;
    },

    async updateClub(id, patch) {
      const current = await getClub(id);
      const next: Club = { ...current, ...patch, id: current.id };
      // category is the source of truth for sensorMode — re-derive on change
      if (patch.category && !patch.sensorMode) {
        next.sensorMode = categoryToSensorMode[next.category];
      }
      await db.runAsync(
        `UPDATE clubs SET name = ?, category = ?, sensor_mode = ?, swing_tag = ?,
           loft_deg = ?, notes = ?, tracer_color = ?, focus_note = ?, archived = ? WHERE id = ?`,
        [
          next.name,
          next.category,
          next.sensorMode,
          next.swingTag,
          next.loftDeg,
          next.notes,
          next.tracerColor,
          next.focusNote,
          next.archived ? 1 : 0,
          id,
        ],
      );
      return next;
    },

    async listClubs(listOpts) {
      const rows = await db.getAllAsync<ClubRow>(
        listOpts?.includeArchived
          ? 'SELECT * FROM clubs ORDER BY created_at ASC'
          : 'SELECT * FROM clubs WHERE archived = 0 ORDER BY created_at ASC',
      );
      return rows.map(mapClubRow);
    },

    async archiveClub(id) {
      await db.runAsync('UPDATE clubs SET archived = 1 WHERE id = ?', [id]);
    },

    /* ── sessions ── */
    async createSession(input) {
      const session: Session = {
        ...input,
        defaultIntent: input.defaultIntent ?? 'stock',
        focusClubId: input.focusClubId ?? null,
        visitKind: input.visitKind ?? null,
        visitIndex: input.visitIndex ?? null,
        cueId: input.cueId ?? null,
        cueInHead: null,
        firstSeenAt: null,
        id: newId(),
        createdAt: now(),
        endedAt: null,
      };
      await db.runAsync(
        `INSERT INTO sessions (id, name, notes, started_at, ended_at, altitude_m, temperature_c, env_preset, default_intent, focus_club_id, visit_kind, visit_index, cue_id, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          session.id,
          session.name,
          session.notes,
          session.startedAt,
          session.environment.altitudeM,
          session.environment.temperatureC,
          session.environment.presetName,
          session.defaultIntent,
          session.focusClubId,
          session.visitKind,
          session.visitIndex,
          session.cueId,
          session.createdAt,
        ],
      );
      return session;
    },

    async endSession(id, at) {
      await db.runAsync('UPDATE sessions SET ended_at = ? WHERE id = ?', [
        at ?? now(),
        id,
      ]);
      const row = await db.getFirstAsync<SessionRow>(
        'SELECT * FROM sessions WHERE id = ?',
        [id],
      );
      if (!row) throw new Error(`Unknown session: ${id}`);
      return mapSessionRow(row);
    },

    async setSessionFirstSeen(id, at) {
      await db.runAsync('UPDATE sessions SET first_seen_at = ? WHERE id = ?', [
        at,
        id,
      ]);
    },

    async getChoice(key) {
      const row = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM choices WHERE key = ?',
        [key],
      );
      return row?.value ?? null;
    },

    async setChoice(key, value) {
      await db.runAsync(
        `INSERT INTO choices (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
           updated_at = excluded.updated_at`,
        [key, value, now()],
      );
    },

    async clearSessionFocus(id) {
      await db.runAsync(
        'UPDATE sessions SET focus_club_id = NULL WHERE id = ?',
        [id],
      );
      const row = await db.getFirstAsync<SessionRow>(
        'SELECT * FROM sessions WHERE id = ?',
        [id],
      );
      if (!row) throw new Error(`Unknown session: ${id}`);
      return mapSessionRow(row);
    },

    async setSessionEnvironment(id, environment) {
      await db.runAsync(
        'UPDATE sessions SET altitude_m = ?, temperature_c = ?, env_preset = ? WHERE id = ?',
        [
          environment.altitudeM,
          environment.temperatureC,
          environment.presetName,
          id,
        ],
      );
    },

    async getSession(id) {
      const row = await db.getFirstAsync<SessionRow>(
        'SELECT * FROM sessions WHERE id = ?',
        [id],
      );
      return row ? mapSessionRow(row) : null;
    },

    async listSessions() {
      const rows = await db.getAllAsync<SessionRow>(
        'SELECT * FROM sessions ORDER BY started_at DESC',
      );
      return rows.map(mapSessionRow);
    },

    /* ── shots ── */
    async insertShot(sessionId, clubId, m: MeasuredShot, flight, insertOpts) {
      const record: ShotRecord = {
        id: newId(),
        sessionId,
        clubId,
        shotGuid: m.shotGuid,
        capturedAt: now(),
        discarded: false,
        intent: insertOpts?.intent ?? 'untagged',
        warmup: insertOpts?.warmup ?? false,
        callHeight: insertOpts?.callHeight ?? 'stock',
        callTargetM: insertOpts?.callTargetM ?? null,
        guessSide: null,
        guessDepth: null,
        showAfter: insertOpts?.showAfter ?? 'ball',
        ballModel: insertOpts?.ballModel ?? null,
        ballTempC: insertOpts?.ballTempC ?? null,
        visitBall: insertOpts?.visitBall ?? null,
        testBall: insertOpts?.testBall ?? false,
        wedgeTargetId: insertOpts?.wedgeTargetId ?? null,
        measured: m,
        flight,
      };
      const params: SqlValue[] = [
        record.id,
        sessionId,
        clubId,
        m.shotGuid,
        record.capturedAt,
        m.impactTimestamp,
        record.intent,
        record.warmup ? 1 : 0,
        record.callHeight,
        record.callTargetM,
        record.showAfter,
        record.ballModel,
        record.ballTempC,
        record.visitBall,
        record.testBall ? 1 : 0,
        record.wedgeTargetId,
        m.handedness,
        m.ball.speedMs,
        m.ball.launchAngleDeg,
        m.ball.launchDirectionDeg,
        m.ball.backspinRpm,
        m.ball.sidespinRpm,
        m.ball.rollspinRpm,
        m.club.speedMs,
        m.club.pathDeg,
        m.club.faceAngleDeg,
        m.club.attackAngleDeg,
        m.club.loftDeg,
        m.club.lieDeg,
        m.club.faceImpactHMm,
        m.club.faceImpactVMm,
        m.assurance.spin,
        m.assurance.clubSpeed,
        m.assurance.clubPath,
        m.assurance.faceAngle,
        m.assurance.attackAngle,
        m.assurance.loftAngle,
        m.assurance.lieAngle,
        m.assurance.faceImpactLateral,
        m.assurance.faceImpactVertical,
        m.assurance.clubCalcMethod,
        m.smashFactor,
        m.shotImgPath,
        flight?.carryM ?? null,
        flight?.totalM ?? null,
        flight?.apexM ?? null,
        flight?.descentDeg ?? null,
        flight?.flightTimeS ?? null,
        flight?.offlineM ?? null,
        flight?.curveM ?? null,
        flight?.rolloutM ?? null,
        flight?.landing.x ?? null,
        flight?.landing.z ?? null,
        flight ? JSON.stringify(flight.path) : null,
        JSON.stringify(m),
      ];
      try {
        await db.runAsync(
          `INSERT INTO shots (
             id, session_id, club_id, shot_guid, captured_at, impact_timestamp,
             intent, warmup,
             call_height, call_target_m, show_after, ball_model, ball_temp_c,
             visit_ball, test_ball, wedge_target_id,
             discarded, handedness,
             ball_speed_ms, launch_angle_deg, launch_direction_deg,
             backspin_rpm, sidespin_rpm, rollspin_rpm,
             club_speed_ms, club_path_deg, face_angle_deg, attack_angle_deg,
             loft_deg, lie_deg, face_impact_h_mm, face_impact_v_mm,
             assurance_spin, assurance_clubspeed, assurance_clubpath,
             assurance_faceangle, assurance_attackangle, assurance_loftangle,
             assurance_lieangle, assurance_faceimpact_lateral,
             assurance_faceimpact_vertical, club_calc_method,
             smash_factor, shot_img_path,
             carry_m, total_m, apex_m, descent_deg, flight_time_s, offline_m,
             curve_m, rollout_m, landing_x_m, landing_z_m, flight_path_json,
             raw_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params,
        );
      } catch (err) {
        // Structural detection, not `instanceof Error`: the driver's error
        // class can come from another realm (jest vm contexts, RN bridges).
        const shaped = err as { code?: unknown; message?: unknown };
        const message =
          typeof shaped.message === 'string' ? shaped.message : String(err);
        if (
          shaped.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
          /unique/i.test(message)
        ) {
          throw new DuplicateShotError(m.shotGuid);
        }
        throw err;
      }
      return record;
    },

    async attachFlight(shotId, flight: FlightResult) {
      await db.runAsync(
        `UPDATE shots SET carry_m = ?, total_m = ?, apex_m = ?, descent_deg = ?,
           flight_time_s = ?, offline_m = ?, curve_m = ?, rollout_m = ?,
           landing_x_m = ?, landing_z_m = ?, flight_path_json = ? WHERE id = ?`,
        [
          flight.carryM,
          flight.totalM,
          flight.apexM,
          flight.descentDeg,
          flight.flightTimeS,
          flight.offlineM,
          flight.curveM,
          flight.rolloutM,
          flight.landing.x,
          flight.landing.z,
          JSON.stringify(flight.path),
          shotId,
        ],
      );
    },

    async attachWrist(shotId, wrist) {
      await db.runAsync('UPDATE shots SET wrist_json = ? WHERE id = ?', [
        JSON.stringify(wrist),
        shotId,
      ]);
    },

    async setShotDiscarded(shotId, discarded) {
      await db.runAsync('UPDATE shots SET discarded = ? WHERE id = ?', [
        discarded ? 1 : 0,
        shotId,
      ]);
    },

    async setShotIntent(shotId, intent) {
      await db.runAsync('UPDATE shots SET intent = ? WHERE id = ?', [
        intent,
        shotId,
      ]);
    },

    async setShotWarmup(shotId, warmup) {
      await db.runAsync('UPDATE shots SET warmup = ? WHERE id = ?', [
        warmup ? 1 : 0,
        shotId,
      ]);
    },

    async setCueInHead(sessionId, answer) {
      await db.runAsync('UPDATE sessions SET cue_in_head = ? WHERE id = ?', [
        answer,
        sessionId,
      ]);
    },

    async setShotGuess(shotId, side, depth) {
      await db.runAsync(
        'UPDATE shots SET guess_side = ?, guess_depth = ? WHERE id = ?',
        [side, depth, shotId],
      );
    },

    async setPracticeDayEnded(day, endedAt) {
      await db.runAsync(
        `INSERT INTO practice_days (day, ended_at, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET ended_at = excluded.ended_at,
           updated_at = excluded.updated_at`,
        [day, endedAt, now()],
      );
    },

    async getPracticeDay(day) {
      const row = await db.getFirstAsync<{
        day: string;
        ended_at: number | null;
      }>('SELECT day, ended_at FROM practice_days WHERE day = ?', [day]);
      if (!row) return null;
      return {
        day: row.day,
        endedAt: row.ended_at,
      };
    },

    async createExperiment(question, prediction) {
      const experiment: Experiment = {
        id: newId(),
        question,
        startedAt: now(),
        prediction,
        endedAt: null,
      };
      await db.runAsync(
        'INSERT INTO experiments (id, question, started_at, prediction) VALUES (?, ?, ?, ?)',
        [experiment.id, question, experiment.startedAt, prediction],
      );
      return experiment;
    },

    async listExperiments() {
      const rows = await db.getAllAsync<{
        id: string;
        question: number;
        started_at: number;
        prediction: string;
        ended_at: number | null;
      }>('SELECT * FROM experiments ORDER BY started_at ASC');
      return rows.map((r) => ({
        id: r.id,
        question: r.question,
        startedAt: r.started_at,
        prediction: PredictionSchema.parse(r.prediction),
        endedAt: r.ended_at,
      }));
    },

    async endExperiment(id) {
      await db.runAsync(
        'UPDATE experiments SET ended_at = ? WHERE id = ? AND ended_at IS NULL',
        [now(), id],
      );
    },

    async insertWedgeTarget(target) {
      const created: WedgeTarget = { ...target, id: newId(), drawnAt: now() };
      await db.runAsync(
        `INSERT INTO wedge_targets
           (id, experiment_id, day, club_id, carry_m, option, slot, drawn_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          created.id,
          created.experimentId,
          created.day,
          created.clubId,
          created.carryM,
          created.option,
          created.slot,
          created.drawnAt,
        ],
      );
      return created;
    },

    async listWedgeTargets() {
      const rows = await db.getAllAsync<{
        id: string;
        experiment_id: string | null;
        day: string;
        club_id: string;
        carry_m: number;
        option: string | null;
        slot: number;
        drawn_at: number;
      }>('SELECT * FROM wedge_targets ORDER BY drawn_at ASC, slot ASC');
      return rows.map((r) => ({
        id: r.id,
        experimentId: r.experiment_id,
        day: r.day,
        clubId: r.club_id,
        carryM: r.carry_m,
        option: r.option ? ExperimentOptionSchema.parse(r.option) : null,
        slot: r.slot,
        drawnAt: r.drawn_at,
      }));
    },

    async createFocus(input) {
      const focus: Focus = {
        ...input,
        id: newId(),
        endedAt: null,
        endReason: null,
        createdAt: now(),
      };
      await db.runAsync(
        `INSERT INTO focuses (id, club_id, move, miss, target, target_from,
           baseline_mornings, baseline_balls, baseline_spread, started_day,
           created_at, rebuild, lesson_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          focus.id,
          focus.clubId,
          focus.move,
          focus.miss,
          focus.target,
          focus.targetFrom,
          JSON.stringify(focus.baselineMornings),
          JSON.stringify(focus.baselineBalls),
          focus.baselineSpread,
          focus.startedDay,
          focus.createdAt,
          focus.rebuild ? 1 : 0,
          focus.lessonDate,
        ],
      );
      return focus;
    },

    async listFocuses() {
      const rows = await db.getAllAsync<{
        id: string;
        club_id: string;
        move: string;
        miss: string | null;
        target: number;
        target_from: string;
        baseline_mornings: string;
        baseline_balls: string;
        baseline_spread: number;
        started_day: string;
        ended_at: number | null;
        end_reason: string | null;
        created_at: number;
        rebuild: number;
        lesson_date: string | null;
      }>('SELECT * FROM focuses ORDER BY created_at ASC');
      return rows.map((r) => ({
        id: r.id,
        clubId: r.club_id,
        move: MoveSchema.parse(r.move),
        miss: r.miss,
        target: r.target,
        targetFrom: TargetFromSchema.parse(r.target_from),
        rebuild: r.rebuild === 1,
        lessonDate: r.lesson_date,
        baselineMornings: numbers(r.baseline_mornings),
        baselineBalls: numbers(r.baseline_balls),
        baselineSpread: r.baseline_spread,
        startedDay: r.started_day,
        endedAt: r.ended_at,
        endReason: r.end_reason,
        createdAt: r.created_at,
      }));
    },

    async endFocus(id, reason) {
      await db.runAsync(
        'UPDATE focuses SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL',
        [now(), reason, id],
      );
    },

    async createCue(input) {
      const cue: FocusCue = { ...input, id: newId(), createdAt: now() };
      await db.runAsync(
        `INSERT INTO focus_cues (id, focus_id, text, role, decided_on, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          cue.id,
          cue.focusId,
          cue.text,
          cue.role,
          cue.decidedOn,
          cue.reason,
          cue.createdAt,
        ],
      );
      return cue;
    },

    async listCues(focusId) {
      const rows = await db.getAllAsync<{
        id: string;
        focus_id: string;
        text: string;
        role: string;
        decided_on: string;
        reason: string | null;
        created_at: number;
      }>(
        'SELECT * FROM focus_cues WHERE focus_id = ? ORDER BY created_at ASC, rowid ASC',
        [focusId],
      );
      return rows.map((r) => ({
        id: r.id,
        focusId: r.focus_id,
        text: r.text,
        role: CueRoleSchema.parse(r.role),
        decidedOn: r.decided_on,
        reason: r.reason,
        createdAt: r.created_at,
      }));
    },

    async listShots(sessionId) {
      const rows = await db.getAllAsync<ShotRow>(
        'SELECT * FROM shots WHERE session_id = ? ORDER BY captured_at ASC',
        [sessionId],
      );
      return rows.map(mapShotRow);
    },

    async listShotsByClub(clubId, listOpts) {
      // sinceSessionId = shots from sessions whose started_at >= that
      // session's started_at (a "from this session onward" cursor)
      if (listOpts?.sinceSessionId) {
        const rows = await db.getAllAsync<ShotRow>(
          `SELECT s.* FROM shots s
             JOIN sessions ss ON ss.id = s.session_id
           WHERE s.club_id = ?
             AND ss.started_at >= (SELECT started_at FROM sessions WHERE id = ?)
           ORDER BY s.captured_at ASC`,
          [clubId, listOpts.sinceSessionId],
        );
        return rows.map(mapShotRow);
      }
      const rows = await db.getAllAsync<ShotRow>(
        'SELECT * FROM shots WHERE club_id = ? ORDER BY captured_at ASC',
        [clubId],
      );
      return rows.map(mapShotRow);
    },

    /* ── wrist swings ── */
    async insertWristSwing(input) {
      const record: WristSwingRecord = {
        ...input,
        id: newId(),
        createdAt: now(),
      };
      await db.runAsync(
        `INSERT INTO wrist_swings (id, session_id, t_impact_ms, coach_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
          record.id,
          record.sessionId,
          record.tImpactMs,
          JSON.stringify(record.coach),
          record.createdAt,
        ],
      );
      return record;
    },

    async listWristSwings(sessionId) {
      const rows = await db.getAllAsync<WristSwingRow>(
        'SELECT * FROM wrist_swings WHERE session_id = ? ORDER BY t_impact_ms ASC',
        [sessionId],
      );
      return rows.map(mapWristSwingRow);
    },

    /* ── analyses ── */
    async saveAnalysis(a: AnalysisRecord) {
      await db.runAsync(
        `INSERT INTO analyses (id, session_id, scope, model, created_at, verdict_json, narrative, input_summary_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          a.id,
          a.sessionId,
          a.scope,
          a.model,
          a.createdAt,
          JSON.stringify(a.verdict),
          a.narrative,
          JSON.stringify(a.inputSummary ?? null),
        ],
      );
    },

    async listAnalyses(sessionId) {
      const rows = await db.getAllAsync<AnalysisRow>(
        'SELECT * FROM analyses WHERE session_id = ? ORDER BY created_at DESC',
        [sessionId],
      );
      return rows.map(mapAnalysisRow);
    },

    /* ── drill reps ── */
    async insertDrillRep(input) {
      const rep: DrillRep = { ...input, id: newId(), createdAt: now() };
      await db.runAsync(
        `INSERT INTO drill_reps (id, club_id, rung, shot_id, t_ms, top_angle_deg,
           top_extension_deg, backswing_ms, downswing_ms, target_angle_deg,
           outcome, carry_m, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rep.id,
          rep.clubId,
          rep.rung,
          rep.shotId,
          rep.tMs,
          rep.topAngleDeg,
          rep.topExtensionDeg,
          rep.backswingMs,
          rep.downswingMs,
          rep.targetAngleDeg,
          rep.outcome,
          rep.carryM,
          rep.createdAt,
        ],
      );
      return rep;
    },

    async setDrillRepCarry(repId, shotId, carryM) {
      await db.runAsync(
        'UPDATE drill_reps SET shot_id = ?, carry_m = ? WHERE id = ?',
        [shotId, carryM, repId],
      );
    },

    async listDrillReps(clubIds) {
      if (clubIds.length === 0) return [];
      const placeholders = clubIds.map(() => '?').join(', ');
      const rows = await db.getAllAsync<DrillRepRow>(
        `SELECT * FROM drill_reps WHERE club_id IN (${placeholders})
         ORDER BY created_at ASC`,
        clubIds,
      );
      return rows.map(mapDrillRepRow);
    },

    async insertClip(input) {
      const clip: Clip = { ...input, id: newId(), createdAt: now() };
      await db.runAsync(
        `INSERT INTO clips (id, shot_id, session_id, source, view, path, bytes,
           duration_ms, fps, width, height, sync, impact_offset_ms, captured_at,
           created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          clip.id,
          clip.shotId,
          clip.sessionId,
          clip.source,
          clip.view,
          clip.path,
          clip.bytes,
          clip.durationMs,
          clip.fps,
          clip.width,
          clip.height,
          clip.sync,
          clip.impactOffsetMs,
          clip.capturedAt,
          clip.createdAt,
        ],
      );
      return clip;
    },

    async setClipImpactOffset(clipId, sync, impactOffsetMs) {
      // sync moves with the offset because the two are one fact: locating
      // impact IS what upgrades a clip from coarse to fine. Letting a caller
      // set an offset without saying how it was found would leave a number
      // nobody can weigh.
      await db.runAsync(
        'UPDATE clips SET sync = ?, impact_offset_ms = ? WHERE id = ?',
        [sync, impactOffsetMs, clipId],
      );
    },

    async getClip(id) {
      const row = await db.getFirstAsync<ClipRow>(
        'SELECT * FROM clips WHERE id = ?',
        [id],
      );
      return row ? mapClipRow(row) : null;
    },

    async listClips(sessionId) {
      const rows = await db.getAllAsync<ClipRow>(
        'SELECT * FROM clips WHERE session_id = ? ORDER BY captured_at ASC',
        [sessionId],
      );
      return rows.map(mapClipRow);
    },

    async listClipsByShot(shotId) {
      const rows = await db.getAllAsync<ClipRow>(
        'SELECT * FROM clips WHERE shot_id = ? ORDER BY captured_at ASC',
        [shotId],
      );
      return rows.map(mapClipRow);
    },

    async listClipsBefore(capturedAt) {
      const rows = await db.getAllAsync<ClipRow>(
        'SELECT * FROM clips WHERE captured_at < ? ORDER BY captured_at ASC',
        [capturedAt],
      );
      return rows.map(mapClipRow);
    },

    async deleteClip(id) {
      await db.runAsync('DELETE FROM clips WHERE id = ?', [id]);
    },

    async insertImpactFrames(input) {
      const set: ImpactFrames = { ...input, id: newId(), createdAt: now() };
      await db.runAsync(
        `INSERT INTO impact_frames (id, shot_id, session_id, path, frames_json,
           bytes, images_at, captured_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          set.id,
          set.shotId,
          set.sessionId,
          set.path,
          JSON.stringify(set.frames),
          set.bytes,
          set.imagesAt,
          set.capturedAt,
          set.createdAt,
        ],
      );
      return set;
    },

    async getImpactFrames(id) {
      const row = await db.getFirstAsync<ImpactFramesRow>(
        'SELECT * FROM impact_frames WHERE id = ?',
        [id],
      );
      return row ? mapImpactFramesRow(row) : null;
    },

    async listImpactFrames(sessionId) {
      const rows = await db.getAllAsync<ImpactFramesRow>(
        'SELECT * FROM impact_frames WHERE session_id = ? ORDER BY captured_at ASC',
        [sessionId],
      );
      return rows.map(mapImpactFramesRow);
    },

    async listImpactFramesByShot(shotId) {
      const rows = await db.getAllAsync<ImpactFramesRow>(
        'SELECT * FROM impact_frames WHERE shot_id = ? ORDER BY captured_at ASC',
        [shotId],
      );
      return rows.map(mapImpactFramesRow);
    },

    async latestCapturedShot() {
      const row = await db.getFirstAsync<{
        id: string;
        captured_at: number;
        show_after: string;
      }>(
        `SELECT s.id, s.captured_at, s.show_after FROM (
           SELECT shot_id, captured_at FROM clips
           UNION ALL
           SELECT shot_id, captured_at FROM impact_frames
         ) c JOIN shots s ON s.id = c.shot_id
         ORDER BY c.captured_at DESC LIMIT 1`,
      );
      return row
        ? {
            shotId: row.id,
            capturedAt: row.captured_at,
            showAfter: ShowAfterSchema.parse(row.show_after),
          }
        : null;
    },
  };
}
