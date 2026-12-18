import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openNodeDatabase } from '@golf/data/node';
import { FakeTcpFactory, FakeUdpFactory } from '@golf/monitor/testing';
import { ActiveVisit, Environment } from '@golf/types';

import { createClipStore } from './capture/clip-store';
import { createCaptureRegistry } from './capture/requests';
import { startHubServer } from './server';
import { createHubServices } from './services';

const ENVIRONMENT: Environment = {
  altitudeM: 1800,
  temperatureC: 22,
  presetName: null,
};

const visit = (kind: ActiveVisit['kind']): ActiveVisit => ({
  kind,
  index: 1,
  balls: null,
  testBalls: [],
  showAfter: 'ball',
  restrapAfterBall: null,
});

describe('the ladder drill belongs to the free visit (§12)', () => {
  async function hub() {
    const services = await createHubServices({
      db: openNodeDatabase(':memory:'),
      tcp: new FakeTcpFactory(),
      udp: new FakeUdpFactory(),
      onError: (err) => {
        throw err;
      },
    });
    const server = await startHubServer({
      services,
      environment: ENVIRONMENT,
      uiDir: join(__dirname, 'renderer'),
      port: 0,
    });
    const wedges = (await services.data.listClubs()).slice(0, 3);
    return { store: services.store, server, wedges };
  }

  it('a wedge game started while the drill loads ends it', async () => {
    const { store, server, wedges } = await hub();
    // both in flight at once, the drill finishing last
    const game = store
      .getState()
      .startVisit(ENVIRONMENT, visit('wedge-game'), null);
    await store.getState().startDrill(wedges.map((w) => w.id));
    await game;
    expect(store.getState().activeVisit?.kind).toBe('wedge-game');
    expect(store.getState().drill).toBeNull();
    await server.close();
  });

  it('a free visit keeps it', async () => {
    const { store, server, wedges } = await hub();
    await store.getState().startVisit(ENVIRONMENT, visit('free'), null);
    await store.getState().startDrill(wedges.map((w) => w.id));
    expect(store.getState().drill).not.toBeNull();
    await server.close();
  });
});

describe('the phone camera’s port (§12)', () => {
  it('serves the two camera endpoints and nothing else', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fairway-camera-'));
    const services = await createHubServices({
      db: openNodeDatabase(':memory:'),
      tcp: new FakeTcpFactory(),
      udp: new FakeUdpFactory(),
      onError: (err) => {
        throw err;
      },
    });
    const registry = createCaptureRegistry();
    const server = await startHubServer({
      services,
      environment: ENVIRONMENT,
      uiDir: join(__dirname, 'renderer'),
      port: 0,
      capture: {
        data: services.data,
        clips: createClipStore(root),
        registry,
      },
      cameraPort: 0,
    });
    const address = server.cameraServer?.address();
    if (!address || typeof address === 'string')
      throw new Error('no camera port');
    expect(address.address).toBe('0.0.0.0');
    const base = `http://127.0.0.1:${address.port}`;

    const pending = await fetch(`${base}/api/clips/pending`);
    expect(pending.status).toBe(200);
    expect(await pending.json()).toMatchObject({ requests: [] });
    // an unknown request: the upload route answers, and refuses it
    const upload = await fetch(
      `${base}/api/clips?request=nope&durationMs=1&fps=120&width=1&height=1`,
      { method: 'POST', body: new Uint8Array([1]) },
    );
    expect(upload.status).toBe(404);
    expect(await upload.json()).toHaveProperty('error');
    // the clips, the UI and the command socket stay on the hub's machine
    for (const path of [
      '/api/clips?sessionId=x',
      '/api/clips/x/file',
      '/',
      '/ws',
    ])
      expect((await fetch(`${base}${path}`)).status).toBe(404);

    await server.close();
    rmSync(root, { recursive: true, force: true });
  });
});
