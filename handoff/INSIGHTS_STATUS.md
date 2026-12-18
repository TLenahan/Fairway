# Fairway Insights — Project Status

**As of 2026-07-31.** Everything described as built is merged to `main` — the
insights branches carry no unmerged work. Two sections describe work that is
DESIGNED but NOT built, and say so in their headings: "Feedback during a
session", and the Phase 3 entry under "Next build steps".
Companion docs: [INSIGHTS_AUDIT.md](INSIGHTS_AUDIT.md)
(Phase 0 audit + decisions), [GOPRO_CAPTURE.md](GOPRO_CAPTURE.md) (camera
feasibility + bench plan), BUILD_SPEC / CONTRACTS (pre-Insights docs).

## Phase scoreboard

| Phase | Status |
|---|---|
| 0 — Audit + core extraction | **Done.** The `@golf/*` lib layer already was the extraction; audit + reuse matrix in INSIGHTS_AUDIT.md |
| 1 — Mac hub MVP | **Code-complete.** Awaiting the first live-hardware run |
| 2 — Capture clients + clips | **GoPro path complete end to end** — seam, driver, UI playback; awaiting a body. RN capture app not started (ring-buffer spike is its gate). **No batch mode (Tim).** |
| 3 — Pose pipeline | **Not started — nothing pose-related exists in the repo.** No Python anywhere (no `pyproject.toml`, no `uv.lock`, no `.py`), no MediaPipe, no landmark extraction. Now the front of the queue: the GoPro makes clips and nothing reads one |
| 4 — Analytics engine | **Done.** `@golf/insights`, 122 tests incl. planted-effect acceptance + negative control |
| 5 — Insights UI / drills / LLM / MCP | **Done.** Coach narrative layer, findings feed, drill library + prescription loop, and the MCP server are all built and running |
| 6 — Address station | Not started. Vibrate bench parked (harness recipe in memory; hardware unverified) |

## What runs today

**The hub** (Node process + localhost web UI — Electron dropped permanently):

```bash
yarn install                       # once per checkout
yarn nx run hub:build-ui           # bundle the renderer
./tools/make-hub-app.sh            # build FairwayHub.app (macOS Bluetooth TCC wrapper)
open apps/hub/dist-app/FairwayHub.app   # UI: http://localhost:4271, log: ~/.fairway/hub.log
```

Dev without BLE: `HUB_NO_BLE=1 yarn nx run hub:serve`. `FAIRWAY_DATA_DIR`
points the hub at a scratch data dir (DB + coach resources + clips) for testing. DB at `~/.fairway/hub.db`
(same `@golf/data` migrations as the phone, schema v11). The UI has session
start/end, **focus-club picker**, **intent picker** (stock/draw/fade), live
shot log with warmup tags and wrist-join markers. EYE MINI auto-connects via
UDP discovery; HackMotion candidates appear for click-to-connect
(`@stoprocent/noble` — @abandonware/noble is dead on macOS 26).

**Session focus — open sessions, optional focus** (Tim, 2026-12-17; replaces
the 2026-07-30 one-club rule). The golfer may change clubs at any time, and
every shot keeps its own club, so statistics (keyed on each shot's club and
intent) are unaffected. A session is *focused* only when declared as a block
on one club, e.g. by the training program ("10 shots with your 7 iron");
changing away from that club clears the focus (`clearSessionFocus`) and the
session is mixed from then on. `Start session` in the hub and implicit quick
sessions start mixed. The coach recap covers each club in a mixed session,
and `focus_club_*` appears only for a block that stayed on its club. The
training program, not a lock, is what keeps reps on one club.

- **Drill mode keeps its focus** — the wedge ladder is a club sweep by design.

`focusClubId` is nullable: sessions written before v10 and anything imported
from the phone are legitimately unfocused, and the coach is told so.

