import { createServer, Server } from 'node:net';

import { decodeShot } from '@golf/monitor';
import { SAMPLE_SHOT } from '@golf/monitor/testing';
import { MeasuredShot } from '@golf/types';

import { createNodeTcpFactory } from '../transports/tcp';
import { MockGsproServer, startMockGspro } from './mock-server';
import { GsproRelay, GsproRelayConfig, RelayStatus } from './relay';

interface LogEntry {
  event: string;
  fields: Record<string, unknown> | undefined;
}

const shotWithGuid = (guid: string): MeasuredShot => ({
  ...decodeShot(SAMPLE_SHOT.raw_shotdataEX1),
  shotGuid: guid,
});

async function waitUntil(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A port nothing is listening on (yet). */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

describe('GsproRelay against the mock GSPro', () => {
  let mock: MockGsproServer | null = null;
  let server: Server | null = null;
  let relay: GsproRelay | null = null;
  let logs: LogEntry[];
  let statuses: RelayStatus[];

  const makeRelay = (port: number, overrides: Partial<GsproRelayConfig> = {}): GsproRelay => {
    relay = new GsproRelay({
      host: '127.0.0.1',
      port,
      tcp: createNodeTcpFactory(),
      dryRun: false,
      heartbeatMs: 50,
      maxShotAgeMs: 15_000,
      ackTimeoutMs: 1000,
      connectTimeoutMs: 500,
      backoffInitialMs: 20,
      backoffMaxMs: 100,
      log: (event, fields) => logs.push({ event, fields }),
      onStatus: (s) => statuses.push(s),
      ...overrides,
    });
    return relay;
  };
  const logged = (event: string): LogEntry[] => logs.filter((l) => l.event === event);

  beforeEach(() => {
    logs = [];
    statuses = [];
  });

  afterEach(async () => {
    relay?.stop();
    relay = null;
    await mock?.close();
    mock = null;
    await new Promise<void>((res) => (server ? server.close(() => res()) : res()));
    server = null;
  });

  it('heartbeats on connect and on every interval', async () => {
    mock = await startMockGspro({ port: 0 });
    const r = makeRelay(mock.port);
    r.start();
    await waitUntil(() => mock!.heartbeats.length >= 3);
    expect(mock.invalid).toEqual([]);
    expect(mock.heartbeats[0].ShotDataOptions.IsHeartBeat).toBe(true);
    expect(r.status.state).toBe('connected');
  });

  it('sends shots with incrementing ShotNumber and records the 200s', async () => {
    mock = await startMockGspro({ port: 0 });
    const r = makeRelay(mock.port);
    r.setMonitorConnected(true);
    r.start();
    await waitUntil(() => r.status.state === 'connected');
    r.sendShot(shotWithGuid('a'));
    r.sendShot(shotWithGuid('b'));
    await mock.waitForShots(2);
    expect(mock.invalid).toEqual([]);
    expect(mock.shots.map((s) => s.ShotNumber)).toEqual([1, 2]);
    expect(mock.shots[0].BallData?.Speed).toBe(58.37);
    expect(mock.shots[0].ShotDataOptions.LaunchMonitorIsReady).toBe(true);
    await waitUntil(() => r.status.shotsAcknowledged === 2);
    // heartbeats after a shot carry the last ShotNumber, not a new one
    const before = mock.heartbeats.length;
    await waitUntil(() => mock!.heartbeats.length > before);
    expect(mock.heartbeats[mock.heartbeats.length - 1].ShotNumber).toBe(2);
  });

  it('logs the player information GSPro sends on connect', async () => {
    mock = await startMockGspro({ port: 0 });
    makeRelay(mock.port).start();
    await waitUntil(() => logged('player').length === 1);
    expect(logged('player')[0].fields).toEqual({ handed: 'RH', club: 'DR' });
    expect(statuses.at(-1)?.player).toEqual({ handed: 'RH', club: 'DR' });
  });

  it('reconnects after GSPro hangs up', async () => {
    mock = await startMockGspro({ port: 0 });
    const r = makeRelay(mock.port);
    r.start();
    await waitUntil(() => mock!.connections === 1 && r.status.state === 'connected');
    mock.dropClients();
    await waitUntil(() => mock!.connections === 2 && r.status.state === 'connected');
    expect(logged('disconnected')).toHaveLength(1);
    r.sendShot(shotWithGuid('after'));
    await mock.waitForShots(1);
    expect(mock.invalid).toEqual([]);
  });

  it('keeps retrying while GSPro is down, then connects when it appears', async () => {
    const port = await freePort();
    const r = makeRelay(port);
    r.start();
    await waitUntil(() => logs.some((l) => l.event === 'connect_failed'));
    expect(r.status.state).not.toBe('connected');
    mock = await startMockGspro({ port });
    await waitUntil(() => r.status.state === 'connected');
    // failures are logged sparingly, not once per attempt
    expect(logged('connect_failed').length).toBeLessThan(3);
  });

  it('queues only the latest shot while disconnected', async () => {
    const port = await freePort();
    const r = makeRelay(port);
    r.start();
    r.sendShot(shotWithGuid('old'));
    r.sendShot(shotWithGuid('new'));
    expect(logged('shot_replaced')[0].fields).toEqual({ dropped: 'old', by: 'new' });
    mock = await startMockGspro({ port });
    await mock.waitForShots(1);
    await new Promise((res) => setTimeout(res, 150));
    expect(mock.shots).toHaveLength(1);
    expect(logged('shot_sent')[0].fields?.shotGuid).toBe('new');
  });

  it('drops a queued shot that went stale before the reconnect', async () => {
    let now = 1_000_000;
    const port = await freePort();
    const r = makeRelay(port, { maxShotAgeMs: 5000, now: () => now });
    r.start();
    r.sendShot(shotWithGuid('stale'));
    now += 6000;
    mock = await startMockGspro({ port });
    await waitUntil(() => logged('shot_dropped_stale').length === 1);
    await new Promise((res) => setTimeout(res, 150));
    expect(mock.shots).toHaveLength(0);
    expect(logged('shot_dropped_stale')[0].fields).toMatchObject({ shotGuid: 'stale', ageMs: 6000 });
  });

  it('treats a missing acknowledgement as a dead socket, without resending the shot', async () => {
    mock = await startMockGspro({ port: 0, silent: true });
    const r = makeRelay(mock.port, { ackTimeoutMs: 100 });
    r.start();
    await waitUntil(() => r.status.state === 'connected');
    r.sendShot(shotWithGuid('once'));
    await waitUntil(() => logged('shot_unacknowledged').length === 1);
    await waitUntil(() => mock!.connections === 2 && r.status.state === 'connected');
    await new Promise((res) => setTimeout(res, 100));
    expect(mock.shots).toHaveLength(1);
  });

  it('sends readiness changes immediately and clears the ball when the MINI drops', async () => {
    mock = await startMockGspro({ port: 0 });
    const r = makeRelay(mock.port, { heartbeatMs: 60_000 });
    r.start();
    await waitUntil(() => mock!.heartbeats.length === 1);
    r.setMonitorConnected(true);
    r.setBallDetected(true);
    await waitUntil(() => mock!.heartbeats.length === 3);
    expect(mock.heartbeats[2].ShotDataOptions).toMatchObject({
      LaunchMonitorIsReady: true,
      LaunchMonitorBallDetected: true,
    });
    r.setMonitorConnected(false);
    await waitUntil(() => mock!.heartbeats.length === 4);
    expect(mock.heartbeats[3].ShotDataOptions).toMatchObject({
      LaunchMonitorIsReady: false,
      LaunchMonitorBallDetected: false,
    });
    // an unchanged value sends nothing
    r.setMonitorConnected(false);
    await new Promise((res) => setTimeout(res, 100));
    expect(mock.heartbeats).toHaveLength(4);
  });

  it('dry run prints the JSON and never opens a socket', () => {
    const printed: string[] = [];
    const r = makeRelay(921, {
      dryRun: true,
      tcp: {
        connect: () => {
          throw new Error('dry run must not connect');
        },
      },
      print: (line) => printed.push(line),
    });
    r.start();
    r.sendShot(shotWithGuid('dry'));
    expect(printed).toHaveLength(2);
    expect(JSON.parse(printed[0]).ShotDataOptions.IsHeartBeat).toBe(true);
    expect(JSON.parse(printed[1]).BallData.Speed).toBe(58.37);
  });

  it('never calls an accept-then-drop link connected, and keeps the queued shot for a real one', async () => {
    const port = await freePort();
    let accepted = 0;
    const dropper = createServer((socket) => {
      accepted++;
      socket.destroy();
    });
    await new Promise<void>((res) => dropper.listen(port, '127.0.0.1', () => res()));
    const r = makeRelay(port);
    r.start();
    r.sendShot(shotWithGuid('keep'));
    await waitUntil(() => accepted >= 3);
    expect(statuses.some((s) => s.state === 'connected')).toBe(false);
    expect(logged('connected')).toHaveLength(0);
    expect(logged('handshake_failed').length).toBeGreaterThanOrEqual(1);
    await new Promise<void>((res) => dropper.close(() => res()));
    mock = await startMockGspro({ port });
    await mock.waitForShots(1);
    expect(logged('shot_sent')[0].fields?.shotGuid).toBe('keep');
    // the mock's 201 alone does not count; two quiet heartbeats do
    expect(logged('connected')[0].fields?.proof).toBe('alive');
  });

  it('promotes a silent but stable link after two heartbeats', async () => {
    mock = await startMockGspro({ port: 0, silent: true });
    const r = makeRelay(mock.port);
    r.start();
    await waitUntil(() => r.status.state === 'handshaking');
    await waitUntil(() => r.status.state === 'connected');
    expect(logged('connected')[0].fields?.proof).toBe('alive');
  });

  it('never credits a heartbeat reply to a shot', async () => {
    mock = await startMockGspro({ port: 0, replyToHeartbeats: true, answerShots: false });
    const r = makeRelay(mock.port, { ackTimeoutMs: 300 });
    r.start();
    await waitUntil(() => logged('heartbeats_answered').length === 1);
    r.sendShot(shotWithGuid('unanswered'));
    // heartbeats keep getting 200s, but the shot's never comes
    await waitUntil(() => logged('shot_unacknowledged').length === 1);
    expect(r.status.shotsAcknowledged).toBe(0);
  });

  it('matches the shot released at connect to its own reply when GSPro answers heartbeats', async () => {
    const port = await freePort();
    const r = makeRelay(port, { ackTimeoutMs: 300 });
    r.start();
    r.sendShot(shotWithGuid('queued'));
    mock = await startMockGspro({ port, replyToHeartbeats: true });
    await waitUntil(() => r.status.shotsAcknowledged === 1);
    await new Promise((res) => setTimeout(res, 400));
    expect(logged('shot_unacknowledged')).toHaveLength(0);
    expect(mock.shots).toHaveLength(1);
    expect(mock.connections).toBe(1);
  });

  it('un-learns heartbeat replies after a stray reply, on a fresh connection', async () => {
    let connection = 0;
    server = createServer((socket) => {
      connection++;
      // one stray 200 on the first connection only; afterwards shots alone are answered
      if (connection === 1) socket.write('{"Code":200,"Message":"stray"}');
      socket.on('data', (chunk) => {
        if (chunk.toString().includes('"IsHeartBeat":false')) socket.write('{"Code":200}');
      });
      socket.on('error', () => undefined);
    });
    await new Promise<void>((res) => server!.listen(0, '127.0.0.1', () => res()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const r = makeRelay(port, { ackTimeoutMs: 300 });
    r.start();
    await waitUntil(() => logged('heartbeats_unanswered').length === 1);
    await waitUntil(() => connection === 2 && r.status.state === 'connected');
    r.sendShot(shotWithGuid('after'));
    await waitUntil(() => r.status.shotsAcknowledged === 1);
    await new Promise((res) => setTimeout(res, 300));
    expect(logged('heartbeats_unanswered')).toHaveLength(1);
    expect(logged('shot_unacknowledged')).toHaveLength(0);
  });

  it('times each shot from its own send, not the first one still waiting', async () => {
    mock = await startMockGspro({ port: 0, shotReplyDelayMs: 200 });
    const r = makeRelay(mock.port, { ackTimeoutMs: 300 });
    r.start();
    await waitUntil(() => r.status.state === 'connected');
    r.sendShot(shotWithGuid('one'));
    await new Promise((res) => setTimeout(res, 250));
    r.sendShot(shotWithGuid('two'));
    await waitUntil(() => r.status.shotsAcknowledged === 2);
    await new Promise((res) => setTimeout(res, 200));
    expect(logged('shot_unacknowledged')).toHaveLength(0);
    expect(mock.connections).toBe(1);
  });

  it('re-publishes status on every tick so readers can spot a dead hub', async () => {
    mock = await startMockGspro({ port: 0 });
    const r = makeRelay(mock.port);
    r.start();
    await waitUntil(() => r.status.state === 'connected');
    const before = statuses.length;
    await new Promise((res) => setTimeout(res, 220));
    expect(statuses.length - before).toBeGreaterThanOrEqual(3);
    expect(statuses.at(-1)).toMatchObject({ state: 'connected', pid: process.pid });
  });

  it('stops cleanly: no reconnects, nothing sent afterwards', async () => {
    mock = await startMockGspro({ port: 0 });
    const r = makeRelay(mock.port);
    r.start();
    await waitUntil(() => r.status.state === 'connected');
    r.stop();
    const heartbeats = mock.heartbeats.length;
    r.sendShot(shotWithGuid('late'));
    await new Promise((res) => setTimeout(res, 200));
    expect(mock.connections).toBe(1);
    expect(mock.heartbeats.length).toBe(heartbeats);
    expect(mock.shots).toHaveLength(0);
    expect(r.status.state).toBe('stopped');
  });
});

describe('GsproRelay response handling', () => {
  let server: Server | null = null;
  let relay: GsproRelay | null = null;

  afterEach(async () => {
    relay?.stop();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = null;
  });

  it('parses concatenated replies and logs codes it does not expect', async () => {
    const logs: LogEntry[] = [];
    server = createServer((socket) => {
      socket.on('data', (chunk) => {
        if (chunk.toString().includes('"IsHeartBeat":false')) {
          // two replies in one write, the way GSPro can batch them
          socket.write('{"Code":501,"Message":"Invalid ball data"}{"Code":202,"Message":"odd"}');
        }
      });
      socket.on('error', () => undefined);
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    relay = new GsproRelay({
      host: '127.0.0.1',
      port,
      tcp: createNodeTcpFactory(),
      dryRun: false,
      heartbeatMs: 1000,
      maxShotAgeMs: 15_000,
      ackTimeoutMs: 1000,
      connectTimeoutMs: 500,
      backoffInitialMs: 20,
      backoffMaxMs: 100,
      log: (event, fields) => logs.push({ event, fields }),
    });
    relay.start();
    await waitUntil(() => relay!.status.state === 'connected');
    relay.sendShot(shotWithGuid('x'));
    await waitUntil(() => logs.some((l) => l.event === 'response'));
    expect(logs.find((l) => l.event === 'gspro_error')?.fields).toEqual({
      code: 501,
      message: 'Invalid ball data',
    });
    expect(logs.find((l) => l.event === 'response')?.fields).toEqual({ code: 202, message: 'odd' });
    // a 5xx still proves the shot arrived — counted as rejected, no teardown
    expect(relay.status.shotsRejected).toBe(1);
    expect(relay.status.shotsAcknowledged).toBe(0);
  });
});
