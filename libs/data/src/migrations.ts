import { SqlDatabase } from './database';

/**
 * Versioned migration harness (WP0). Tracks schema version in PRAGMA
 * user_version; each migration runs at most once, in order.
 *
 * Schema per handoff/BUILD_SPEC.md §7. Measured columns are SI floats and
 * NULLABLE — a NULL means "not measured" (assurance 0), never 0. Computed
 * columns stay NULL until the flight model runs.
 */
export interface Migration {
  version: number;
  up(db: SqlDatabase): Promise<void>;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    async up(db) {
      await db.execAsync(`
        CREATE TABLE clubs (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL CHECK (category IN ('driver','wood','hybrid','iron','wedge','putter')),
          sensor_mode TEXT NOT NULL CHECK (sensor_mode IN ('tee','iron','putter')),
          swing_tag TEXT CHECK (swing_tag IN ('full','three_quarter','half','chip')),
          loft_deg REAL,
          notes TEXT,
          archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          name TEXT,
          notes TEXT,
          started_at INTEGER NOT NULL,
          ended_at INTEGER,
          altitude_m REAL NOT NULL,
          temperature_c REAL,
          env_preset TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE shots (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id),
          club_id TEXT NOT NULL REFERENCES clubs(id),
          shot_guid TEXT NOT NULL UNIQUE,
          captured_at INTEGER NOT NULL,
          impact_timestamp INTEGER NOT NULL,
          discarded INTEGER NOT NULL DEFAULT 0,
          handedness TEXT NOT NULL CHECK (handedness IN ('right','left')),
          -- MEASURED (SI floats; NULL = not measured, never 0)
          ball_speed_ms REAL NOT NULL,
          launch_angle_deg REAL NOT NULL,
          launch_direction_deg REAL NOT NULL,
          backspin_rpm REAL NOT NULL,
          sidespin_rpm REAL NOT NULL,
          rollspin_rpm REAL NOT NULL,
          club_speed_ms REAL,
          club_path_deg REAL,
          face_angle_deg REAL,
          attack_angle_deg REAL,
          loft_deg REAL,
          lie_deg REAL,
          face_impact_h_mm REAL,
          face_impact_v_mm REAL,
          -- assurance (auditable null-reason per club metric)
          assurance_spin INTEGER NOT NULL,
          assurance_clubspeed INTEGER NOT NULL,
          assurance_clubpath INTEGER NOT NULL,
          assurance_faceangle INTEGER NOT NULL,
          assurance_attackangle INTEGER NOT NULL,
          assurance_loftangle INTEGER NOT NULL,
          assurance_lieangle INTEGER NOT NULL,
          assurance_faceimpact_lateral INTEGER NOT NULL,
          assurance_faceimpact_vertical INTEGER NOT NULL,
          -- DERIVED
          smash_factor REAL,
          shot_img_path TEXT,
          -- COMPUTED (FlightModel; NULL until computed)
          carry_m REAL,
          total_m REAL,
          apex_m REAL,
          descent_deg REAL,
          flight_time_s REAL,
          offline_m REAL,
          rollout_m REAL,
          landing_x_m REAL,
          landing_z_m REAL,
          flight_path_json TEXT,
          -- forward-compat / debugging
          raw_json TEXT NOT NULL
        );
        CREATE INDEX idx_shots_session ON shots(session_id);
        CREATE INDEX idx_shots_club ON shots(club_id);

        CREATE TABLE analyses (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id),
          scope TEXT NOT NULL CHECK (scope IN ('session','club','trend','compare','diagnose','plan')),
          model TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          verdict_json TEXT NOT NULL,
          narrative TEXT NOT NULL,
          input_summary_json TEXT NOT NULL
        );
        CREATE INDEX idx_analyses_session ON analyses(session_id);
      `);
    },
  },
  {
    version: 2,
    async up(db) {
      // per-club flight-tracer color (hex); NULL = app default red
      await db.execAsync('ALTER TABLE clubs ADD COLUMN tracer_color TEXT');
    },
  },
  {
    version: 3,
    async up(db) {
      // what the golfer is working on with this club — fed to AI analysis
      await db.execAsync('ALTER TABLE clubs ADD COLUMN focus_note TEXT');
    },
  },
  {
    version: 4,
    async up(db) {
      // wrist mechanics (@golf/wrist WristShot) joined to this shot by impact
      // arrival time; NULL when no wrist unit was connected or nothing matched
      await db.execAsync('ALTER TABLE shots ADD COLUMN wrist_json TEXT');
    },
  },
  {
    version: 5,
    async up(db) {
      // Wedge drill reps — the drill's ONLY persisted state. Targets, anchors
      // and the carry ladder are always recomputed from reps by @golf/drill,
      // never stored. shot_id/carry_m stay NULL until the Mini shot joins
      // (~1 s after the wrist swing); a rep that never joins is a ball-less
      // rehearsal swing.
      await db.execAsync(`
        CREATE TABLE drill_reps (
          id TEXT PRIMARY KEY,
          club_id TEXT NOT NULL REFERENCES clubs(id),
          rung TEXT NOT NULL CHECK (rung IN ('low','mid','full')),
          shot_id TEXT REFERENCES shots(id),
          t_ms INTEGER NOT NULL,
          top_angle_deg REAL NOT NULL,
          top_extension_deg REAL,
          backswing_ms REAL NOT NULL,
          downswing_ms REAL NOT NULL,
          target_angle_deg REAL,
          outcome TEXT NOT NULL CHECK (outcome IN ('match','over','under','calibrating')),
          carry_m REAL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX idx_drill_reps_club ON drill_reps(club_id);
      `);
    },
  },
  {
    version: 6,
    async up(db) {
      // curve: signed lateral deviation of the landing point from the START
      // line (the HLA ray), + = right — offline_m's sibling in the start-line
      // frame. Backfilled in JS from columns already on the row (SQLite math
      // functions aren't guaranteed on-device).
      await db.execAsync('ALTER TABLE shots ADD COLUMN curve_m REAL');
      const rows = await db.getAllAsync<{
        id: string;
        landing_x_m: number;
        landing_z_m: number;
        launch_direction_deg: number;
      }>(
        `SELECT id, landing_x_m, landing_z_m, launch_direction_deg
           FROM shots WHERE carry_m IS NOT NULL`,
      );
      for (const row of rows) {
        const hlaRad = (row.launch_direction_deg * Math.PI) / 180;
        const curveM =
          row.landing_z_m * Math.cos(hlaRad) -
          row.landing_x_m * Math.sin(hlaRad);
        await db.runAsync('UPDATE shots SET curve_m = ? WHERE id = ?', [
          curveM,
          row.id,
        ]);
      }
    },
  },
  {
    version: 7,
    async up(db) {
      // Every validated wrist swing during a session, practice swings
      // included — the coach export's coverage counts unpaired swings, which
      // the live wrist↔shot join silently ages out. coach_json is the
      // WristCoachResult (keyframes or a drop reason), never clamped.
      // IF NOT EXISTS: the migration runner bumps user_version in a separate
      // statement, so a crash between the two must leave a re-runnable
      // migration, not a permanently failing CREATE.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS wrist_swings (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id),
          t_impact_ms INTEGER NOT NULL,
          coach_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_wrist_swings_session ON wrist_swings(session_id);
      `);
    },
  },
  {
    version: 8,
    async up(db) {
      // Insights §6.1: stats bucket on (club, intent). intent is TEXT (no
      // CHECK) so future intents stay additive; 'untagged' is the quarantine
      // bucket. warmup = first ~5 shots of a session, excluded from stats,
      // re-taggable. Plain ALTERs (no IF NOT EXISTS exists for ADD COLUMN) —
      // same crash-window trade-off as v2–v4/v6, accepted there too.
      await db.execAsync(`
        ALTER TABLE sessions ADD COLUMN default_intent TEXT NOT NULL DEFAULT 'stock';
        ALTER TABLE shots ADD COLUMN intent TEXT NOT NULL DEFAULT 'untagged';
        ALTER TABLE shots ADD COLUMN warmup INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 9,
    async up(db) {
      // Training blocks (§6.11 `prescriptions`, generalized to the ONE
      // TrainingBlock primitive of §6.12 rule 4): calendar-planned work and
      // finding-driven prescriptions share a table so scheduling, execution
      // and the re-measure loop are written once. `source` is the only thing
      // that differs, and finding_key is NULL for program-sourced blocks.
      //
      // drill_id/drill_version reference the curated library (@golf/program,
      // §6.12 rule 1) — drill CONTENT is versioned in the repo, never copied
      // here, so a block records only which version it was issued against.
      // tolerance_json is the band derived from the user's OWN baseline at
      // issue time (§6.10), frozen so a later verdict judges against the band
      // that was actually in force, not today's recomputed one.
      //
      // The two indexes serve the only two hot reads: the active-block list
      // (status) and "does this finding already have a block?" (finding_key).
      // IF NOT EXISTS: the runner bumps user_version in a separate statement,
      // so a crash between the two must leave a re-runnable migration (same
      // reasoning as v7).
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS training_blocks (
          id TEXT PRIMARY KEY,
          source TEXT NOT NULL,
          finding_key TEXT,
          drill_id TEXT NOT NULL,
          drill_version INTEGER NOT NULL,
          club_id TEXT REFERENCES clubs(id),
          intent TEXT,
          tolerance_json TEXT,
          remeasure_shots INTEGER NOT NULL,
          status TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          resolved_at INTEGER,
          resolution_note TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_training_blocks_status ON training_blocks(status);
        CREATE INDEX IF NOT EXISTS idx_training_blocks_finding ON training_blocks(finding_key);
      `);
    },
  },
  {
    version: 10,
    async up(db) {
      // One session, one club. Every statistic keys on (club, intent), so a
      // session spread across the bag leaves every bucket short of the
      // findings and certification gates. Nullable, no FK: sessions written
      // before v10 and anything imported from the phone are legitimately
      // unfocused, and the club may be archived later. Plain ALTER — same
      // crash-window trade-off as v2–v4/v6/v8.
      await db.execAsync('ALTER TABLE sessions ADD COLUMN focus_club_id TEXT;');
    },
  },
  {
    version: 11,
    async up(db) {
      // Swing clips (Phase 2). The FK to shots is real and NOT NULL: a clip
      // exists because the hub asked a camera for that shot's pre-roll, so a
      // clip whose shot is unknown is a contradiction, not a nullable case.
      // Contrast wrist_swings, which are kept even when unpaired — those
      // arrive on their own and only sometimes match a shot.
      //
      // Bytes live on disk under the data dir; `path` is relative to it so a
      // data-dir move (FAIRWAY_DATA_DIR) does not orphan every row.
      //
      // IF NOT EXISTS: the runner bumps user_version in a separate statement,
      // so a crash between the two must leave a re-runnable migration.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS clips (
          id TEXT PRIMARY KEY,
          shot_id TEXT NOT NULL REFERENCES shots(id),
          session_id TEXT NOT NULL REFERENCES sessions(id),
          source TEXT NOT NULL CHECK (source IN ('phone','gopro')),
          view TEXT NOT NULL CHECK (view IN ('down_the_line','face_on')),
          path TEXT NOT NULL UNIQUE,
          bytes INTEGER NOT NULL,
          duration_ms INTEGER NOT NULL,
          fps REAL NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          sync TEXT NOT NULL CHECK (sync IN ('coarse','fine')),
          -- NULL = impact not located yet. 0 is a real answer (impact on the
          -- first frame), so it can never double as "unknown".
          impact_offset_ms INTEGER,
          captured_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_clips_shot ON clips(shot_id);
        CREATE INDEX IF NOT EXISTS idx_clips_session ON clips(session_id);
      `);
    },
  },
  {
    version: 12,
    async up(db) {
      // The device's clubcalc_method, kept per shot. On the EYE MINI the club
      // channels come and go with the stickers (bare club: no club data at
      // all; stickered: speed, path, attack angle), so how the device worked
      // them out belongs with the shot. Nullable: shots stored before v12
      // never recorded it, and 0 is a value the device can send. Plain ALTER —
      // same crash-window trade-off as v2–v4/v6/v8/v10.
      await db.execAsync(
        'ALTER TABLE shots ADD COLUMN club_calc_method INTEGER;',
      );
    },
  },
  {
    version: 13,
    async up(db) {
      // EYE MINI impact frames, pulled off the Mini after each shot against
      // a capture request — so, like a clip, the FK to shots is NOT NULL: the
      // set exists because the hub asked for that shot's frames. Its own
      // table rather than a kind of clip: a frame set has no duration, frame
      // rate or impact offset, and making those nullable on clips would
      // weaken every video row to fit a still.
      //
      // `frames_json` is the sorted list of the device's file names in the
      // directory at `path` (relative to the clips dir, as for a clip).
      //
      // IF NOT EXISTS: the runner bumps user_version in a separate statement,
      // so a crash between the two must leave a re-runnable migration.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS impact_frames (
          id TEXT PRIMARY KEY,
          shot_id TEXT NOT NULL REFERENCES shots(id),
          session_id TEXT NOT NULL REFERENCES sessions(id),
          path TEXT NOT NULL UNIQUE,
          frames_json TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          images_at INTEGER NOT NULL,
          captured_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_impact_frames_shot ON impact_frames(shot_id);
        CREATE INDEX IF NOT EXISTS idx_impact_frames_session ON impact_frames(session_id);
      `);
    },
  },
  {
    version: 14,
    async up(db) {
      // The heel/toe read off a set's frames at ingest. Nullable: a set can
      // fail to read (no clean contact frame), and sets filed before v14 were
      // never read. Plain ALTER — same crash-window trade-off as v12.
      await db.execAsync(
        'ALTER TABLE impact_frames ADD COLUMN strike_toe_mm REAL;',
      );
    },
  },
  {
    version: 15,
    async up(db) {
      // v14's strike reading did not follow heel/toe (a ~21 mm toe strike
      // read like a ~11 mm heel one), so the reader was removed and its
      // column goes with it rather than sit there holding numbers that look
      // like data and aren't. INSIGHTS_STATUS.md keeps what was learned.
      await db.execAsync(
        'ALTER TABLE impact_frames DROP COLUMN strike_toe_mm;',
      );
    },
  },
  {
    version: 16,
    async up(db) {
      // The training design (section 10 rows 5, 6 and 10): the full call
      // (intent stays its shape), the golfer's guess, when the ball's numbers
      // show, and the ball model and temperature. Defaults make every older
      // shot a stock call with no target that showed straight away.
      // A practice day's normal/off tag, and when the golfer ended it (the
      // coach recap and Insights wait for that, §10 row 11), live in their
      // own table keyed on the local date.
      //
      // Each column is added only if missing, so a crash part way through
      // (the runner bumps user_version separately) leaves a migration that
      // simply runs again.
      const columns = new Set(
        (
          await db.getAllAsync<{ name: string }>(
            "SELECT name FROM pragma_table_info('shots')",
          )
        ).map((c) => c.name),
      );
      const add: [string, string][] = [
        ['call_height', "TEXT NOT NULL DEFAULT 'stock'"],
        ['call_target_m', 'REAL'],
        ['guess_side', 'TEXT'],
        ['guess_depth', 'TEXT'],
        ['show_after', "TEXT NOT NULL DEFAULT 'ball'"],
        ['ball_model', 'TEXT'],
        ['ball_temp_c', 'REAL'],
      ];
      for (const [name, type] of add) {
        if (!columns.has(name)) {
          await db.execAsync(`ALTER TABLE shots ADD COLUMN ${name} ${type};`);
        }
      }
      // Every warmup flag so far came from the old rule that marked a
      // session's first 5 shots (nothing tagged by hand): those shots count
      // again (§10 rows 2 and 3, Tim 17 December).
      await db.execAsync('UPDATE shots SET warmup = 0 WHERE warmup = 1;');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS practice_days (
          day TEXT PRIMARY KEY,
          day_tag TEXT,
          ended_at INTEGER,
          updated_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    version: 17,
    async up(db) {
      // The day plan (training design §1): a session can be one of the day's
      // planned visits, and each ball keeps its number in the visit and
      // whether it was a test ball. Older sessions are no planned visit.
      // Each column only if missing, so a crash part way through re-runs.
      const has = async (table: string): Promise<Set<string>> =>
        new Set(
          (
            await db.getAllAsync<{ name: string }>(
              `SELECT name FROM pragma_table_info('${table}')`,
            )
          ).map((c) => c.name),
        );
      const sessions = await has('sessions');
      if (!sessions.has('visit_kind')) {
        await db.execAsync('ALTER TABLE sessions ADD COLUMN visit_kind TEXT;');
      }
      if (!sessions.has('visit_index')) {
        await db.execAsync(
          'ALTER TABLE sessions ADD COLUMN visit_index INTEGER;',
        );
      }
      const shots = await has('shots');
      if (!shots.has('visit_ball')) {
        await db.execAsync('ALTER TABLE shots ADD COLUMN visit_ball INTEGER;');
      }
      if (!shots.has('test_ball')) {
        await db.execAsync(
          'ALTER TABLE shots ADD COLUMN test_ball INTEGER NOT NULL DEFAULT 0;',
        );
      }
    },
  },
  {
    version: 18,
    async up(db) {
      // Experiments on the wedge game (training design §5): each question,
      // the golfer's prediction, the day's coin-flipped targets, and which
      // target a ball was hit at.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS experiments (
          id TEXT PRIMARY KEY,
          question INTEGER NOT NULL,
          started_at INTEGER NOT NULL,
          prediction TEXT NOT NULL,
          ended_at INTEGER
        );
        -- one running copy of a question, however fast the taps come
        CREATE UNIQUE INDEX IF NOT EXISTS experiments_running
          ON experiments(question) WHERE ended_at IS NULL;
        CREATE TABLE IF NOT EXISTS wedge_targets (
          id TEXT PRIMARY KEY,
          experiment_id TEXT REFERENCES experiments(id),
          day TEXT NOT NULL,
          club_id TEXT NOT NULL REFERENCES clubs(id),
          carry_m REAL NOT NULL,
          option TEXT,
          slot INTEGER NOT NULL,
          drawn_at INTEGER NOT NULL
        );
        -- one target per wedge-game visit a day
        CREATE UNIQUE INDEX IF NOT EXISTS wedge_targets_day_slot
          ON wedge_targets(day, slot);
      `);
      const shots = new Set(
        (
          await db.getAllAsync<{ name: string }>(
            "SELECT name FROM pragma_table_info('shots')",
          )
        ).map((c) => c.name),
      );
      if (!shots.has('wedge_target_id')) {
        await db.execAsync(
          'ALTER TABLE shots ADD COLUMN wedge_target_id TEXT REFERENCES wedge_targets(id);',
        );
      }
    },
  },
  {
    version: 19,
    async up(db) {
      // The focus (training design §3, §12): one club, one move toward a
      // target, its baseline stored on its first day; its cues; and on each
      // work visit, the cue hummed and the after-visit tap.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS focuses (
          id TEXT PRIMARY KEY,
          club_id TEXT NOT NULL REFERENCES clubs(id),
          move TEXT NOT NULL,
          miss TEXT,
          target REAL NOT NULL,
          target_from TEXT NOT NULL,
          baseline_mornings TEXT NOT NULL,
          baseline_balls TEXT NOT NULL,
          baseline_spread REAL NOT NULL,
          started_day TEXT NOT NULL,
          ended_at INTEGER,
          end_reason TEXT,
          created_at INTEGER NOT NULL
        );
        -- one focus at a time
        CREATE UNIQUE INDEX IF NOT EXISTS focuses_open
          ON focuses((1)) WHERE ended_at IS NULL;
        CREATE TABLE IF NOT EXISTS focus_cues (
          id TEXT PRIMARY KEY,
          focus_id TEXT NOT NULL REFERENCES focuses(id),
          text TEXT NOT NULL,
          role TEXT NOT NULL,
          decided_on TEXT NOT NULL,
          reason TEXT,
          created_at INTEGER NOT NULL
        );
      `);
      const sessions = new Set(
        (
          await db.getAllAsync<{ name: string }>(
            "SELECT name FROM pragma_table_info('sessions')",
          )
        ).map((c) => c.name),
      );
      if (!sessions.has('cue_id')) {
        await db.execAsync(
          'ALTER TABLE sessions ADD COLUMN cue_id TEXT REFERENCES focus_cues(id);',
        );
      }
      if (!sessions.has('cue_in_head')) {
        await db.execAsync('ALTER TABLE sessions ADD COLUMN cue_in_head TEXT;');
      }
    },
  },
  {
    version: 20,
    async up(db) {
      // No day tag (training design, 18 December): Fairway marks off
      // mornings itself from the morning check's speed.
      const columns = new Set(
        (
          await db.getAllAsync<{ name: string }>(
            "SELECT name FROM pragma_table_info('practice_days')",
          )
        ).map((c) => c.name),
      );
      if (columns.has('day_tag')) {
        await db.execAsync('ALTER TABLE practice_days DROP COLUMN day_tag;');
      }
    },
  },
  {
    version: 21,
    async up(db) {
      // Visit length and count (training design §12, 18 December): when the
      // hub first saw each visit, and the golfer's choices kept by name
      // (the day with two work visits, the weekly tests' kinds).
      const sessions = new Set(
        (
          await db.getAllAsync<{ name: string }>(
            "SELECT name FROM pragma_table_info('sessions')",
          )
        ).map((c) => c.name),
      );
      if (!sessions.has('first_seen_at')) {
        await db.execAsync(
          'ALTER TABLE sessions ADD COLUMN first_seen_at INTEGER;',
        );
      }
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS choices (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    version: 22,
    async up(db) {
      // The first focus and the coach lesson (training design §12, 18
      // December): a rebuild runs as a big change, and the lesson's date.
      const focuses = new Set(
        (
          await db.getAllAsync<{ name: string }>(
            "SELECT name FROM pragma_table_info('focuses')",
          )
        ).map((c) => c.name),
      );
      if (!focuses.has('rebuild'))
        await db.execAsync(
          'ALTER TABLE focuses ADD COLUMN rebuild INTEGER NOT NULL DEFAULT 0;',
        );
      if (!focuses.has('lesson_date'))
        await db.execAsync('ALTER TABLE focuses ADD COLUMN lesson_date TEXT;');
    },
  },
];

export async function runMigrations(db: SqlDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version',
  );
  let current = row?.user_version ?? 0;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    await migration.up(db);
    await db.execAsync(`PRAGMA user_version = ${migration.version}`);
    current = migration.version;
  }
  return current;
}
