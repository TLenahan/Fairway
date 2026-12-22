import { AwsClient, InstanceInfo, InstanceState } from './aws';
import { GolfConfig, RelayStatus } from './config';
import { formatDuration, hourlyRate, sessionCost, usd } from './cost';

export interface Deps {
  aws: Pick<AwsClient, 'describe' | 'start' | 'stop' | 'monthToDateUsd' | 'networkOutBytes'>;
  config: GolfConfig;
  tailscalePing(host: string): Promise<boolean>;
  hubRunning(): Promise<boolean>;
  /** Launch the Fairway hub (which hosts the relay); false if it can't. */
  startHub(): Promise<boolean>;
  relayStatus(): RelayStatus | null;
  openParsec(): Promise<void>;
  now(): number;
  sleep(ms: number): Promise<void>;
  out(line: string): void;
}

export const UP_TIMEOUT_MS = 5 * 60_000;
export const STOP_TIMEOUT_MS = 10 * 60_000;
/** The relay re-publishes every heartbeat (3 s); older than this, the hub is gone. */
export const RELAY_STATUS_MAX_AGE_MS = 15_000;
const POLL_MS = 5000;

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * The relay's status only if a live hub wrote it: fresh, and — when this run
 * launched the hub — from that new process, not the one that died.
 */
export function liveRelayStatus(deps: Deps, notBeforeMs = 0): RelayStatus | null {
  const status = deps.relayStatus();
  if (!status) return null;
  if (deps.now() - status.updatedAtMs > RELAY_STATUS_MAX_AGE_MS) return null;
  if (status.startedAtMs !== undefined && status.startedAtMs < notBeforeMs) return null;
  return status;
}

/** A just-launched hub compiles TypeScript on start; give it this long to report. */
export const HUB_START_TIMEOUT_MS = 60_000;

export function describeRelay(status: RelayStatus | null): string {
  if (!status) return 'relay not reporting';
  const target = `${status.host}:${status.port}`;
  switch (status.state) {
    case 'connected':
      return `relay connected (${target})`;
    case 'connecting':
    case 'handshaking':
    case 'waiting':
      return `relay ${status.state} → ${target} — waiting for GSPConnect (Open API)`;
    case 'idle':
      return 'relay starting';
    case 'stopped':
      return 'relay stopped (hub shutting down)';
  }
}

async function waitForState(
  deps: Deps,
  wanted: InstanceState[],
  deadlineMs: number,
): Promise<InstanceInfo> {
  for (;;) {
    const info = await deps.aws.describe();
    if (wanted.includes(info.state)) return info;
    if (info.state === 'terminated' || info.state === 'shutting-down') {
      throw new Error(`instance is ${info.state} — rebuild it with terraform (handoff/GSPRO_CLOUD.md)`);
    }
    if (deps.now() > deadlineMs) {
      throw new Error(`still ${info.state} after waiting; check the EC2 console`);
    }
    await deps.sleep(POLL_MS);
  }
}

async function waitFor(deps: Deps, check: () => Promise<boolean>, deadlineMs: number): Promise<boolean> {
  for (;;) {
    if (await check()) return true;
    if (deps.now() > deadlineMs) return false;
    await deps.sleep(POLL_MS);
  }
}

function rateOf(deps: Deps, instanceType: string): number | null {
  return hourlyRate(instanceType, deps.config.hourlyUsd);
}

/**
 * Session cost text. Egress comes from CloudWatch NetworkOut (5-minute sums
 * that lag a few minutes, so the last minutes are undercounted); if it can't
 * be read, say so rather than print a measured-looking $0.00.
 */
async function sessionCostText(
  deps: Deps,
  rate: number,
  launchTimeMs: number,
  untilMs: number,
): Promise<string> {
  const runningMs = untilMs - launchTimeMs;
  let bytes: number | null = null;
  try {
    bytes = await deps.aws.networkOutBytes(launchTimeMs, deps.now());
  } catch {
    bytes = null;
  }
  const cost = sessionCost(runningMs, rate, bytes ?? 0);
  if (bytes === null) {
    return `~${usd(cost.computeUsd)} compute at ${rateLabel(rate)} · egress unavailable (CloudWatch)`;
  }
  return (
    `~${usd(cost.totalUsd)} · compute ${usd(cost.computeUsd)} at ${rateLabel(rate)}` +
    ` · ${cost.egressGb.toFixed(1)} GB egress ${usd(cost.egressUsd)}`
  );
}

function rateLabel(rate: number | null): string {
  return rate === null ? 'price unknown (set hourlyUsd)' : `~${usd(rate)}/h`;
}

/**
 * Start → running → Tailscale → Parsec, then make sure the relay is up.
 *
 * Parsec opens as soon as the VM is reachable: after a start nobody is logged
 * in, so GSPro and GSPConnect only come up once you sign in through Parsec —
 * the relay connecting is the END of the session start, not a gate before it.
 * The relay keeps retrying on its own; the timer line shows when it connects.
 */
