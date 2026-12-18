import { openNodeDatabase } from '@golf/data/node';
import { EVENT_PORT } from '@golf/monitor';
import {
  FakeTcpFactory,
  FakeUdpFactory,
  feedShot,
  SAMPLE_SHOT,
} from '@golf/monitor/testing';

import { createHubServices, HubServices } from './services';
import { buildSnapshot, MAX_SHOT_ROWS } from './snapshot';

/**
 * The snapshot is the renderer's only view of a shot, so every field the
 * readout shows is checked here against a real decode of the canonical
 * fixture: a real monitor on fake sockets, real SQLite, the real flight model.
 */

const ENVIRONMENT = { altitudeM: 0, temperatureC: 20, presetName: null };

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function connectedHub(): Promise<{
  services: HubServices;
  tcp: FakeTcpFactory;
  close(): void;
}> {
  const db = openNodeDatabase(':memory:');
  const tcp = new FakeTcpFactory();
  const udp = new FakeUdpFactory();
  const services = await createHubServices({
    db,
    tcp,
    udp,
    onError: (err) => {
      throw err;
    },
  });
  services.monitor.startDiscovery();
  await Promise.resolve();
  await Promise.resolve();
  udp.socket.beacon('501000330615', '192.168.1.217');
  await services.monitor.connect('192.168.1.217');
  return {
    services,
    tcp,
    close: () => {
      services.monitor.disconnect();
      db.close();
    },
  };
}

/** The fixture shot under a fresh guid, so the monitor does not dedup it. */
const shotWithGuid = (data1: number): typeof SAMPLE_SHOT.raw_shotdataEX1 => ({
  ...SAMPLE_SHOT.raw_shotdataEX1,
  shotguid: { ...SAMPLE_SHOT.raw_shotdataEX1.shotguid, Data1: data1 },
});

describe('buildSnapshot', () => {
  it('carries launch, spin and descent through to the shot row', async () => {
    const hub = await connectedHub();
    feedShot(hub.tcp.byPort(EVENT_PORT), SAMPLE_SHOT.raw_shotdataEX1);
    await waitFor(
      () => hub.services.store.getState().sessionShots.length === 1,
    );

    const state = hub.services.store.getState();
    const clubs = await hub.services.data.listClubs();
    const [row] = buildSnapshot(state, {
      clubs,
      wristCandidates: [],
      wristCalibration: null,
      trainingDay: null,
      wedgeGame: null,
      focus: null,
      strokes: null,
      focusRefused: null,
      ladderHelp: null,
      ladderVerdict: null,
      ladderWedges: false,
      environment: ENVIRONMENT,
    }).shots;

    const expected = SAMPLE_SHOT.expected_decode_SI.ball;
    expect(row.launchAngleDeg).toBeCloseTo(expected.launchAngleDeg, 3);
    expect(row.launchDirectionDeg).toBeCloseTo(expected.launchDirectionDeg, 3);
    expect(row.backspinRpm).toBeCloseTo(expected.backspinRpm, 3);
    expect(row.sidespinRpm).toBeCloseTo(expected.sidespinRpm, 3);

    const flight = state.sessionShots[0].flight;
    expect(flight).not.toBeNull();
    expect(row.descentDeg).toBe(flight?.descentDeg);
    expect(row.descentDeg).toBeGreaterThan(0);

    hub.close();
  });

  it('sends a whole training session, not only the latest fifty shots', async () => {
    const hub = await connectedHub();
    const count = 60;
    for (let i = 0; i < count; i += 1) {
      feedShot(hub.tcp.byPort(EVENT_PORT), shotWithGuid(1_000_000 + i));
    }
    await waitFor(
      () => hub.services.store.getState().sessionShots.length === count,
    );

    const snapshot = buildSnapshot(hub.services.store.getState(), {
      clubs: await hub.services.data.listClubs(),
      wristCandidates: [],
      wristCalibration: null,
      trainingDay: null,
      wedgeGame: null,
      focus: null,
      strokes: null,
      focusRefused: null,
      ladderHelp: null,
      ladderVerdict: null,
      ladderWedges: false,
      environment: ENVIRONMENT,
    });
    expect(count).toBeLessThan(MAX_SHOT_ROWS);
    expect(snapshot.shots).toHaveLength(count);

    hub.close();
  });
});
