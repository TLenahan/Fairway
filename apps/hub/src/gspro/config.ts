import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { TcpFactory } from '@golf/monitor';
import { z } from 'zod';

import { GSPRO_PORT } from './message';
import { DEFAULT_RELAY_TIMING, GsproRelay, RelayLogger } from './relay';

/**
 * Where the hub finds GSPro. Environment wins over `<dataDir>/gspro.json`
 * (which `golf init` writes, alongside the instance details the golf CLI
 * itself uses). No host and no dry run means the relay stays off.
 *
 *   GSPRO_HOST          Tailscale MagicDNS name or IP of the GSPro VM
 *   GSPRO_PORT          default 921
 *   GSPRO_DRY_RUN=1     print each Open Connect message instead of sending
 *   GSPRO_HEARTBEAT_MS  default 3000
 *   GSPRO_MAX_SHOT_AGE_MS  oldest queued shot still sent on reconnect (15000)
 */
export const GsproFileSchema = z
  .object({
    host: z.string().min(1),
    port: z.number().int().positive().optional(),
  })
  .passthrough();

export interface GsproSettings {
  host: string;
  port: number;
  dryRun: boolean;
  heartbeatMs: number;
  maxShotAgeMs: number;
}

export const GSPRO_FILE = 'gspro.json';

function readFileSettings(dataDir: string): z.infer<typeof GsproFileSchema> | null {
  let text: string;
  try {
    text = readFileSync(join(dataDir, GSPRO_FILE), 'utf8');
  } catch {
    return null;
  }
  return GsproFileSchema.parse(JSON.parse(text));
}

export function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  }
  return n;
}

export function loadGsproSettings(
  env: NodeJS.ProcessEnv,
  dataDir: string,
): GsproSettings | null {
  const dryRun = env.GSPRO_DRY_RUN === '1';
  const file = readFileSettings(dataDir);
  const host = env.GSPRO_HOST?.trim() || file?.host || (dryRun ? 'dry-run' : null);
  if (!host) return null;
  return {
    host,
    port: positiveInt(env.GSPRO_PORT, file?.port ?? GSPRO_PORT, 'GSPRO_PORT'),
    dryRun,
    heartbeatMs: positiveInt(
      env.GSPRO_HEARTBEAT_MS,
      DEFAULT_RELAY_TIMING.heartbeatMs,
      'GSPRO_HEARTBEAT_MS',
    ),
    maxShotAgeMs: positiveInt(
      env.GSPRO_MAX_SHOT_AGE_MS,
      DEFAULT_RELAY_TIMING.maxShotAgeMs,
      'GSPRO_MAX_SHOT_AGE_MS',
    ),
  };
}

/** Read by `golf status` / `golf up` to tell whether the relay reached GSPro. */
export const GSPRO_STATUS_FILE = 'gspro-status.json';

export const consoleRelayLogger: RelayLogger = (event, fields) => {
  const line = fields ? `[gspro] ${event} ${JSON.stringify(fields)}` : `[gspro] ${event}`;
  if (event === 'gspro_error' || event === 'connect_failed' || event === 'shot_unacknowledged') {
    console.error(line);
  } else {
    console.log(line);
  }
};

export function createGsproRelay(
  settings: GsproSettings,
  deps: { tcp: TcpFactory; log?: RelayLogger; statusDir?: string },
): GsproRelay {
  const statusDir = deps.statusDir;
  const log = deps.log ?? consoleRelayLogger;
  return new GsproRelay({
    ...DEFAULT_RELAY_TIMING,
    host: settings.host,
    port: settings.port,
    dryRun: settings.dryRun,
    heartbeatMs: settings.heartbeatMs,
    maxShotAgeMs: settings.maxShotAgeMs,
    tcp: deps.tcp,
    log,
    ...(statusDir
      ? {
          onStatus: (status) => {
            // write-then-rename so a reader never sees half a file
            const path = join(statusDir, GSPRO_STATUS_FILE);
            try {
              writeFileSync(`${path}.tmp`, JSON.stringify(status));
              renameSync(`${path}.tmp`, path);
            } catch (err) {
              log('status_write_failed', { error: err instanceof Error ? err.message : String(err) });
            }
          },
        }
      : {}),
  });
}