**Reform Coach** (Claude Managed Agents): activates when
`ANTHROPIC_API_KEY` env or `~/.fairway/anthropic_api_key` exists. On session
end the hub builds the daily export (contract v4: shots + intent/warmup +
flight + wrist coach blocks + the engine's insights block) and runs the coach agent — no-egress sandbox,
cross-day memory store, recap persisted to the `analyses` table. First run
provisions agent/environment/memory-store into `~/.fairway/coach.json`.

**Analytics engine**: served at `GET /api/insights` and shown in the UI's
Insights panel; also rides the coach payload as the `insights` block
(contract v4). `analyzeShots(shots, config)` from `@golf/insights` —
per-(club,intent) great-shot classification, reference/dispersion baselines,
certification, changepoint, findings (guardrailed), bias-vs-variance, carry
decomposition, dispersion index. All thresholds in
`libs/insights/src/config.ts`; several corridor/margin numbers are tunable
placeholders pending real-data calibration.

The engine's wrist inputs come from the wrist-coach keyframes when a swing
produced them (`libs/insights/src/projection.ts`) — those calibrated angles
are the only source of the peak-down extension the cast/flip signature is
mined from, so `flipFlag` and the `'delivery'` low-smash cause were dead
until the projection read them. Raw keyframe angles are the fallback for
swings without a coach block, and stay null until a calibration run.

**Drill library + prescription loop** (`@golf/program`): six curated drills
in `libs/program/content/drills.json` (versioned). `prescribe()` turns
findings into `TrainingBlock`s — one primitive shared by finding-driven
prescriptions and calendar program work — gated so a pure bias never earns
a drill (§6.6) and skipped when a tolerance band cannot be derived from the
user's own great-shot baseline (§6.10). `evaluateBlock()` graduates only
when both the target metric moved and the linked outcome improved.
Persisted via migration v9 (`training_blocks`). The coach's drill
allow-list derives from this library, so the two can never diverge.
The loop RUNS: `GET /api/insights` triggers `runProgramLoop`, which
persists new prescriptions and resolves closed windows, returns findings
and blocks in one payload, and feeds the same object to the coach. It is
safe on a GET only because it is idempotent by construction (prescribe
skips covered findings; evaluation only resolves closed windows) — the
integration test asserts a second run prescribes nothing. Blocks appear
in the UI's Training panel.

**Club stickers → club delivery in the engine** (2026-12-17). Six metrics
join `InsightMetricKey`: `clubPathDeg`, `faceAngleDeg`, `faceToPathDeg`,
`attackAngleDeg`, `dynamicLoftDeg`, `spinLoftDeg`. All six are §6.6 DELIVERY
metrics, so they can become variance drivers and earn drills. On Tim's EYE
MINI every club channel needs the stickers: a bare club sends no club data,
and stickered shots so far send speed, path and attack angle but still
assurance 0 on face, loft, lie and strike (first live session, 2026-12-17).
The device's `clubcalc_method` is kept per shot (schema v12) and printed on
the hub's `[shot]` log line.
The derived channels are null unless both of their inputs were measured.
Drill library v2 adds five sticker drills (`face-control-gate`, `path-rails`,
`face-to-path-dial`, `low-point-line`, `shaft-lean-ladder`), and the hub's
shot log shows Path / Face / F2P / AoA / Loft / Strike. The program to run
with them, cold start included, is [TRAINING_PROGRAM.md](TRAINING_PROGRAM.md).

**Coach recap in the UI**: `GET /api/recaps` + a Coach panel under the
Session controls — headline, prose, issues/strengths/drills/caveats, with a
live "writing today's recap…" state that polls until it lands (a coach run
outlives the request that starts it) and a visible error state. Drill ids
resolve to display names server-side.

**MCP server** (`@golf/mcp` + `apps/hub/src/mcp`): the practice history as MCP
tools, so Claude Desktop / Claude Code can ask about it directly. Eight tools —
`list_clubs`, `list_sessions`, `query_shots`, `get_bucket_status`,
`get_baseline`, `get_findings`, `get_training_blocks`, `get_recaps`. Point a
client at `tools/fairway-mcp.sh` (the config snippet is in the script's header).

Three properties hold it together:

- **Read-only, enforced by the driver.** It runs as its own process with a
  read-only better-sqlite3 connection to `~/.fairway/hub.db`, so a write fails
  at the driver rather than depending on every tool remembering not to. That
  is what makes it safe for a model to call these speculatively: exploring
  "what happened to my 7 iron" cannot prescribe a training block as a side
  effect. Prescribing stays in the hub, driven by real shots arriving.
  The hub need not be running; both processes can be live at once.
- **The engine is the only source of numbers.** Tools project and filter
  what `analyzeShots` computed — `query_shots` even reports the engine's
  own per-shot projection, so a listed shot's wrist angles are the calibrated
  ones `flipFlag` was decided from, not the raw fallback.
- **Strict arguments.** An argument no tool declares is rejected, because
  silently dropping a filter (`club` instead of `club_id`) answers a different
  question than the one asked, with full confidence.

The transport is hand-rolled (`protocol.ts` + `stdio.ts`, 10 conformance
specs). `@modelcontextprotocol/sdk` is ESM-only and the hub is CJS end to end
via swc-node — a dynamic import of it is rewritten to `require` and fails at
runtime. A tools-only server needs four methods (`initialize`, `tools/list`,
`tools/call`, `ping`), which costs less than threading an ESM seam through the
app; the same trade `@golf/analysis` made with its SSE client. If it ever needs
resources, prompts, sampling or a non-stdio transport, make the hub
dual-format rather than growing that file. Tool failures come back as results
with `isError`, not JSON-RPC errors, so the model sees a rejected argument and
can fix it instead of the client swallowing it.

**Capture seam** (`apps/hub/src/capture`, schema v11 `clips`): the hub side of
Phase 2 — where a swing clip comes from, where it lands, and how it gets back
out. Two clients plug into it: the GoPro driver and the phone swing camera.

The load-bearing idea is that **capture is retrospective**. Both candidate
sources hold a rolling pre-roll — the phone's ring buffer, the GoPro's
Hindsight — and are triggered *after* the ball is struck, at monitor time T. So
the hub already knows which shot it is asking about when it asks. A clip is
therefore **assigned** to its shot, never joined to it: the hub mints a
`CaptureRequest` naming the shot, the camera returns bytes quoting that id.
Contrast the wrist sensor, which streams on its own clock and must be matched
by nearest-neighbour (±1.5 s in `@golf/store`). The rule that falls out is that
a clip with no live request is **rejected, not guessed at** — a clip filed
against the wrong swing is worse than a missing one, because every pose metric
Phase 3 derives from it would be attributed to a swing that did not produce it.

A camera's whole loop is two calls:

```
GET  /api/clips/pending                              → live requests + the hub's clock (`now`)
POST /api/clips?request=<id>&durationMs=&fps=&width=&height=[&impactOffsetMs=]
GET  /api/clips?shotId=<id> | ?sessionId=<id>        → the UI's read side
GET  /api/clips/<id>/file                            → Range-capable playback
```

Polling rather than pushing because the hub cannot reliably reach a camera: a
phone on the range moves between networks, and the GoPro is driven by a client
inside the hub process. Both can ask; neither can be told. Requests are
in-memory and single-use with a 120 s TTL — an unfulfilled ask is not history,
and two files cannot both be the clip one request asked for.

Two invariants worth not breaking:

- **Ingest never claims `sync: 'fine'`.** Whatever offset a client sends is
  derived from when it was told to stop, which is the trigger-time estimate by
  definition. Only a later impact-audio pass earns `fine`, through
  `setClipImpactOffset` (Phase 0 audit, decision 6). `impactOffsetMs` is
  nullable because 0 is a real answer — impact on the first frame — and cannot
  double as "unknown".
- **Bytes live under the data dir; the row stores a relative path**, so a
  `FAIRWAY_DATA_DIR` move does not orphan every clip. The read side re-checks
  that a path stays inside the clips directory: a row is only as trustworthy as
  whatever wrote it, and serving arbitrary files off the hub's disk is not a
  risk worth taking on that.

Cameras are configured, not assumed:
`HUB_CAMERAS=phone:face_on,gopro:down_the_line@172.24.106.51`. Unset means no
cameras and therefore no requests — a hub with nothing pointed at the bay should
not spend every shot asking an empty room for a clip. The optional `@address` is
what splits the two kinds of camera: a phone finds the hub itself, a GoPro can
be told nothing, so the hub runs the client for it and that client needs to know
which body to talk to. It rides on the camera entry rather than in a second
variable so there is still exactly one list of what is pointed at the bay.

**Phone swing camera** (`apps/fairway`, Settings › Swing camera; Tim, 2026-12-17,
iPhone 15 Pro Max on a tripod): the second camera client, and the first on
another device. A native module (`modules/swing-camera`, iOS only) films 1080p
at up to 240 fps into rolling 1 s segment files, keeps the last 10 s, and on
request cuts and joins the window around a shot without re-encoding.
`src/features/camera/capture-loop.ts` is the loop, with the GoPro driver's
rules: 5 s of run-up before the trigger and 1.5 s after, a request too old for
the buffer is refused, and so is a clip with under 1.5 s of run-up. The phone
places the trigger on its own clock from the `now` the pending list returns
(offset measured at the round-trip midpoint each poll). The hub needs
`HUB_CAMERAS=phone:face_on` (or `down_the_line`). Built and compile-checked
only; not yet run on the phone (Tim: build only for now). Three review rounds,
no open blockers or majors. To check on the first device run: dropped-frame
count at 1080p240 (shown on screen), heat over a long session, exposure at
1/240 s in the garage, that the joined HEVC clip plays everywhere, and that a
clip with a short hole keeps its timing in tools that ignore mp4 edit lists.
Known limit: one shot at a time, so a shot during a slow upload can be too old
for the buffer and is skipped. Android not run — no Android camera module;
the screen says iPhone only.

**GoPro driver** (`apps/hub/src/capture/gopro`, on the assumption the HERO 12
does Hindsight at 1080p120 — Tim, 2026-07-30): the first camera client, running
inside the hub. Per shot it locks the pre-roll with `shutter/start`, records
3.5 s forward, stops, waits out the encode, pulls the save over USB, trims it
and uploads it against the request that asked for it. `camera.ts` is the Open
GoPro 2.0 HTTP transport, `trim.ts` the ffmpeg shell-out, `driver.ts` the loop;
the camera and ffmpeg are the only things the tests fake.

It talks to the seam over loopback HTTP even though the registry is an object
away, so the contract has one shape rather than two — and so the driver could
move to a box next to the camera without changing.

Three things it will not do, all the same rule as the seam's own — a clip filed
against the wrong swing is worse than a missing one:

- **It refuses a request older than the pre-roll can reach back to.** Hindsight
  is a window ending at the trigger, so a request answered ~8.5 s late (15 s
  buffer, 5 s of run-up wanted, margin for the monitor's own lag) would save
  what happened AFTER the swing and file it as the swing.
- **It refuses a clip with under 1.5 s of measured run-up**, however the trim
  came out — a clip with no backswing in it is not a swing clip.
- **It does not trigger while Hindsight is down.** A save drops the buffer while
  the camera writes it; until status 106 is back, triggering would hand back a
  clip with no pre-roll at all.

**Everything is measured from the END of the file**, which is the only instant
in it the hub knows: the moment it said stop. The start is unknown twice over —
the buffer may not have been full, and `-c copy` snaps the cut back to the
previous keyframe, so the clip is some unknown amount longer at the front than
the trim asked for. So the driver asks for a generous tail and then computes
`impactOffsetMs = probedDuration - (stopTime - requestTime)`. Keyframe slop
lands in the pre-roll where it belongs, and the offset is right without anyone
knowing where the cut fell. The residual — the stop command's round trip, and
the monitor's own latency before `requestedAt` — is exactly what keeps every
clip `coarse` until the audio pass.

Operational notes: **ffmpeg is a hard dependency** (`brew install ffmpeg`); the
driver preflights it and refuses to start without it, because otherwise every
capture would pull 200 MB over USB and have nothing to do with it. An
unreachable camera is *not* fatal — the same watchdog that handles the ~15 min
idle self-disarm covers a cable plugged in after the hub started, so there is
one recovery path rather than three. Trimmed clips live under the data dir; the
untrimmed originals stay on the camera's card (~120 MB a shot), so clear it
between range trips.

**Impact frames** (`apps/hub/src/capture/eye-mini`, `impact-frames.ts`,
schema v13 `impact_frames`): the EYE MINI's own stills, pulled after every
shot through the capture seam. When a shot lands the hub opens an
`eye_mini:impact` capture request next to any camera's; the in-hub driver
answers it from `http://<mini>/SCAMIMG/CURRENT/` and uploads the whole set
in one `POST /api/impact-frames?request=<id>`. Read side:
`GET /api/impact-frames?shotId=|sessionId=` and
`GET /api/impact-frames/<id>/<name>`; the UI has an Impact viewer (composite
plus both cameras on one slider).

What the real Mini serves (2026-12-17): per shot, 24 frames from each of two
cameras (`image0_*`, `image1_*`, 240×180), 8–9 ball crops per camera,
`ballimpact.jpg` and `image.txt`, about 400 KB. The JPEGs are written ~1.2 s
**before** the shot packet reaches the hub; `image.txt` ~1 s after. Every
shot overwrites the folder.

Why a separate table rather than a kind of clip: a frame set has no
duration, frame rate or impact offset, and making those nullable on `clips`
would weaken every video row to fit a still. The request side is shared:
`CaptureSource`/`CaptureView` widen `ClipSource`/`ClipView` with
`eye_mini`/`impact`, and each upload endpoint refuses (409) the other kind's
request without spending it.

The same rule as clips, that a set filed against the wrong swing is worse
than none, comes down to three checks on `ballimpact.jpg`. Its write time,
from Apache's ETag in µs and moved onto the host clock using the Date
header's skew, must be from 6 s before the shot to 2 s after. Its ETag must differ from
the last set filed. And it must be unchanged after the pull. Only the
newest `eye_mini` request is answered; an older one is a shot whose frames
are already gone.

**Strike read off the frames — tried and removed** (was `eye-mini/strike.ts`,
schema v14 `impact_frames.strike_toe_mm`). Per
camera it measures, in the first frame where the ball moves (ball and face
still in contact; the cameras run at ~1,800 fps), the ball centre's
perpendicular distance from the fitted shaft line in mm, scaled by the
ball's own 42.67 mm, + toward the toe. The two cameras' readings are
averaged. Two things about the frames shape it: they are saved turned 180°,
and the 240×180 window is a crop that follows the ball, so positions only
compare within a frame. A camera whose contact frame doesn't read cleanly
(a corrupt, striped frame happens) is dropped.

**It is uncalibrated.** The cameras see the face at an angle, so 0 is not
face centre. Calibration point 1 (2026-12-17, 7 iron, foot powder): a
mark ~11 mm heel of the scoring-line centre, about mid-height, read
−16.9 mm (cameras −19.3 / −14.6). So face centre sits near −6 on this scale,
and more negative is more heel. **Calibration point 2 failed it.** A powdered toe strike (~21 mm toe,
~6 mm low) read −15.9, 1 mm from the heel shot's −16.9 although the marks
are ~32 mm apart. The shaft-line distance does not follow heel/toe from
these camera angles. The reader, its column and its fixtures were removed
(schema v15 drops the column); the frames of both marked shots are still
under `~/.fairway/clips` (sets `b46d7f21…` heel, `b0abd82a…` toe).

The candidate replacement, from the same two shots: while the ball is at
rest the Mini's crop holds still, so landmarks on the club can be tracked
across the pre-impact frames. The hosel's highlight travels on a straight
line, and the resting ball's perpendicular distance from that path is
perpendicular to the swing (so heel/toe) and does not depend on catching
the contact frame. On camera 0 it read 56 mm (heel shot) vs 71 mm (toe
shot): the right direction, about half the real 32 mm. Camera 1 lost the
highlight on the toe shot. Two points can't validate that, so it needs
about ten powder-marked shots spread across the face first.

The bright dot near the toe in the frames is the **Uneekor club sticker**
(Tim, 2026-12-17). It was tracked in the heel shot's pre-impact frames
(camera 0 frames 1–6, camera 1 frames 2–5) and not at all in the toe shot.
The Mini seeing it only sometimes may bear on face assurance always being 0.
As a heel/toe landmark it only holds while the sticker stays put:
re-sticking moves the zero, so any calibration built on it is per sticker
placement as well as per club. Each club's sticker sits slightly differently
(placed by hand), and foot powder interferes with the sticker (Tim), which
may be why it vanished on the powdered toe shot. That argues for the hosel
path, which doesn't involve the sticker, and for marking strikes without
powder over the sticker: mask it before spraying, or use impact tape or
dry-erase marker kept clear of it. Calibration stays per club either way,
since every head's geometry differs.

**Two-sticker test (2026-12-17, 7 iron).** A bar on the toe and a dot on the
heel cost the Mini **all** club data (assurance 0 on speed, path and attack).
Swapped, **bar on the heel and dot on the toe**, club speed, path and attack
came back at 95. Face, loft and strike were still 0. Both marks show bright
and separate in both cameras in every pre-impact frame, each on a straight
track, so they work as landmarks. But a first ratio (the resting ball's
distance to the bar's track over its distance to both tracks) read 0.46 on
camera 0 and 0.19 on camera 1 for the same shot: the ball centre sits
~21 mm in front of the face, so the ratio is not view-independent. It needs
fitting per camera against marked shots, not only a ruler measurement. 

The driver waits for `image.txt`, which the Mini writes 1–2.3 s after the
JPEGs, before pulling, and starts the pull over (up to 3 times) if
`ballimpact.jpg` moves mid-pull. The window is −6 s / +2 s around the shot.
A live false "next shot landed" alarm with the next shot 61 s away is what
showed this was needed.

Frames are kept as the device's JPEGs, not re-encoded: every shot where the
stickers read pairs them with a measured face and strike, which is the
labelled data for reading strike, and maybe face, from the images later.

**Clip playback in the UI**: a shot row with clips offers one button per view;
the player opens at impact (`#t=`) and reports duration, fps, frame size and how
well the sync is known. Clips are polled while a session is live rather than
pushed — one lands seconds after its shot, and none of that touches the store.

**Replay harness**: `apps/hub/src/services.spec.ts` drives the whole loop
headless (real monitor decode on fake TCP/UDP via `@golf/monitor/testing`,
real wrist service replaying `captures/*.ndjson`, real SQLite). All hub
logic is developed against it. The capture seam has its own
(`apps/hub/src/capture/testing.ts`) — real endpoints, registry, SQLite and clip
files, shared by the endpoint and driver specs. The driver runs against it on a
fake clock that only moves when the driver sleeps, so a nine-second capture
costs jest nothing and every derived timing is exactly reproducible.

## Waiting on Tim

1. **Live hardware run** — the EYE MINI half passed on 2026-12-17 (hub
   discovered, connected and stored shots). Still open: the HackMotion over
   the noble transport, which needs `FairwayHub.app` itself running, which
   needs a Full Disk Access grant while the repo is under `~/Documents`; and
   the face channels, which the Mini has not yet read off the stickers.
2. **API key** for the first real coach recap (path above).
3. **HERO 12 bench** when it arrives: `brew install ffmpeg`, firmware update,
   then `node tools/gopro-bench.mjs setup|clip|cycle|soak --ip <cam>` per
   GOPRO_CAPTURE.md, then the hub itself with
   `HUB_CAMERAS=gopro:down_the_line@<cam-ip>`. The driver is built on the
   assumption item 1 passes (Tim); the bench now verifies that path rather than
   deciding whether to write it. Buy the second body only on a clean pass.
4. **Who owns `impactOffsetMs`** once the pose worker exists — Python writing
   it directly (and `setClipImpactOffset` gets deleted), or the hub keeping the
   column and Python writing only pose results. Recommendation and reasoning
   under Next build steps 2; it blocks nothing until Python starts.

**Historical import is cancelled, not pending** (Tim, 2026-07-30): there is no
build on the phone, so `fairway.db` would be empty. The hub's own history is
the only history. Nothing is waiting on that file — do not re-add it.

## Feedback during a session (design, 2026-07-31 — not built)

The question this answers: mid-session, with baselines set, is the golfer
getting anything between shots or just pounding balls? Everything below is
already computed and none of it is surfaced — this is a display problem, not
an engine one.

**Three tiers, each with the cadence it can honestly support:**

| Tier | Cadence | What it may say |
|---|---|---|
| This shot | instant | "great — smash and start line passed, curve missed" |
| This session | accumulates live, settles at end | in-band count, dispersion, the coach recap |
| Cross-session | changes rarely | certification, changepoint, findings |

**Per shot, available now with no camera and no clip.** `GreatShotResult`
already carries `great` plus each criterion — `smash`, `strike`, `startLine`,
`curveDirection`, `carryWindow` — as an individual pass/fail, with
`lowSmashCause` when smash failed. It is computed from Mini and wrist data that
lands with the shot.

**The thing that makes a session not aimless is already in the data model.** An
active `TrainingBlock` carries a `tolerance` — one `metric`, a `center` (the
great-shot median at issue), a `halfWidth` band, and the `nGreat` it came from
— plus `remeasureShots`. That is a live scoreboard: this shot in the band or
not, "5 of 12" against a window that closes. Today it renders as a static panel
that states the target once and then says nothing while the golfer hits.

**The rule that keeps it honest: per-shot feedback REPORTS, it never
PRESCRIBES.** Two separate reasons, and the distinction matters because they
pull in different directions:

- Commentary across every dimension after every ball has the golfer chasing
  shot-to-shot noise by shot fifteen. That is the same reasoning already baked
  into the engine, which will not raise a finding without effect size, sessions
  and counts behind it, and will not prescribe for a pure bias at all.
- But feedback on the ONE metric the golfer declared they are working on is
  not that (Tim, 2026-07-31). The block scopes to a single metric by
  construction, so "did this shot hit the target" is one comparison against one
  declared number — not a shot evaluation. That is the mechanism practice runs
  on, and withholding it is what makes a session aimless.

So: one shot in band is an **observation, not a verdict**. The running count is
the signal, and `evaluateBlock`'s requirement that both the metric move and the
outcome improve stays exactly as it is.

**The one piece of real work**: `GET /api/insights` is an on-demand recompute
over all history. Re-running the whole engine after every ball is not viable —
this needs a cheaper live path or a debounce.

## Next build steps (in order)

1. **The live feedback loop** — needs no hardware and no pose, and it is the
   part of the session that would be felt first. Design settled 2026-07-31,
   see "Feedback during a session" below. Everything it shows is already
   computed; the work is surfacing it plus a cheaper live path for
   `/api/insights`.
2. **Phase 3: the pose worker** — Python (`uv`, MediaPipe) + §5.4 metrics,
   **no server** (see the decisions log). This is the front of the hardware
   queue: the GoPro path produces clips, and nothing yet reads one. The
   impact-audio pass that earns a clip `sync: 'fine'` belongs here too — every
   GoPro clip is `coarse` by construction, and it is the only thing that can
   change that.

   **Reads off disk** (Tim, 2026-07-31): both the clip bytes and the work list
   come straight from the data dir and `hub.db`, not over HTTP. The row stores
   a path RELATIVE to the clips dir, so the worker has to do the same
   `dataDir + relativePath` join `ClipStore` does, honour `FAIRWAY_DATA_DIR`
   the same way, and re-check that the joined path stays inside the clips
   directory — the read side already does, for the same reason.

   **Four things must land before any Python runs**, all hub-side and all
   needing no footage:

   - **WAL.** `openNodeDatabase` sets `foreign_keys` and nothing else, so the
     DB is on the default rollback journal and a writer takes an exclusive
     lock on the whole file. That is survivable today only because the one
     other process — the MCP server — is read-only. A Python writer against it
     gets sporadic `database is locked`. One pragma fixes it, and it helps
     what already ships: under WAL an MCP read no longer queues behind a shot
     being written.
   - **Somewhere to put the results.** The `clips` table holds `sync` and
     `impactOffsetMs` and nothing shaped like landmarks or §5.4 metrics.
   - **Schema stays TypeScript's.** One schema system was an explicit
     decision, and `@golf/data` migrations are it. Python writes rows, never
     DDL — otherwise two things believe they own the schema, which is the
     exact failure that decision exists to prevent.
   - **Decide who owns `impactOffsetMs`.** `setClipImpactOffset` has no
     production caller. If Python writes it directly that method is dead code
     and should go; the alternative is the hub keeping the column and Python
     writing only pose results. Recommendation: let Python own it — the audio
     pass is its work, and splitting one clip's write across two processes
     buys nothing. **Tim's call, not made yet.**

   **Cold start, and it is the real constraint.** A tolerance band is derived
   from the user's own great shots — that is why `nGreat` rides on the
   tolerance at all. For a pose metric that band cannot exist until pose has
   run over enough past great swings, so **pose's first job is backfilling
   history, not live feedback**. §6.10 already refuses to prescribe when a band
   is not derivable, so the system will not invent one; it just means the
   ordering is capture → backfill → band derivable → live loop.

   **Window the frames.** A 9 s clip at 120 fps is 1080 frames, but the swing
   is under two of those seconds and `impactOffsetMs` already says where it
   sits. Anchor the window off impact and run takeaway→impact — roughly 240
   frames. That is the difference between pose landing after the next shot and
   landing before the next ball is teed, so it decides whether pose feedback is
   live or fill-in-later. **Unmeasured — bench it early.**

   **Pose metrics slot in; they do not need a parallel path.**
   `InsightMetricKey` is a closed union of sixteen keys, all Mini- or
   wrist-derived. Baselines, findings, tolerance bands and bias-vs-variance are
   all keyed on that type, so a pose metric added to the union picks up every
   downstream behaviour for free.
3. **RN capture app** — ring-buffer spike first (chunked HEVC segments vs
   native AVAssetWriter), live per-shot clips only, no batch. The spike is the
   gate and needs a device; its outcome does not change the hub contract, only
   what fulfils it. Nothing else waits on this — the GoPro is a complete
   second view on its own.
4. **Second GoPro body** for the two-view station, on a clean bench. The driver
   is already per-view: two entries in `HUB_CAMERAS` with two addresses start
   two of them, each answering only its own requests.

## Decisions log (with rationale, chronological)

- **Hub = Node process + localhost web UI, permanently** (Tim). One runtime
  for BLE/sqlite, no Electron ABI rebuilds; the HTTP/WS server doubles as
  the Phase 2 phone endpoint. TCC solved by the app-bundle wrapper.
- **better-sqlite3 through the existing `@golf/data` `SqlDatabase` seam +
  hand-rolled migrations; no Drizzle** — one schema system for phone + hub.
- **`@stoprocent/noble`** for BLE (macOS 26 requirement); BLE code isolated
  in one transport file per the wrist/monitor seam pattern.
- **Schema v8**: `shots.intent` (stock/draw/fade/untagged = quarantine),
  `shots.warmup` (first 5 per session, re-taggable),
  `sessions.default_intent`. v7 (`wrist_swings`) came from the reform
  branch, merged.
- **Schema v10 `sessions.focus_club_id`, one club per session** (Tim). A
  single club — not a family (wedge/iron/wood) — because buckets are
  per-club: an "iron session" mixing 7i and 9i still splits into two
  half-depth buckets and clears no gate any sooner. Nullable and no FK: the
  focus club may be archived later, and imported rows may name a club that
  never landed on the hub.
- **RN transports moved to app edge** (`rn-monitor-transport.ts`), making
  `@golf/monitor` Node-pure; its in-memory fakes are the shared replay
  harness (`@golf/monitor/testing`).
- **No batch capture mode** (Tim) — live per-shot clips only.
- **Schema v11 `clips`; a clip is assigned to its shot, never joined to it**
  (see above). The FK to `shots` is real and NOT NULL, and `impact_offset_ms`
  is the table's only nullable column — a clip exists because the hub asked a
  camera for a *known* shot's pre-roll, so the only thing genuinely unknown at
  write time is where impact sits in the file. Clip bytes are not a `@golf/*`
  concern: the seam is hub-edge, same as the BLE, monitor and MCP transports.
- **Assume the HERO 12 does Hindsight at 1080p120** (Tim, 2026-07-30) — the
  driver was built on that assumption rather than waiting on the bench. The
  frame rate is the only thing item 1 can kill; the loop is rate-agnostic.
- **The GoPro driver measures from the end of the file, never the start**
  (see above). Keyframe snapping and a part-full buffer both move the start and
  neither moves the end, so anchoring there is what makes the impact offset
  survive not knowing where the cut landed.
- **The pose worker is a CLI, not a service** (2026-07-31). FastAPI was the
  original plan and it is dropped. A server earns its place when something
  needs to call it and wait; nothing does — pose is retrospective, exactly like
  the capture feeding it, and nobody is blocked on the answer mid-session.
  Without a server the work queue is a query ("clips with no pose row"), which
  makes the worker idempotent and resumable by construction: kill it mid-run
  and the next run picks up precisely what is left, because what is left is
  derived from the data rather than held in the worker. Same property that
  makes `runProgramLoop` safe on a GET. No port, no lifecycle, no health check,
  no "was it up when that clip landed" failure mode. Wanting pose to land
  DURING a session does not change this — it only changes how often the CLI
  runs (`--watch`, or started at session start).
- **The pose worker reads off disk** (Tim, 2026-07-31) — clips and work list
  both, straight from the data dir and `hub.db` rather than over HTTP. Note
  this is the opposite call from the GoPro driver, which goes over loopback
  HTTP on purpose; the difference is that the driver is a stand-in for a device
  that could be anywhere, and the worker never will be.
- **Coach = Managed Agents** in `@golf/coach` + hub edge client; recaps
  reuse `AnalysisVerdict`/`analyses` so the phone renders them unchanged.
- **MCP server is read-only and hand-framed** (see above). Tools live in
  `@golf/mcp` (pure, DataStore injected); the stdio transport lives at the hub
  edge — the same lib/edge seam as the BLE and monitor transports.
  Launched by `tools/fairway-mcp.sh`, deliberately NOT an nx target: nx writes
  a banner to stdout and for a stdio server stdout IS the protocol.
- **No phone import** (Tim, 2026-07-30) — nothing runs on the phone, so
  there is nothing to import.
- **EYE MINI spec correction**: the device never reports carry/offline —
  flight-model computed; face angle exists but is assurance-gated.
- **Vibrate 0xcb**: wired end-to-end, hardware-unverified, parked (Tim).

## Known gaps / debts

- Hub handedness is a constant (`right`) in `apps/hub/src/main.ts` —
  settings surface pending.
- **Every GoPro number is unverified against a real body.** The pre-roll (5 s),
  the forward hold (3.5 s) and the staleness margin (1.5 s) are reasoned, not
  measured; the encode budget (30 s) and the buffer-refill assumption come from
  GOPRO_CAPTURE.md's cadence math, which is thin at fast shot spacing. Bench
  item 3 is what tunes them.
- The camera's card is never cleared by the hub — it keeps the untrimmed
  originals (~120 MB a shot). Clear it between range trips or Hindsight runs
  out of room to save into.
- **The UI cannot tell "still working" from "never coming".** A shot whose
  capture the driver refused — request went stale, pre-roll too short — shows
  an empty Clip cell forever, identical to one still encoding. Harmless today;
  a lie the moment anything shows an "analyzing" state, so the terminal states
  (`capturing` / `analyzing` / `no clip — too late to catch it`) have to land
  with it.
- **SQLite is on the default rollback journal, not WAL** (`openNodeDatabase`
  sets `foreign_keys` and nothing else). Fine while the only second process is
  the read-only MCP server; blocks the pose worker, and until it changes an MCP
  read can queue behind a shot being written.
- No CI. `yarn nx run-many -t test,typecheck,lint` is the manual gate
  (17 projects, 644 tests — re-run green as of this commit).
- Nx cannot build a project graph while sibling git worktrees are checked
  out: each one holds a second copy of every `libs/*` project.json and the
  duplicate names fail the whole graph. `.nxignore` excludes
  `.claude/worktrees`, which is what makes the gate runnable from the main
  checkout. A worktree still needs its own `yarn install` before it can run
  anything; the main checkout is installed.
- `IMPACT_OFFSET_MS` (wrist coach keyframes) still untuned; needs hardware
  sessions.
- **One recap per focused session, not per range trip.** Focus sessions
  mean a three-club range trip now ends three sessions, and `onSessionEnd`
  fires the coach each time — three narrower recaps instead of one. Each is
  internally coherent (one club, its own findings) and the memory store
  carries the day-level arc, so this is livable, but if Tim wants a single
  trip-level recap the fix is a day-scoped export: gather every session
  that started on the same local day and emit one payload with a block per
  focus. `runDailyCoachRecap` is single-session today.
- `config.wrist.flipExtensionMarginDeg` (3°) is a placeholder; it gates the
  `flipFlag` that low-smash cause disambiguation reads.
