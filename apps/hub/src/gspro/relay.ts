import { TcpConnection, TcpFactory } from '@golf/monitor';
import { MeasuredShot, MonitorService } from '@golf/types';

import { JsonObjectStream } from './json-stream';
import { Readiness, toHeartbeatMessage, toShotMessage } from './mapping';
import { GsproResponseSchema, OpenConnectMessage } from './message';

/**
 * Relays decoded EYE MINI shots to GSPro over one persistent Open Connect
 * socket.
 *
 * - A fresh TCP connection is only `handshaking` until GSPro proves it is
 *   there — any reply, or surviving two heartbeat intervals. A portproxy with
 *   nothing behind it (or a GSPConnect refusing a second client) accepts and
 *   drops at once; that must count as a failure, keep backing off, and never
 *   be reported as connected or swallow a shot.
 * - Heartbeats every `heartbeatMs` keep GSPConnect showing the monitor as
 *   connected and carry the readiness flags; the status is re-published on
 *   the same tick so readers can tell a live relay from a stale file.
 * - The socket reconnects forever with capped exponential backoff, so the hub
 *   can run with the GSPro VM stopped and pick it up when `golf up` starts it.
 * - At most ONE shot waits while not connected: a newer shot replaces it, and
 *   it is dropped if it is older than `maxShotAgeMs` when the link comes up.
 *   A shot already written is never resent, so GSPro never plays a shot twice.
 * - A shot GSPro does not answer within `ackTimeoutMs` means the socket is
 *   half-open (the VM went away without a FIN): it is torn down and reopened.
 *   If GSPro answers heartbeats, unanswered heartbeats catch a dead peer
 *   between shots too; TCP keepalive (hub transport) is only a weak backstop.
 * - Replies carry no id. Whether GSPro answers heartbeats is learned per
 *   connection from a reply that arrives with nothing outstanding, and
 *   un-learned when heartbeats then go unanswered.
 */
/** idle = not started; waiting = between reconnect attempts. */
export type RelayState =
  | 'idle'
  | 'connecting'
  | 'handshaking'
  | 'connected'
  | 'waiting'
  | 'stopped';

export type RelayLogger = (
  event: string,
  fields?: Record<string, unknown>,
) => void;

export interface RelayStatus {
  state: RelayState;
  host: string;
  port: number;
  dryRun: boolean;
  pid: number;
  startedAtMs: number;
  shotsSent: number;
  shotsAcknowledged: number;
  shotsRejected: number;
  lastShotNumber: number | null;
  lastShotAtMs: number | null;
  lastAckAtMs: number | null;
  player: { handed: string | null; club: string | null };
  updatedAtMs: number;
}

export interface GsproRelayConfig {
  host: string;
  port: number;
  tcp: TcpFactory;
  /** Print each message instead of opening a socket. */
  dryRun: boolean;
  heartbeatMs: number;
  maxShotAgeMs: number;
  ackTimeoutMs: number;
  connectTimeoutMs: number;
  backoffInitialMs: number;
  backoffMaxMs: number;
  log: RelayLogger;
  /** Dry-run output; defaults to stdout. */
  print?: (json: string) => void;
  onStatus?: (status: RelayStatus) => void;
  now?: () => number;
}

export const DEFAULT_RELAY_TIMING = {
  heartbeatMs: 3000,
  maxShotAgeMs: 15_000,
  ackTimeoutMs: 5000,
  connectTimeoutMs: 5000,
  backoffInitialMs: 1000,
  backoffMaxMs: 30_000,
} as const;

/** While the VM is off, log every Nth failed attempt rather than all of them. */
const LOG_EVERY_N_FAILURES = 20;
/** A silent connection that lives this many heartbeats counts as proven. */
const HANDSHAKE_HEARTBEATS = 2;
/**
 * Once heartbeats are known to be answered, this many unanswered in a row
 * means the peer is gone (or never answered them and a stray reply misled us).
 */
const UNANSWERED_HEARTBEATS_LIMIT = 3;

interface PendingShot {
  shot: MeasuredShot;
  receivedAtMs: number;
}

