/**
 * Cost estimates for the GSPro VM. AWS bills by the second; these are
 * on-demand list prices for us-west-2 Windows (compute + license), checked
 * 2026-11. Override with `hourlyUsd` in ~/.fairway/gspro.json — the Denver
 * Local Zone in particular costs more.
 */
export const WINDOWS_HOURLY_USD: Record<string, number> = {
  'g4dn.xlarge': 0.71,
  'g4dn.2xlarge': 1.12,
  'g5.xlarge': 1.19,
  'g5.2xlarge': 1.58,
};

/** Public IPv4 address, billed while the instance runs. */
export const PUBLIC_IPV4_HOURLY_USD = 0.005;
/** Internet egress (the Parsec stream) after the account's free 100 GB/month. */
export const EGRESS_USD_PER_GB = 0.09;
/** gp3 storage, billed whether the VM runs or not. */
export const GP3_USD_PER_GB_MONTH = 0.08;

export function hourlyRate(instanceType: string, override?: number): number | null {
  if (override !== undefined) return override;
  return WINDOWS_HOURLY_USD[instanceType] ?? null;
}

export interface SessionCost {
  hours: number;
  computeUsd: number;
  egressGb: number;
  egressUsd: number;
  totalUsd: number;
}

export function sessionCost(
  runningMs: number,
  hourlyUsd: number,
  networkOutBytes: number,
): SessionCost {
  const hours = Math.max(0, runningMs) / 3_600_000;
  const computeUsd = hours * (hourlyUsd + PUBLIC_IPV4_HOURLY_USD);
  const egressGb = networkOutBytes / 1e9;
  const egressUsd = egressGb * EGRESS_USD_PER_GB;
  return { hours, computeUsd, egressGb, egressUsd, totalUsd: computeUsd + egressUsd };
}

/** Egress per hour of streaming at a Parsec bitrate cap. */
export function streamGbPerHour(mbps: number): number {
  return (mbps * 1e6 * 3600) / 8 / 1e9;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const usd = (value: number): string => `$${value.toFixed(2)}`;
