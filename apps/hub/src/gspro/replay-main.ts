import { createNodeTcpFactory } from '../transports/tcp';
import { createGsproRelay, loadGsproSettings, positiveInt } from './config';
import { loadShotFixture } from './fixtures';
import { GsproRelay } from './relay';

/**
 * `yarn nx run hub:gspro-replay -- <fixture.json> [more.json …]`
 *
 * Sends recorded MINI shots to GSPro (or the mock) through the same relay the
 * hub uses — a way to check the VM end to end without the MINI in the room.
 * Uses the hub's GSPro settings (GSPRO_HOST / ~/.fairway/gspro.json);
 * GSPRO_DRY_RUN=1 just prints. GSPRO_REPLAY_GAP_MS spaces the shots (default
 * 6000 — long enough for GSPro to finish a ball flight).
 */
async function main(): Promise<void> {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('usage: yarn nx run hub:gspro-replay -- <fixture.json> [...]');
    process.exit(2);
  }
  const shots = files.flatMap((file) => loadShotFixture(file));
  const dataDir = process.env.FAIRWAY_DATA_DIR ?? `${process.env.HOME}/.fairway`;
  const settings = loadGsproSettings(process.env, dataDir);
  if (!settings) {
    console.error('no GSPro host: set GSPRO_HOST, GSPRO_DRY_RUN=1, or run `golf init`');
    process.exit(2);
  }
  const gapMs = positiveInt(process.env.GSPRO_REPLAY_GAP_MS, 6000, 'GSPRO_REPLAY_GAP_MS');

  const relay = createGsproRelay(settings, { tcp: createNodeTcpFactory() });
  relay.setMonitorConnected(true);
  relay.start();
  await waitFor(relay, () => relay.status.state === 'connected', 30_000, 'connect');

  for (const [index, shot] of shots.entries()) {
    if (index > 0) await sleep(gapMs);
    relay.sendShot(shot);
  }
  if (!settings.dryRun) {
    await waitFor(
      relay,
      () => relay.status.shotsAcknowledged + relay.status.shotsRejected === shots.length,
      10_000,
      'acknowledgements',
    );
  }
  const { shotsRejected } = relay.status;
  console.log(`[replay] sent ${shots.length} shot(s), GSPro rejected ${shotsRejected}`);
  relay.stop();
  process.exit(shotsRejected > 0 ? 1 : 0);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitFor(
  relay: GsproRelay,
  done: () => boolean,
  timeoutMs: number,
  what: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > deadline) {
      console.error(`[replay] gave up waiting for ${what} (relay ${relay.status.state})`);
      relay.stop();
      process.exit(1);
    }
    await sleep(100);
  }
}

void main();