/** A write GSPro is expected to answer, oldest first. */
type Outstanding =
  | { kind: 'shot'; shotNumber: number; sentAtMs: number }
  | { kind: 'heartbeat' };

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export class GsproRelay {
  private readonly now: () => number;
  private readonly startedAtMs: number;
  private state: RelayState = 'idle';
  private connection: TcpConnection | null = null;
  private stream = new JsonObjectStream();
  private readiness: Readiness = { monitorConnected: false, ballDetected: false };
  private pending: PendingShot | null = null;
  private shotNumber = 0;
  private shotsSent = 0;
  private shotsAcknowledged = 0;
  private shotsRejected = 0;
  private lastShotAtMs: number | null = null;
  private lastAckAtMs: number | null = null;
  private player: { handed: string | null; club: string | null } = {
    handed: null,
    club: null,
  };
  /**
   * Whether GSPro answers heartbeats (unconfirmed — learned per connection).
   * While true, heartbeats queue alongside shots so their 200s are never
   * credited to a shot.
   */
  private heartbeatsAnswered = false;
  private outstanding: Outstanding[] = [];
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs: number;
  private failures = 0;
  private dryRunHeartbeatPrinted = false;

  constructor(private readonly config: GsproRelayConfig) {
    this.now = config.now ?? Date.now;
    this.startedAtMs = this.now();
    this.backoffMs = config.backoffInitialMs;
  }

  get status(): RelayStatus {
    return {
      state: this.state,
      host: this.config.host,
      port: this.config.port,
      dryRun: this.config.dryRun,
      pid: process.pid,
      startedAtMs: this.startedAtMs,
      shotsSent: this.shotsSent,
      shotsAcknowledged: this.shotsAcknowledged,
      shotsRejected: this.shotsRejected,
      lastShotNumber: this.shotsSent > 0 ? this.shotNumber : null,
      lastShotAtMs: this.lastShotAtMs,
      lastAckAtMs: this.lastAckAtMs,
      player: { ...this.player },
      updatedAtMs: this.now(),
    };
  }

  start(): void {
    if (this.state !== 'idle') return;
    const { host, port, dryRun } = this.config;
    this.config.log('start', { host, port, dryRun });
    // Re-publish on a fixed tick whatever the link is doing, so a reader can
    // tell a live relay (fresh updatedAtMs) from a dead hub's leftover file.
    this.statusTimer = setInterval(() => this.emitStatus(), this.config.heartbeatMs);
    if (dryRun) {
      this.setState('connected');
      this.writeMessage(toHeartbeatMessage(this.shotNumber, this.readiness));
      return;
    }
    void this.connect();
  }

  stop(): void {
    if (this.state === 'stopped') return;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.statusTimer !== null) clearInterval(this.statusTimer);
    this.statusTimer = null;
    this.teardown();
    this.setState('stopped');
    this.config.log('stopped');
  }

  sendShot(shot: MeasuredShot): void {
    if (this.state === 'stopped') return;
    if (shot.handedness === 'left') {
      // Unverified whether the MINI mirrors HLA/spin for lefties — sent as-is.
      this.config.log('left_handed_shot', { shotGuid: shot.shotGuid });
    }
    if (this.state === 'connected') {
      this.writeShot(shot);
      return;
    }
    if (this.pending) {
      this.config.log('shot_replaced', {
        dropped: this.pending.shot.shotGuid,
        by: shot.shotGuid,
      });
    } else {
      this.config.log('shot_queued', { shotGuid: shot.shotGuid });
    }
    this.pending = { shot, receivedAtMs: this.now() };
  }

  setMonitorConnected(connected: boolean): void {
    // A dropped MINI cannot vouch for the ball it last saw.
    this.updateReadiness({
      monitorConnected: connected,
      ballDetected: connected && this.readiness.ballDetected,
    });
  }

  setBallDetected(detected: boolean): void {
    this.updateReadiness({ ...this.readiness, ballDetected: detected });
  }

  private updateReadiness(next: Readiness): void {
    const changed =
      next.monitorConnected !== this.readiness.monitorConnected ||
      next.ballDetected !== this.readiness.ballDetected;
    this.readiness = next;
    // Tell GSPro now rather than at the next heartbeat tick.
    if (changed && this.isLinkOpen() && !this.config.dryRun) this.writeHeartbeat();
  }

  private async connect(): Promise<void> {
    if (this.isStopped()) return;
    this.setState('connecting');
    const { host, port, connectTimeoutMs } = this.config;
    let connection: TcpConnection;
    try {
      connection = await this.config.tcp.connect({
        host,
        port,
        timeoutMs: connectTimeoutMs,
      });
    } catch (err) {
      this.recordFailure('connect_failed', errorMessage(err));
      this.scheduleReconnect();
      return;
    }
    // stop() may have run while the connect was in flight
    if (this.isStopped()) {
      connection.destroy();
      return;
    }

    this.connection = connection;
    this.stream = new JsonObjectStream();
    this.heartbeatsAnswered = false;
    connection.onData((chunk) => this.handleData(chunk));
    connection.onError((err) => this.handleDrop(connection, err.message));
    connection.onClose(() => this.handleDrop(connection, 'closed'));
    this.setState('handshaking');

    this.writeHeartbeat();
    this.heartbeatTimer = setInterval(() => this.writeHeartbeat(), this.config.heartbeatMs);
    this.handshakeTimer = setTimeout(
      () => this.promote('alive'),
      this.config.heartbeatMs * HANDSHAKE_HEARTBEATS,
    );
  }

  /**
   * The link has proven itself: report it, reset backoff, release the queued
   * shot. Proof is a 200/5xx (which also settles whether heartbeats are
   * answered) or two silent heartbeat intervals — never a 201 alone, after
   * which a heartbeat's 200 could still arrive and be matched to the shot.
   */
  private promote(proof: 'reply' | 'alive'): void {
    if (this.state !== 'handshaking') return;
    if (this.handshakeTimer !== null) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
    this.failures = 0;
    this.backoffMs = this.config.backoffInitialMs;
    this.setState('connected');
    this.config.log('connected', { host: this.config.host, port: this.config.port, proof });
    this.flushPending();
  }

  private flushPending(): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending) return;
    const ageMs = this.now() - pending.receivedAtMs;
    if (ageMs > this.config.maxShotAgeMs) {
      this.config.log('shot_dropped_stale', {
        shotGuid: pending.shot.shotGuid,
        ageMs,
      });
      return;
    }
    this.writeShot(pending.shot);
  }

  private writeHeartbeat(): void {
    if (this.heartbeatsAnswered && !this.config.dryRun) {
      // Replies are matched in order. While a shot waits (≤ ackTimeoutMs),
      // hold heartbeats: the next reply can then only be the shot's.
      if (this.outstanding.some((o) => o.kind === 'shot')) return;
      if (this.outstanding.length >= UNANSWERED_HEARTBEATS_LIMIT && this.connection) {
        this.config.log('heartbeats_unanswered', { count: this.outstanding.length });
        this.handleDrop(this.connection, 'heartbeats unanswered');
        return;
      }
      this.outstanding.push({ kind: 'heartbeat' });
    }
    this.writeMessage(toHeartbeatMessage(this.shotNumber, this.readiness));
  }

  private writeShot(shot: MeasuredShot): void {
    this.shotNumber++;
    const message = toShotMessage(shot, this.shotNumber, this.readiness);
    this.writeMessage(message);
    this.shotsSent++;
    this.lastShotAtMs = this.now();
    const ball = message.BallData;
    this.config.log('shot_sent', {
      shotNumber: this.shotNumber,
      shotGuid: shot.shotGuid,
      speedMph: ball?.Speed,
      vla: ball?.VLA,
      hla: ball?.HLA,
      totalSpin: ball?.TotalSpin,
      spinAxis: ball?.SpinAxis,
      spinAssurance: shot.ball.spinAssurance,
      club: message.ShotDataOptions.ContainsClubData,
      ...(shot.ball.backspinRpm < 0 ? { topspin: true } : {}),
    });
    if (!this.config.dryRun) {
      this.outstanding.push({ kind: 'shot', shotNumber: this.shotNumber, sentAtMs: this.now() });
      this.armAckTimer();
    }
    this.emitStatus();
  }

  private writeMessage(message: OpenConnectMessage): void {
    const json = JSON.stringify(message);
    if (this.config.dryRun) {
      if (message.ShotDataOptions.IsHeartBeat) {
        if (this.dryRunHeartbeatPrinted) return;
        this.dryRunHeartbeatPrinted = true;
      }
      (this.config.print ?? ((line: string) => process.stdout.write(`${line}\n`)))(
        json,
      );
      return;
    }
    this.connection?.write(new TextEncoder().encode(json));
  }

  /** (Re)arm the timer for the oldest shot still waiting on GSPro. */
  private armAckTimer(): void {
    if (this.ackTimer !== null) clearTimeout(this.ackTimer);
    this.ackTimer = null;
    const oldest = this.outstanding.find((o) => o.kind === 'shot');
    if (!oldest || oldest.kind !== 'shot') return;
    const remaining = Math.max(0, oldest.sentAtMs + this.config.ackTimeoutMs - this.now());
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      if (!this.connection) return;
      this.config.log('shot_unacknowledged', {
        shotNumbers: this.outstanding.flatMap((o) => (o.kind === 'shot' ? [o.shotNumber] : [])),
        timeoutMs: this.config.ackTimeoutMs,
      });
      this.handleDrop(this.connection, 'no acknowledgement from GSPro');
    }, remaining);
  }

  private handleData(chunk: Uint8Array): void {
    const { values, malformed } = this.stream.push(chunk);
    let answered = false;
    for (const text of malformed) {
      this.config.log('response_malformed', { text: text.slice(0, 200) });
    }
    for (const value of values) {
      const parsed = GsproResponseSchema.safeParse(value);
      if (!parsed.success) {
        this.config.log('response_unrecognised', { value });
        continue;
      }
      const { Code, Message, Player } = parsed.data;
      if (Code === 200) {
        this.answer(true);
        answered = true;
      } else if (Code === 201) {
        const next = {
          handed: Player?.Handed ?? this.player.handed,
          club: Player?.Club ?? this.player.club,
        };
        if (next.handed !== this.player.handed || next.club !== this.player.club) {
          this.player = next;
          this.config.log('player', next);
          this.emitStatus();
        }
      } else if (Code >= 500) {
        this.config.log('gspro_error', { code: Code, message: Message ?? null });
        // GSPro answered, so the message reached it — it just rejected it.
        this.answer(false);
        answered = true;
      } else {
        this.config.log('response', { code: Code, message: Message ?? null });
      }
    }
    // Only after the whole chunk: promote() may release the queued shot, and
    // no reply already received may be matched to it.
    if (answered) this.promote('reply');
  }

  /** Match one 200/5xx to the oldest outstanding write. */
  private answer(accepted: boolean): void {
    const answered = this.outstanding.shift();
    if (!answered) {
      // A reply with nothing outstanding: GSPro answers heartbeats.
      if (!this.heartbeatsAnswered) {
        this.heartbeatsAnswered = true;
        this.config.log('heartbeats_answered');
      }
      return;
    }
    if (answered.kind === 'heartbeat') return;
    this.lastAckAtMs = this.now();
    if (accepted) {
      this.shotsAcknowledged++;
      this.config.log('shot_acknowledged', { shotNumber: answered.shotNumber });
    } else {
      this.shotsRejected++;
      this.config.log('shot_rejected', { shotNumber: answered.shotNumber });
    }
    this.armAckTimer();
    this.emitStatus();
  }

  /** onError and onClose both fire for one drop; only the first counts. */
  private handleDrop(connection: TcpConnection, reason: string): void {
    if (connection !== this.connection) return;
    const wasHandshaking = this.state === 'handshaking';
    this.teardown();
    if (this.isStopped()) return;
    if (wasHandshaking) {
      // Accepted then dropped before GSPro said anything: not a real link.
      this.recordFailure('handshake_failed', reason);
    } else {
      this.config.log('disconnected', { reason });
    }
    this.scheduleReconnect();
  }

  private recordFailure(event: string, reason: string): void {
    this.failures++;
    if (this.failures === 1 || this.failures % LOG_EVERY_N_FAILURES === 0) {
      this.config.log(event, {
        host: this.config.host,
        port: this.config.port,
        attempt: this.failures,
        retryInMs: this.backoffMs,
        error: reason,
      });
    }
  }

  private teardown(): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (this.handshakeTimer !== null) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
    if (this.ackTimer !== null) clearTimeout(this.ackTimer);
    this.ackTimer = null;
    this.outstanding = [];
    const connection = this.connection;
    this.connection = null;
    connection?.destroy();
  }

  private scheduleReconnect(): void {
    if (this.isStopped() || this.reconnectTimer !== null) return;
    this.setState('waiting');
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, this.config.backoffMaxMs);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private isLinkOpen(): boolean {
    return this.state === 'handshaking' || this.state === 'connected';
  }

  private isStopped(): boolean {
    return this.state === 'stopped';
  }

  private setState(state: RelayState): void {
    if (state === this.state) return;
    this.state = state;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.config.onStatus?.(this.status);
  }
}

/** Feed the relay from the hub's monitor: shots plus the readiness flags. */
export function attachRelayToMonitor(
  relay: GsproRelay,
  monitor: MonitorService,
): void {
  relay.setMonitorConnected(monitor.getState() === 'connected');
  monitor.on('shot', (shot) => relay.sendShot(shot));
  monitor.on('connection', (state) => relay.setMonitorConnected(state === 'connected'));
  monitor.on('ballDetected', (_mode, exists) => relay.setBallDetected(exists));
}
