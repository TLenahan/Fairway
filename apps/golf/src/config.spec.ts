import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { configFromTerraform, readConfig, readRelayStatus, writeConfig } from './config';

describe('config', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'golf-config-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const outputs = {
    instance_id: { value: 'i-0abc123', type: 'string', sensitive: false },
    region: { value: 'us-west-2', type: 'string', sensitive: false },
    instance_type: { value: 'g4dn.xlarge', type: 'string', sensitive: false },
    tailscale_hostname: { value: 'gspro-vm', type: 'string', sensitive: false },
    monthly_budget_usd: { value: 30, type: 'number', sensitive: false },
    aws_profile: { value: null, type: 'string', sensitive: false },
  };

  it('builds config from terraform outputs, keeping user overrides', () => {
    const config = configFromTerraform(outputs, { hourlyUsd: 0.84, port: 922 });
    expect(config).toMatchObject({
      host: 'gspro-vm',
      port: 922,
      instanceId: 'i-0abc123',
      region: 'us-west-2',
      monthlyBudgetUsd: 30,
      awsProfile: null,
      hourlyUsd: 0.84,
    });
  });

  it('round-trips through disk', () => {
    const path = join(dir, 'gspro.json');
    writeConfig(configFromTerraform(outputs, {}), path);
    expect(readConfig(path).instanceId).toBe('i-0abc123');
  });

  it('tells you to run init when the file is missing', () => {
    expect(() => readConfig(join(dir, 'nope.json'))).toThrow('golf init');
  });

  it('reads the relay status file the hub writes, ignoring garbage', () => {
    const path = join(dir, 'gspro-status.json');
    expect(readRelayStatus(path)).toBeNull();
    writeFileSync(
      path,
      JSON.stringify({
        state: 'connected',
        host: 'gspro-vm',
        port: 921,
        dryRun: false,
        shotsSent: 0,
        shotsAcknowledged: 0,
        lastShotNumber: null,
        lastShotAtMs: null,
        lastAckAtMs: null,
        player: { handed: null, club: null },
        updatedAtMs: 1,
      }),
    );
    expect(readRelayStatus(path)?.state).toBe('connected');
    writeFileSync(path, JSON.stringify({ state: 'bogus' }));
    expect(readRelayStatus(path)).toBeNull();
  });
});
