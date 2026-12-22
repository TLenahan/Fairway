import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';

import { AwsClient } from './aws';
import { Deps, describeRelay, down, liveRelayStatus, status, up } from './commands';
import {
  configFromTerraform,
  configPath,
  readConfig,
  readRawConfig,
  readRelayStatus,
  writeConfig,
} from './config';
import { formatDuration, hourlyRate, sessionCost, usd } from './cost';
import { execRunner, Runner } from './runner';

const REPO = resolve(__dirname, '../../..');
const HUB_UI_PORT = 4271;
const HUB_APP = join(REPO, 'apps/hub/dist-app/FairwayHub.app');
const TAILSCALE_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';

const USAGE = `golf — GSPro cloud VM control

  golf init      read Terraform outputs into ~/.fairway/gspro.json (once, after apply)
  golf up        start the VM, wait for Tailscale + relay, open Parsec, show a timer
                 (--no-timer to return straight away)
  golf down      stop the VM (never terminates) and confirm it stopped
  golf status    state, uptime, session cost, relay, month-to-date spend
`;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      done(false);
    });
    socket.once('error', () => done(false));
  });
}

function tailscaleCli(): string {
  return existsSync(TAILSCALE_APP_CLI) ? TAILSCALE_APP_CLI : 'tailscale';
}

function realDeps(run: Runner): Deps {
  const config = readConfig();
  return {
    config,
    aws: new AwsClient(run, {
      instanceId: config.instanceId,
      region: config.region,
      profile: config.awsProfile,
    }),
    tailscalePing: (host) =>
      run(tailscaleCli(), ['ping', '--c', '1', '--timeout', '5s', host]).then(
        () => true,
        () => false,
      ),
    hubRunning: () => portOpen(HUB_UI_PORT),
    startHub: async () => {
      if (!existsSync(HUB_APP)) return false;
      await run('open', [HUB_APP]);
      return true;
    },
    relayStatus: () => readRelayStatus(),
    openParsec: async () => {
      await run('open', ['-a', 'Parsec']);
    },
    now: Date.now,
    sleep,
    out: (line) => console.log(line),
  };
}

/** One live line: elapsed, cost so far; notices an auto-stop. Ctrl-C leaves the VM running. */
async function sessionTimer(deps: Deps, launchTimeMs: number, instanceType: string): Promise<void> {
  const rate = hourlyRate(instanceType, deps.config.hourlyUsd);
  let interrupted = false;
  process.once('SIGINT', () => {
    interrupted = true;
  });
  let lastCheck = Date.now();
  while (!interrupted) {
    const runningMs = Date.now() - launchTimeMs;
    const cost = rate === null ? '' : ` · ~${usd(sessionCost(runningMs, rate, 0).computeUsd)} compute`;
    const relay = describeRelay(liveRelayStatus(deps));
    process.stdout.write(
      `\r\x1b[2K⏱  ${formatDuration(runningMs)}${cost} · ${relay} · Ctrl-C leaves it running`,
    );
    if (Date.now() - lastCheck > 60_000) {
      lastCheck = Date.now();
      const info = await deps.aws.describe().catch(() => null);
      if (info && info.state !== 'running') {
        process.stdout.write(`\nVM is ${info.state} (auto-stop or golf down elsewhere)\n`);
        return;
      }
    }
    await sleep(1000);
  }
  process.stdout.write('\nleft running — `golf down` when you are done\n');
}

async function init(run: Runner): Promise<number> {
  const { stdout } = await run('terraform', [`-chdir=${join(REPO, 'infra/gspro')}`, 'output', '-json']);
  const config = configFromTerraform(JSON.parse(stdout), readRawConfig());
  writeConfig(config);
  console.log(`wrote ${configPath()}:`);
  console.log(JSON.stringify(config, null, 2));
  console.log('Restart the Fairway hub once so its relay picks up the GSPro host.');
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...flags] = argv;
  switch (command) {
    case 'init':
      return init(execRunner);
    case 'up': {
      const deps = realDeps(execRunner);
      const result = await up(deps);
      if (result.info?.state === 'running' && !flags.includes('--no-timer')) {
        await sessionTimer(deps, result.info.launchTimeMs, result.info.instanceType);
      }
      return result.code;
    }
    case 'down':
      return down(realDeps(execRunner));
    case 'status':
      return status(realDeps(execRunner));
    default:
      process.stdout.write(USAGE);
      return command === undefined || command === 'help' || command === '--help' ? 0 : 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`golf: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
