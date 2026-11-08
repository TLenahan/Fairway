import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { EyeMiniMonitor } from '@golf/monitor';
import { connectFakeEyeMini, feedShot, SAMPLE_SHOT } from '@golf/monitor/testing';

import { createNodeTcpFactory } from '../transports/tcp';
import { loadShotFixture, parseShotFixture } from './fixtures';
import { DEFAULT_RELAY_TIMING, GsproRelay, attachRelayToMonitor } from './relay';
import { MockGsproServer, startMockGspro } from './mock-server';

/**
 * Recorded real MINI shots, end to end: device wire frames → EyeMiniMonitor
 * (the hub's decoder) → relay → TCP → mock GSPro, which validates every
 * message against the v1 schema.
 *
 * Fixtures: the captured device payload @golf/monitor ships, plus every
 * `fixtures/*.json` exported from a real hub.db (hub:gspro-export-fixtures).
 */
const FIXTURE_DIR = join(__dirname, 'fixtures');

function exportedFixtures(): string[] {
  try {
    return readdirSync(FIXTURE_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => join(FIXTURE_DIR, f));
  } catch {
    return [];
  }
}

describe('replay of recorded MINI shots against the mock GSPro', () => {
  let mock: MockGsproServer;
  let relay: GsproRelay;
  let monitor: EyeMiniMonitor | null = null;

  beforeEach(async () => {
    mock = await startMockGspro({ port: 0 });
    relay = new GsproRelay({
      ...DEFAULT_RELAY_TIMING,
      // a link that only sent its 201 is proven after two heartbeats; keep that quick
      heartbeatMs: 100,
      host: '127.0.0.1',
      port: mock.port,
      tcp: createNodeTcpFactory(),
      dryRun: false,
      log: () => undefined,
    });
  });

  afterEach(async () => {
    monitor?.disconnect();
    monitor = null;
    relay.stop();
    await mock.close();
  });

  it('a captured device payload flows from the MINI wire to a valid GSPro shot', async () => {
    const mini = await connectFakeEyeMini('192.168.1.50');
    monitor = mini.monitor;
    attachRelayToMonitor(relay, mini.monitor);
    relay.start();
    feedShot(mini.event, SAMPLE_SHOT.raw_shotdataEX1);
    // the monitor dedupes by shot GUID — a repeat push is not a second shot
    feedShot(mini.event, SAMPLE_SHOT.raw_shotdataEX1);

    const [shot] = await mock.waitForShots(1);
    expect(mock.invalid).toEqual([]);
    expect(shot.ShotDataOptions.LaunchMonitorIsReady).toBe(true);
    expect(shot.BallData).toEqual({
      Speed: 58.37,
      VLA: 25.63,
      HLA: -2.01,
      TotalSpin: 7057.7,
      SpinAxis: 11.41,
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(mock.shots).toHaveLength(1);
  });

  const files = exportedFixtures();
  const exportedCase = files.length > 0 ? it : it.skip;
  exportedCase(`every exported real shot is a valid GSPro message (${files.length} file(s))`, async () => {
    const shots = files.flatMap((f) => loadShotFixture(f));
    relay.setMonitorConnected(true);
    relay.start();
    for (const shot of shots) relay.sendShot(shot);
    await mock.waitForShots(shots.length);
    expect(mock.invalid).toEqual([]);
    expect(mock.shots.map((s) => s.ShotNumber)).toEqual(shots.map((_, i) => i + 1));
  });
});

describe('fixture formats', () => {
  it('reads the raw device fixture', () => {
    const [shot] = parseShotFixture(SAMPLE_SHOT);
    expect(shot.shotGuid).toBe('1416080389-2629-29505');
  });

  it('reads an export file', () => {
    const [shot] = parseShotFixture(SAMPLE_SHOT);
    expect(parseShotFixture({ shots: [shot] })).toEqual([shot]);
  });

  it('rejects anything else', () => {
    expect(() => parseShotFixture({ nope: true })).toThrow('not a shot fixture');
  });
});
