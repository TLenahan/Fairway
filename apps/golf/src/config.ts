import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { z } from 'zod';

/**
 * ~/.fairway/gspro.json — written by `golf init` from the Terraform outputs.
 * The hub's GSPro relay reads `host`/`port` from the same file, so one file
 * says where GSPro is for both.
 */
export const GolfConfigSchema = z
  .object({
    host: z.string().min(1),
    port: z.number().int().positive().default(921),
    instanceId: z.string().regex(/^i-[0-9a-f]+$/),
    region: z.string().min(1),
    instanceType: z.string().min(1),
    awsProfile: z.string().nullable().default(null),
    monthlyBudgetUsd: z.number().positive().nullable().default(null),
    /** Overrides the built-in price table (e.g. the Denver Local Zone). */
    hourlyUsd: z.number().positive().optional(),
  })
  .passthrough();
export type GolfConfig = z.infer<typeof GolfConfigSchema>;

export const fairwayDir = (): string =>
  process.env.FAIRWAY_DATA_DIR ?? join(homedir(), '.fairway');

export const configPath = (): string => join(fairwayDir(), 'gspro.json');
export const relayStatusPath = (): string => join(fairwayDir(), 'gspro-status.json');

export function readConfig(path = configPath()): GolfConfig {
  if (!existsSync(path)) {
    throw new Error(`no ${path} — run \`golf init\` after \`terraform apply\``);
  }
  return GolfConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** Terraform `output -json`: { name: { value, type, sensitive } }. */
const TerraformOutputsSchema = z.object({
  instance_id: z.object({ value: z.string() }),
  region: z.object({ value: z.string() }),
  instance_type: z.object({ value: z.string() }),
  tailscale_hostname: z.object({ value: z.string() }),
  monthly_budget_usd: z.object({ value: z.number() }).optional(),
  aws_profile: z.object({ value: z.string().nullable() }).optional(),
});

/** Merge fresh Terraform outputs over the existing file, keeping user overrides. */
export function configFromTerraform(outputs: unknown, existing: Record<string, unknown>): GolfConfig {
  const o = TerraformOutputsSchema.parse(outputs);
  return GolfConfigSchema.parse({
    ...existing,
    host: o.tailscale_hostname.value,
    instanceId: o.instance_id.value,
    region: o.region.value,
    instanceType: o.instance_type.value,
    awsProfile: o.aws_profile?.value ?? null,
    monthlyBudgetUsd: o.monthly_budget_usd?.value ?? null,
  });
}

export function readRawConfig(path = configPath()): Record<string, unknown> {
  if (!existsSync(path)) return {};
  return z.record(z.unknown()).parse(JSON.parse(readFileSync(path, 'utf8')));
}

export function writeConfig(config: GolfConfig, path = configPath()): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
}

/** The subset of the hub relay's status file the CLI reports. */
export const RelayStatusSchema = z
  .object({
    state: z.enum(['idle', 'connecting', 'handshaking', 'connected', 'waiting', 'stopped']),
    host: z.string(),
    port: z.number(),
    shotsSent: z.number(),
    lastShotAtMs: z.number().nullable(),
    player: z.object({ handed: z.string().nullable(), club: z.string().nullable() }),
    updatedAtMs: z.number(),
    startedAtMs: z.number().optional(),
  })
  .passthrough();
export type RelayStatus = z.infer<typeof RelayStatusSchema>;

export function readRelayStatus(path = relayStatusPath()): RelayStatus | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  const parsed = RelayStatusSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
