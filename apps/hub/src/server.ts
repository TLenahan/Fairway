import { readFile } from 'node:fs/promises';
import { createServer, IncomingMessage, Server } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';

import { flightModel } from '@golf/flight-model';
import { TRAINING_DEFAULTS } from '@golf/training';
import { Environment, practiceDayOf, WristDevice } from '@golf/types';
import { WebSocket, WebSocketServer } from 'ws';

import { sweepClips } from './capture/clip-sweep';
import {
  CaptureEndpointDeps,
  handleCameraRequest,
  handleCaptureRequest,
} from './capture/endpoint';
import { buildInsightsPayload, insightsHeld } from './insights-payload';
import { RecapTracker, loadRecaps } from './recap-endpoint';
import { HubServices } from './services';
import {
  HubCommand,
  HubInsightsPayload,
  RecapsPayload,
  SnapshotMessage,
  WedgeGameWire,
} from './shared/protocol';
import { FocusPick } from './focus-pick';
import { Ladder } from './ladder';
import { FocusWork } from './focus-work';
import { buildSnapshot } from './snapshot';
import { STRAP_ON_FROM } from './strap-on';
import { TrainingDay, WORK_VISITS_CHOICE } from './training-day';
import { WedgeGame } from './wedge-game';
import {
  clearCalibrationAfterEachVisit,
  HubWristCalibration,
} from './wrist-calibration';

/**
 * HTTP + WebSocket surface for the hub, on loopback: serves the session UI and
 * pushes full-state snapshots on every store change. The phone camera has its
 * own port on the local network (`cameraPort`), serving only its endpoints.
 */

/**
 * Names this machine answers to: loopback, its own network addresses, and its
 * host name with and without `.local` (how a tablet finds a Mac or a Pi).
 */
