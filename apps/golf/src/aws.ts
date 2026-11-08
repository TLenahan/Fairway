import { z } from 'zod';

import { Runner } from './runner';

/**
 * The few AWS calls the CLI makes, via the AWS CLI v2 (`brew install awscli`)
 * so credentials, SSO and profiles behave exactly as they do in a terminal.
 * There is deliberately no terminate call anywhere in this file.
 */
export type InstanceState =
  | 'pending'
  | 'running'
  | 'stopping'
  | 'stopped'
  | 'shutting-down'
  | 'terminated';

export interface InstanceInfo {
  state: InstanceState;
  instanceType: string;
  availabilityZone: string;
  /** Last start time; only meaningful while running. */
  launchTimeMs: number;
}

const DescribeSchema = z.object({
  Reservations: z
    .array(
      z.object({
        Instances: z
          .array(
            z.object({
              State: z.object({
                Name: z.enum(['pending', 'running', 'stopping', 'stopped', 'shutting-down', 'terminated']),
              }),
              InstanceType: z.string(),
              LaunchTime: z.string(),
              Placement: z.object({ AvailabilityZone: z.string() }),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

const CostSchema = z.object({
  ResultsByTime: z.array(
    z.object({ Total: z.object({ UnblendedCost: z.object({ Amount: z.string() }) }) }),
  ),
});

const MetricSchema = z.object({
  Datapoints: z.array(z.object({ Sum: z.number() })),
});

export interface AwsTarget {
  instanceId: string;
  region: string;
  profile: string | null;
}

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export class AwsClient {
  constructor(
    private readonly run: Runner,
    private readonly target: AwsTarget,
  ) {}

  private async call(args: string[], region = this.target.region): Promise<unknown> {
    const profile = this.target.profile ? ['--profile', this.target.profile] : [];
    const { stdout } = await this.run('aws', [...args, '--region', region, ...profile, '--output', 'json']);
    return stdout.trim() === '' ? {} : JSON.parse(stdout);
  }

  async describe(): Promise<InstanceInfo> {
    const raw = await this.call(['ec2', 'describe-instances', '--instance-ids', this.target.instanceId]);
    const instance = DescribeSchema.parse(raw).Reservations[0].Instances[0];
    return {
      state: instance.State.Name,
      instanceType: instance.InstanceType,
      availabilityZone: instance.Placement.AvailabilityZone,
      launchTimeMs: Date.parse(instance.LaunchTime),
    };
  }

  async start(): Promise<void> {
    await this.call(['ec2', 'start-instances', '--instance-ids', this.target.instanceId]);
  }

  /** Stop — the root volume and everything on it stay. */
  async stop(): Promise<void> {
    await this.call(['ec2', 'stop-instances', '--instance-ids', this.target.instanceId]);
  }

  /** Whole-account month-to-date spend (Cost Explorer lags by up to a day; $0.01/call). */
  async monthToDateUsd(nowMs: number): Promise<number> {
    const now = new Date(nowMs);
    const start = isoDay(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = isoDay(nowMs + 86_400_000);
    const raw = await this.call(
      [
        'ce',
        'get-cost-and-usage',
        '--time-period',
        `Start=${start},End=${end}`,
        '--granularity',
        'MONTHLY',
        '--metrics',
        'UnblendedCost',
      ],
      'us-east-1', // Cost Explorer is a us-east-1 endpoint
    );
    return CostSchema.parse(raw).ResultsByTime.reduce(
      (sum, r) => sum + Number(r.Total.UnblendedCost.Amount),
      0,
    );
  }

  /** Bytes sent by the VM between two times (5-minute CloudWatch sums). */
  async networkOutBytes(fromMs: number, toMs: number): Promise<number> {
    const raw = await this.call([
      'cloudwatch',
      'get-metric-statistics',
      '--namespace',
      'AWS/EC2',
      '--metric-name',
      'NetworkOut',
      '--dimensions',
      `Name=InstanceId,Value=${this.target.instanceId}`,
      '--start-time',
      new Date(fromMs).toISOString(),
      '--end-time',
      new Date(toMs).toISOString(),
      '--period',
      '300',
      '--statistics',
      'Sum',
    ]);
    return MetricSchema.parse(raw).Datapoints.reduce((sum, d) => sum + d.Sum, 0);
  }
}
