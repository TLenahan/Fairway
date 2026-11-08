import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createGsproRelay, GSPRO_FILE, GSPRO_STATUS_FILE, loadGsproSettings } from './config';

describe('loadGsproSettings', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gspro-config-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is off with no host and no dry run', () => {
    expect(loadGsproSettings({}, dir)).toBeNull();
  });

  it('reads the golf init file', () => {
    writeFileSync(
      join(dir, GSPRO_FILE),
      JSON.stringify({ host: 'gspro-vm', instanceId: 'i-123', region: 'us-west-2' }),
    );
    expect(loadGsproSettings({}, dir)).toMatchObject({ host: 'gspro-vm', port: 921, dryRun: false });
  });

  it('lets the environment override the file', () => {
    writeFileSync(join(dir, GSPRO_FILE), JSON.stringify({ host: 'gspro-vm', port: 922 }));
    expect(
      loadGsproSettings({ GSPRO_HOST: '100.64.0.9', GSPRO_PORT: '921' }, dir),
    ).toMatchObject({ host: '100.64.0.9', port: 921 });
  });

  it('dry run needs no host', () => {
    expect(loadGsproSettings({ GSPRO_DRY_RUN: '1' }, dir)).toMatchObject({
      host: 'dry-run',
      dryRun: true,
    });
  });

  it('rejects a bad port', () => {
    expect(() => loadGsproSettings({ GSPRO_HOST: 'x', GSPRO_PORT: 'abc' }, dir)).toThrow(
      'GSPRO_PORT',
    );
  });

  it('rejects a malformed file loudly rather than silently disabling', () => {
    writeFileSync(join(dir, GSPRO_FILE), JSON.stringify({ port: 921 }));
    expect(() => loadGsproSettings({}, dir)).toThrow();
  });

  it('writes relay status where golf status reads it', () => {
    const settings = loadGsproSettings({ GSPRO_DRY_RUN: '1' }, dir);
    if (!settings) throw new Error('expected settings');
    const relay = createGsproRelay(settings, {
      tcp: { connect: () => Promise.reject(new Error('unused')) },
      log: () => undefined,
      statusDir: dir,
    });
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    relay.start();
    stdout.mockRestore();
    const status = JSON.parse(readFileSync(join(dir, GSPRO_STATUS_FILE), 'utf8'));
    expect(status).toMatchObject({ state: 'connected', dryRun: true, host: 'dry-run' });
    relay.stop();
  });
});