export function localHostnames(): Set<string> {
  const names = new Set(['localhost', '127.0.0.1', '[::1]']);
  const base = hostname()
    .toLowerCase()
    .replace(/\.(local|localdomain)$/, '');
  names.add(base);
  names.add(`${base}.local`);
  for (const list of Object.values(networkInterfaces())) {
    for (const address of list ?? []) {
      names.add(
        address.family === 'IPv6' ? `[${address.address}]` : address.address,
      );
    }
  }
  return names;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Whether a WebSocket upgrade may drive the hub. The socket carries commands.
 * It listens on loopback only, but a page in a browser on this machine can
 * still reach loopback, so:
 *  - a browser page must come from the hub itself (Origin matches Host), and
 *    that Host must be one of this machine's own names, which stops a page
 *    that re-points its own domain at the hub;
 *  - a client with no Origin (not a browser) must be on this machine.
 */
export function socketAllowed(
  origin: string | undefined,
  host: string | undefined,
  remoteAddress: string | undefined,
  localNames: Set<string>,
): boolean {
  if (!origin) return LOOPBACK.has(remoteAddress ?? '');
  if (!host) return false;
  try {
    const page = new URL(origin);
    const served = new URL(`http://${host}`);
    return page.host === host && localNames.has(served.hostname);
  } catch {
    return false;
  }
}

export interface HubServerConfig {
  services: HubServices;
  environment: Environment;
  uiDir: string;
  port: number;
  /** fires once the golfer ends a practice day — the coach-recap hook */
  onPracticeDayEnd?(day: string): void;
  /**
   * State of the in-flight coach recap, owned by whoever drives
   * `onPracticeDayEnd`. Optional so tests can stand the server up without a coach;
   * absent reports 'idle'.
   */
  recapTracker?: RecapTracker;
  /**
   * Clip ingest + playback (Phase 2). Optional so a hub with no cameras — and
   * every test that does not care about them — stands up without a clips
   * directory; absent means the /api/clips routes 404 like any other path.
   */
  capture?: CaptureEndpointDeps;
  /**
   * The port a phone camera reaches the hub on, over the local network.
   * Only the two camera endpoints are served there (training design §12):
   * the UI, the clip files and the command socket stay on loopback. Absent:
   * nothing listens beyond this machine.
   */
  cameraPort?: number;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const INSIGHTS_PATH = '/api/insights';
const RECAPS_PATH = '/api/recaps';
const RECAP_LIMIT = 5;
const PLAN_REFRESH_MS = 5 * 60_000;
/** how often an open visit is checked for 10 quiet minutes */
const IDLE_CHECK_MS = 30_000;

export async function startHubServer(config: HubServerConfig): Promise<{
  server: Server;
  /** the phone camera's server on the local network, when there is one */
  cameraServer: Server | null;
  close(): Promise<void>;
}> {
  const { services } = config;
  const clubs = await services.data.listClubs();
  const wristCandidates: WristDevice[] = [];

  const wristCalibration = services.wrist
    ? new HubWristCalibration(services.wrist, () => pushSnapshots())
    : null;

  // Every visit (a session) gets its own calibration (section 12).
  const unwatchVisits = wristCalibration
    ? clearCalibrationAfterEachVisit(services.store, wristCalibration)
    : () => undefined;

  // The day plan: worked out again whenever a session starts or ends, the
  // day is ended, and every few minutes so a new day turns over on its own.
  const trainingDay = new TrainingDay(services.data, clubs);
  /** old swing clips off the disk (§12), at start and as each day ends */
  const sweep = async (): Promise<void> => {
    if (!config.capture) return;
    const swept = await sweepClips(
      services.data,
      config.capture.clips,
      TRAINING_DEFAULTS.clipKeepPracticeDays,
    );
    if (swept > 0) console.log(`[capture] ${swept} old clips deleted`);
  };
  sweep().catch((err: Error) =>
    console.error('[capture] clip sweep failed:', err.message),
  );
  const wedgeGame = new WedgeGame(services.data, clubs);
  const focusWork = new FocusWork(services.data, clubs);
  // in the background, a slice at a time; its result is pushed when done
  const focusPick = new FocusPick(
    services.data,
    clubs,
    (launch) => flightModel.simulate(launch, config.environment),
    () => pushSnapshots(),
  );
  const ladder = new Ladder(services.data, clubs);
  let focusRefused: string | null = null;
  let wedgeWire: WedgeGameWire | null = null;
  let planGeneration = 0;
  // the wedge game first: it sets its two visits in the plan
  const refreshAll = async (): Promise<void> => {
    planGeneration += 1;
    const generation = planGeneration;
    const wedge = await wedgeGame.wire();
    await focusWork.refresh();
    await focusPick.refresh();
    await ladder.refresh();
    await trainingDay.refresh(
      services.store.getState().dayEndedAt,
      wedge,
      focusWork.planFocus(),
    );
    if (generation === planGeneration) wedgeWire = wedge;
  };
  const refreshPlan = (): void => {
    refreshAll()
      .then(() => pushSnapshots())
      .catch((err: unknown) =>
        console.error('[training] day plan failed', err),
      );
  };
  await refreshAll();
  let planKey = '';
  const unwatchPlan = services.store.subscribe((state) => {
    // the ball count moves with every ball
    const key = `${state.session?.id ?? ''}|${state.dayEndedAt ?? ''}|${state.sessionShots.length}`;
    if (key === planKey) return;
    planKey = key;
    refreshPlan();
  });
  const planTimer = setInterval(refreshPlan, PLAN_REFRESH_MS);
  // a visit closes after 10 minutes with no swing or shot (§12)
  const idleTimer = setInterval(() => {
    services.store
      .getState()
      .closeIdleVisit(Date.now(), TRAINING_DEFAULTS.visitIdleMin * 60_000)
      .catch((err: unknown) => console.error('[training] idle close', err));
  }, IDLE_CHECK_MS);

  services.wrist?.on('device', (device) => {
    if (!wristCandidates.some((d) => d.id === device.id)) {
      wristCandidates.push(device);
      pushSnapshots();
    }
  });

  const httpServer = createServer((req, res) => {
    void (async () => {
      // Base is a formality — the hub only ever listens on loopback — but the
      // capture endpoints carry query strings, and a raw `req.url` compare
      // would treat `/api/clips?shotId=x` as a different route from
      // `/api/clips`.
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname === '/' ? '/index.html' : url.pathname;

      if (config.capture) {
        try {
          if (await handleCaptureRequest(config.capture, req, res, url)) return;
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          res
            .writeHead(500, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error }));
          return;
        }
      }

      // Findings and baselines are windowed over the whole shot history, so
      // insights are pulled on demand rather than riding the per-shot snapshot
      // push — recomputing the engine on every shot would be wasted work.
      // The GET is read-only: it writes nothing.
      if (path === INSIGHTS_PATH) {
        try {
          const payload: HubInsightsPayload = (await insightsHeld(
            services.data,
          ))
            ? { held: true }
            : {
                held: false,
                insights: await buildInsightsPayload(services.data),
              };
          res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify(payload));
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          res
            .writeHead(500, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error }));
        }
        return;
      }

      // Stored recaps plus the state of the run in flight, in one response:
      // a UI that fetched them separately could show an empty list while the
      // coach was mid-run and call it "no recap".
      if (path === RECAPS_PATH) {
        try {
          const tracked = config.recapTracker?.snapshot();
          const payload: RecapsPayload = {
            status: tracked?.status ?? 'idle',
            error: tracked?.error ?? null,
            recaps: await loadRecaps(services.data, RECAP_LIMIT),
          };
          res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify(payload));
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          res
            .writeHead(500, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error }));
        }
        return;
      }

      const ext = path.slice(path.lastIndexOf('.'));
      const type = CONTENT_TYPES[ext];
      if (!type || path.includes('..')) {
        res.writeHead(404).end();
        return;
      }
      try {
        const body = await readFile(join(config.uiDir, path));
        res.writeHead(200, { 'content-type': type }).end(body);
      } catch {
        res.writeHead(404).end();
      }
    })();
  });

  // This socket carries commands (start/end a session, connect the Mini): see
  // socketAllowed for who may open it.
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    verifyClient: (info: { origin: string; req: IncomingMessage }) =>
      socketAllowed(
        info.origin,
        info.req.headers.host,
        info.req.socket.remoteAddress,
        // Read per connection: a Pi's address can change after the hub starts.
        localHostnames(),
      ),
  });

  const snapshotMessage = (): string => {
    const state = services.store.getState();
    const message: SnapshotMessage = {
      type: 'snapshot',
      snapshot: buildSnapshot(state, {
        clubs,
        wristCandidates,
        environment: config.environment,
        wristCalibration: wristCalibration?.state() ?? null,
        trainingDay: trainingDay.wire(),
        wedgeGame: wedgeWire,
        focus: focusWork.wire(),
        strokes: focusPick.wire(),
        focusRefused,
        ladderHelp: ladder.help(state.activeVisit, state.sessionShots),
        ladderVerdict: ladder.verdict(state.sessionShots),
        ladderWedges: ladder.hasWedges(),
      }),
    };
    return JSON.stringify(message);
  };

  let pushTimer: NodeJS.Timeout | null = null;
  const pushSnapshots = (): void => {
    // trailing-edge coalesce: bursts of store updates become one push
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      const message = snapshotMessage();
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) client.send(message);
      }
    }, 50);
  };

  const unsubscribe = services.store.subscribe(pushSnapshots);
  // the ladder drill is the free visit's: any other visit ends it, whichever
  // of the two finished starting last (commands aren't queued)
  const unwatchDrill = services.store.subscribe((state) => {
    if (state.drill && state.activeVisit && state.activeVisit.kind !== 'free')
      state.endDrill();
  });

  const dispatch = async (command: HubCommand): Promise<void> => {
    const store = services.store.getState();
    switch (command.cmd) {
      case 'startDiscovery':
        return store.startDiscovery();
      case 'connectMini':
        return store.connect(command.ip);
      case 'disconnectMini':
        return store.disconnect();
      case 'startSession':
        return store.startSession(config.environment, {
          ...(command.intent ? { defaultIntent: command.intent } : {}),
          ...(command.focusClubId ? { focusClubId: command.focusClubId } : {}),
        });
      case 'endSession':
        return store.endSession();
      case 'startVisit': {
        const visit = trainingDay.visit(command.index);
        if (
          !visit ||
          visit.status === 'done' ||
          visit.status === 'waiting' ||
          visit.status === 'now'
        ) {
          return;
        }
        if (visit.kind === 'wedge-game') {
          const slot =
            (trainingDay.wire()?.visits ?? [])
              .filter((v) => v.kind === 'wedge-game')
              .findIndex((v) => v.index === visit.index) + 1;
          const game = await wedgeGame.startVisit(slot);
          // a double tap: the first tap already started it
          if (
            !game ||
            services.store.getState().activeVisit?.index === visit.index
          ) {
            return;
          }
          return store.startVisit(
            config.environment,
            {
              kind: visit.kind,
              index: visit.index,
              balls: game.balls,
              testBalls: game.testBalls,
              showAfter: 'visit',
              restrapAfterBall: null,
              steps: game.steps,
            },
            null,
          );
        }
        if (visit.kind === 'work') {
          const work = focusWork.visitCue();
          if (!work || !visit.clubId) return;
          return store.startVisit(
            config.environment,
            {
              kind: visit.kind,
              index: visit.index,
              balls: visit.balls,
              testBalls: visit.testBalls,
              showAfter: visit.showAfter,
              restrapAfterBall: null,
              // ball 1 uncued, its numbers after the visit; the cued balls
              // show the move's number after each until step 1 passes
              steps: [
                {
                  fromBall: 1,
                  clubId: visit.clubId,
                  targetM: null,
                  showAfter: 'visit',
                  wedgeTargetId: null,
                },
                {
                  fromBall: 2,
                  clubId: visit.clubId,
                  targetM: null,
                  showAfter: work.cuedShowAfter,
                  wedgeTargetId: null,
                },
              ],
              cue: work.cue,
            },
            visit.clubId,
          );
        }
        // the free visit stops before the day goes over the ball limit
        const freeLeft =
          visit.kind === 'free'
            ? (trainingDay.wire()?.freeBallsLeft ?? null)
            : null;
        if (freeLeft === 0) return;
        return store.startVisit(
          config.environment,
          {
            kind: visit.kind,
            index: visit.index,
            firstBall: visit.firstBall,
            balls: freeLeft ?? visit.balls,
            testBalls: visit.testBalls,
            showAfter: visit.showAfter,
            restrapAfterBall: visit.restrapAfterBall,
          },
          visit.clubId,
        );
      }
      case 'measureStrapOnAgain':
        await services.data.setChoice(STRAP_ON_FROM, practiceDayOf(Date.now()));
        await focusPick.refresh();
        return refreshPlan();
      case 'setWorkVisits':
        await services.data.setChoice(
          WORK_VISITS_CHOICE,
          String(command.count),
        );
        return refreshPlan();
      case 'chooseCue':
        await focusWork.chooseCue(command.cueId);
        return refreshPlan();
      case 'writeCue':
        await focusWork.writeCue(command.text);
        return refreshPlan();
      case 'startFocus':
        focusRefused = await focusPick.start({
          clubId: command.clubId,
          missId: command.missId,
          move: command.move,
          lesson: command.lesson,
          cues: command.cues,
        });
        return refreshPlan();
      case 'setCueInHead':
        await focusWork.setCueInHead(command.sessionId, command.answer);
        return refreshPlan();
      case 'predictExperiment':
        await wedgeGame.predict(command.prediction);
        return refreshPlan();
      case 'closeExperiment':
        await wedgeGame.close();
        return refreshPlan();
      case 'endPracticeDay': {
        const day = await store.endPracticeDay();
        if (day !== null) config.onPracticeDayEnd?.(day);
        await sweep();
        return;
      }
      case 'selectClub':
        return store.selectClub(command.clubId);
      case 'setActiveIntent':
        return store.setActiveIntent(command.intent);
      case 'setActiveCall':
        return store.setActiveCall(command.call);
      case 'setShowAfter':
        return store.setShowAfter(command.showAfter);
      case 'setBall':
        return store.setBall(command.ball);
      case 'setShotGuess':
        return store.setShotGuess(command.shotId, command.side, command.depth);
      case 'startWristScan':
        wristCandidates.length = 0;
        return store.startWristScan();
      case 'stopWristScan':
        return store.stopWristScan();
      case 'connectWrist':
        return store.connectWrist(command.deviceId);
      case 'disconnectWrist':
        return store.disconnectWrist();
      case 'dismissWristAlert':
        return store.dismissWristAlert();
      case 'openWristCalibration':
        return wristCalibration?.openCapture();
      case 'wristInPosition':
        return wristCalibration?.inPosition();
      case 'restartWristCalibration':
        return wristCalibration?.restart();
      case 'startDrill': {
        // the ladder drill runs in the free visit, or with no visit at all
        const visit = services.store.getState().activeVisit;
        if (visit && visit.kind !== 'free') return;
        // it needs the wrist sensor: nothing to judge without it
        if (store.wristConnection !== 'connected') return;
        return store.startDrill(ladder.wedges().map((w) => w.id));
      }
      case 'endDrill':
        return store.endDrill();
      case 'selectDrillRung':
        return store.selectDrillRung(command.clubId, command.rung);
      case 'closeWristCalibration':
        return wristCalibration?.closeCapture();
    }
  };

  wss.on('connection', (socket) => {
    socket.send(snapshotMessage());
    socket.on('message', (raw) => {
      let command: HubCommand;
      try {
        command = JSON.parse(String(raw)) as HubCommand;
      } catch {
        return;
      }
      dispatch(command).catch((err: Error) =>
        console.error(`[hub] command ${command.cmd} failed:`, err.message),
      );
    });
  });

  await new Promise<void>((resolve) =>
    httpServer.listen(config.port, '127.0.0.1', resolve),
  );

  const capture = config.capture;
  const cameraServer =
    capture && config.cameraPort !== undefined
      ? createServer((req, res) => {
          const url = new URL(req.url ?? '/', 'http://localhost');
          handleCameraRequest(capture, req, res, url)
            .then((handled) => {
              if (!handled) res.writeHead(404).end();
            })
            .catch((err: unknown) => {
              const error = err instanceof Error ? err.message : String(err);
              res
                .writeHead(500, { 'content-type': 'application/json' })
                .end(JSON.stringify({ error }));
            });
        })
      : null;
  if (cameraServer)
    await new Promise<void>((resolve) =>
      cameraServer.listen(config.cameraPort, '0.0.0.0', resolve),
    );

  return {
    server: httpServer,
    cameraServer,
    async close(): Promise<void> {
      unsubscribe();
      unwatchDrill();
      unwatchVisits();
      unwatchPlan();
      clearInterval(planTimer);
      clearInterval(idleTimer);
      if (pushTimer) clearTimeout(pushTimer);
      wss.close();
      await new Promise<void>((resolve, reject) =>
        httpServer.close((err) => (err ? reject(err) : resolve())),
      );
      if (cameraServer)
        await new Promise<void>((resolve, reject) =>
          cameraServer.close((err) => (err ? reject(err) : resolve())),
        );
    },
  };
}