export async function up(deps: Deps): Promise<{ code: number; info: InstanceInfo | null }> {
  const { config, out } = deps;
  const started = deps.now();
  const elapsed = (): string => formatDuration(deps.now() - started);

  let info = await deps.aws.describe();
  if (info.state === 'terminated' || info.state === 'shutting-down') {
    throw new Error(`instance ${config.instanceId} is ${info.state} — rebuild it with terraform (handoff/GSPRO_CLOUD.md)`);
  }
  const rate = rateOf(deps, info.instanceType);
  if (info.state === 'stopping') {
    out('waiting for the previous stop to finish…');
    info = await waitForState(deps, ['stopped'], started + STOP_TIMEOUT_MS);
  }
  if (info.state === 'stopped') {
    await deps.aws.start();
    out(`starting ${config.instanceId} (${info.instanceType}, ${rateLabel(rate)})…`);
  } else {
    out(`${config.instanceId} is already ${info.state}`);
  }
  const deadline = deps.now() + UP_TIMEOUT_MS;
  info = await waitForState(deps, ['running'], deadline);
  out(`✓ running (${elapsed()})`);

  const reachable = await waitFor(deps, () => deps.tailscalePing(config.host), deadline);
  if (!reachable) {
    out(`✗ ${config.host} not reachable over Tailscale after ${elapsed()}.`);
    out('  The VM is running and billing. Check C:\\Golf\\logs on the VM (GSPRO_CLOUD.md → Troubleshooting),');
    out('  or `golf down` to stop it.');
    return { code: 1, info };
  }
  out(`✓ ${config.host} reachable over Tailscale (${elapsed()})`);

  await deps.openParsec();
  out('✓ Parsec opened — sign in on the VM, start GSPro with GSPConnect in Open API mode');

  let code = 0;
  let hubStartedAt = 0;
  if (!(await deps.hubRunning())) {
    hubStartedAt = deps.now();
    if (await deps.startHub()) {
      out('✓ started the Fairway hub (it hosts the relay)');
    } else {
      out('✗ Fairway hub is not running and could not be started — the relay lives in it:');
      out('  yarn nx run hub:serve   (or open FairwayHub.app)');
      code = 1;
      hubStartedAt = -1;
    }
  }
  if (hubStartedAt >= 0) {
    // Give a just-started hub a moment to publish; never block on GSPro.
    const fresh = await waitFor(
      deps,
      async () => liveRelayStatus(deps, hubStartedAt) !== null,
      deps.now() + (hubStartedAt > 0 ? HUB_START_TIMEOUT_MS : RELAY_STATUS_MAX_AGE_MS),
    );
    if (!fresh) {
      out('✗ the hub is up but its relay is not reporting — restart the hub so it loads ~/.fairway/gspro.json');
      code = 1;
    } else {
      out(`· ${describeRelay(liveRelayStatus(deps, hubStartedAt))}`);
    }
  }

  out(
    `${rateLabel(rate)} compute + streaming egress ~$0.09/GB · auto-stops after idle · \`golf down\` when done`,
  );
  return { code, info };
}

/** Stop (never terminate) and wait until it really is stopped. */
export async function down(deps: Deps): Promise<number> {
  const { out } = deps;
  let info = await deps.aws.describe();
  if (info.state === 'stopped') {
    out('already stopped — nothing is billing except storage');
    return 0;
  }
  if (info.state === 'terminated' || info.state === 'shutting-down') {
    throw new Error(`instance is ${info.state}`);
  }
  if (info.state === 'pending') {
    // EC2 rejects a stop mid-start; let it finish first.
    out('waiting for the start in progress to finish…');
    info = await waitForState(deps, ['running'], deps.now() + UP_TIMEOUT_MS);
  }
  const wasRunning = info.state === 'running';
  if (info.state !== 'stopping') await deps.aws.stop();
  out('stopping…');
  const stopRequestedAt = deps.now();
  await waitForState(deps, ['stopped'], stopRequestedAt + STOP_TIMEOUT_MS);
  out(`✓ stopped (${formatDuration(deps.now() - stopRequestedAt)} to stop)`);

  if (wasRunning) {
    const rate = rateOf(deps, info.instanceType);
    const runningMs = stopRequestedAt - info.launchTimeMs;
    if (rate !== null) {
      out(
        `session ${formatDuration(runningMs)} · ` +
          (await sessionCostText(deps, rate, info.launchTimeMs, stopRequestedAt)),
      );
    }
  }
  out('Nothing is running. The 150 GB volume keeps billing (~$12/month) so GSPro is there next time.');
  return 0;
}

export async function status(deps: Deps): Promise<number> {
  const { config, out } = deps;
  const info = await deps.aws.describe();
  const rate = rateOf(deps, info.instanceType);
  const now = deps.now();

  let vm = `VM        ${info.state} · ${info.instanceType} · ${info.availabilityZone} · ${config.instanceId}`;
  if (info.state === 'running') vm += ` · up ${formatDuration(now - info.launchTimeMs)}`;
  out(vm);

  if (info.state === 'running') {
    if (rate !== null) {
      out(`Session   ${await sessionCostText(deps, rate, info.launchTimeMs, now)} so far`);
    }
    const reachable = await deps.tailscalePing(config.host);
    out(`Tailscale ${config.host} ${reachable ? 'reachable' : 'NOT reachable'}`);
  }

  const relay = liveRelayStatus(deps);
  if (!(await deps.hubRunning())) {
    out('Relay     hub not running');
  } else if (!relay) {
    out('Relay     not reporting (restart the hub after `golf init`)');
  } else {
    const last = relay.lastShotAtMs ? ` · last ${formatDuration(now - relay.lastShotAtMs)} ago` : '';
    const club = relay.player.club ? ` · GSPro club ${relay.player.club}` : '';
    out(`Relay     ${relay.state} → ${relay.host}:${relay.port} · ${relay.shotsSent} shot(s)${last}${club}`);
  }

  try {
    const mtd = await deps.aws.monthToDateUsd(now);
    const budget = config.monthlyBudgetUsd ? ` of ${usd(config.monthlyBudgetUsd)} budget` : '';
    out(`Month     ${usd(mtd)}${budget} (whole AWS account, Cost Explorer — lags up to a day)`);
  } catch (err) {
    out(`Month     unavailable: ${errorMessage(err)}`);
  }
  return 0;
}
