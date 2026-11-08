import { AwsClient } from './aws';
import { Runner } from './runner';

function recordingRunner(responses: Record<string, unknown>): { run: Runner; calls: string[][] } {
  const calls: string[][] = [];
  const run: Runner = async (command, args) => {
    calls.push([command, ...args]);
    const key = `${args[0]} ${args[1]}`;
    return { stdout: key in responses ? JSON.stringify(responses[key]) : '' };
  };
  return { run, calls };
}

const target = {
  instanceId: 'i-0abc123',
  region: 'us-west-2',
  profile: 'personal',
};

describe('AwsClient', () => {
  it('parses describe-instances', async () => {
    const { run, calls } = recordingRunner({
      'ec2 describe-instances': {
        Reservations: [
          {
            Instances: [
              {
                State: { Name: 'running' },
                InstanceType: 'g4dn.xlarge',
                LaunchTime: '2026-11-08T18:00:00+00:00',
                Placement: { AvailabilityZone: 'us-west-2b' },
              },
            ],
          },
        ],
      },
    });
    const info = await new AwsClient(run, target).describe();
    expect(info).toEqual({
      state: 'running',
      instanceType: 'g4dn.xlarge',
      availabilityZone: 'us-west-2b',
      launchTimeMs: Date.parse('2026-11-08T18:00:00Z'),
    });
    expect(calls[0]).toEqual([
      'aws',
      'ec2',
      'describe-instances',
      '--instance-ids',
      'i-0abc123',
      '--region',
      'us-west-2',
      '--profile',
      'personal',
      '--output',
      'json',
    ]);
  });

  it('stops — and nothing in the client can terminate', async () => {
    const { run, calls } = recordingRunner({});
    const client = new AwsClient(run, target);
    await client.start();
    await client.stop();
    expect(calls.map((c) => c[2])).toEqual(['start-instances', 'stop-instances']);
    expect(Object.getOwnPropertyNames(AwsClient.prototype).join(' ')).not.toMatch(/terminat/i);
  });

  it('sums month-to-date cost from Cost Explorer in us-east-1', async () => {
    const { run, calls } = recordingRunner({
      'ce get-cost-and-usage': {
        ResultsByTime: [{ Total: { UnblendedCost: { Amount: '8.4213', Unit: 'USD' } } }],
      },
    });
    const usdSpent = await new AwsClient(run, target).monthToDateUsd(Date.parse('2026-11-08T12:00:00Z'));
    expect(usdSpent).toBeCloseTo(8.4213, 4);
    expect(calls[0]).toContain('Start=2026-11-01,End=2026-11-09');
    expect(calls[0][calls[0].indexOf('--region') + 1]).toBe('us-east-1');
  });

  it('sums NetworkOut datapoints', async () => {
    const { run } = recordingRunner({
      'cloudwatch get-metric-statistics': { Datapoints: [{ Sum: 1e9 }, { Sum: 5e8 }] },
    });
    expect(await new AwsClient(run, target).networkOutBytes(0, 1)).toBe(1.5e9);
  });
});
