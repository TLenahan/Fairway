import { createServer, Server, Socket } from 'node:net';

import { JsonObjectStream } from './json-stream';
import {
  GsproResponse,
  OpenConnectMessage,
  OpenConnectMessageSchema,
} from './message';

/**
 * Stand-in for GSPConnect in Open API mode: accepts launch-monitor clients,
 * validates every message against the v1 schema, and answers the way GSPro
 * does — 201 player information on connect, 200 per accepted shot, 501 for a
 * message it cannot use. Development and tests run against this, never the
 * VM.
 */
export interface MockGsproOptions {
  port: number;
  host?: string;
  /** Answer heartbeats with 200 too (real GSPro behaviour is unconfirmed). */
  replyToHeartbeats?: boolean;
  /** Accept connections but never answer anything — simulates a half-open VM. */
  silent?: boolean;
  /** Answer shots (default true). False with replyToHeartbeats isolates heartbeat 200s. */
  answerShots?: boolean;
  /** Delay before a shot's 200, to exercise acknowledgement timing. */
  shotReplyDelayMs?: number;
  log?: (event: string, fields?: Record<string, unknown>) => void;
}

export interface MockInvalidMessage {
  raw: unknown;
  issues: string[];
}

export interface MockGsproServer {
  readonly port: number;
  readonly shots: OpenConnectMessage[];
  readonly heartbeats: OpenConnectMessage[];
  readonly invalid: MockInvalidMessage[];
  readonly connections: number;
  /** Resolves once `count` shot messages have arrived in total, valid or
   *  not — so a bad message fails the test's assertions instead of hanging it. */
  waitForShots(count: number, timeoutMs?: number): Promise<OpenConnectMessage[]>;
  /** Hang up on every connected client, as a stopped VM would. */
  dropClients(): void;
  close(): Promise<void>;
}

export const PLAYER_INFO: GsproResponse = {
  Code: 201,
  Message: 'GSPro Player Information',
  Player: { Handed: 'RH', Club: 'DR' },
};

const encode = (response: GsproResponse): Buffer =>
  Buffer.from(JSON.stringify(response));

export function startMockGspro(options: MockGsproOptions): Promise<MockGsproServer> {
  const log = options.log ?? (() => undefined);
  const shots: OpenConnectMessage[] = [];
  const heartbeats: OpenConnectMessage[] = [];
  const invalid: MockInvalidMessage[] = [];
  const sockets = new Set<Socket>();
  const waiters: Array<() => void> = [];
  let connections = 0;

  const notify = (): void => {
    for (const waiter of waiters.splice(0)) waiter();
  };

  const handle = (socket: Socket, value: unknown): void => {
    const parsed = OpenConnectMessageSchema.safeParse(value);
    if (!parsed.success) {
      const issues = parsed.error.issues.map(
        (i) => `${i.path.join('.') || '(root)'}: ${i.message}`,
      );
      invalid.push({ raw: value, issues });
      log('invalid', { issues });
      socket.write(encode({ Code: 501, Message: `Invalid message: ${issues.join('; ')}` }));
      notify();
      return;
    }
    const message = parsed.data;
    if (message.ShotDataOptions.IsHeartBeat) {
      heartbeats.push(message);
      if (options.replyToHeartbeats && !options.silent) {
        socket.write(encode({ Code: 200, Message: 'Shot received successfully' }));
      }
      return;
    }
    shots.push(message);
    log('shot', {
      shotNumber: message.ShotNumber,
      speed: message.BallData?.Speed,
      vla: message.BallData?.VLA,
      hla: message.BallData?.HLA,
      totalSpin: message.BallData?.TotalSpin,
      spinAxis: message.BallData?.SpinAxis,
    });
    if (!options.silent && options.answerShots !== false) {
      const reply = (): void => {
        if (!socket.destroyed) socket.write(encode({ Code: 200, Message: 'Shot received successfully' }));
      };
      if (options.shotReplyDelayMs) setTimeout(reply, options.shotReplyDelayMs);
      else reply();
    }
    notify();
  };

  const server: Server = createServer((socket) => {
    connections++;
    sockets.add(socket);
    log('client_connected', { remote: socket.remoteAddress });
    const stream = new JsonObjectStream();
    socket.on('data', (chunk) => {
      const { values, malformed } = stream.push(new Uint8Array(chunk));
      for (const text of malformed) {
        invalid.push({ raw: text, issues: ['not valid JSON'] });
        socket.write(encode({ Code: 501, Message: 'Invalid JSON' }));
      }
      for (const value of values) handle(socket, value);
    });
    socket.on('close', () => {
      sockets.delete(socket);
      log('client_disconnected');
    });
    socket.on('error', () => undefined);
    if (!options.silent) socket.write(encode(PLAYER_INFO));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : options.port;
      resolve({
        port,
        shots,
        heartbeats,
        invalid,
        get connections() {
          return connections;
        },
        waitForShots(count, timeoutMs = 5000) {
          return new Promise((done, fail) => {
            const timer = setTimeout(
              () => fail(new Error(`waited ${timeoutMs} ms for ${count} shots, got ${shots.length}`)),
              timeoutMs,
            );
            const check = (): void => {
              if (shots.length + invalid.length >= count) {
                clearTimeout(timer);
                done(shots);
              } else {
                waiters.push(check);
              }
            };
            check();
          });
        },
        dropClients() {
          for (const socket of sockets) socket.destroy();
        },
        close() {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}
