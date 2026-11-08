import { InstanceInfo, InstanceState } from './aws';
import { Deps, down, status, up } from './commands';
import { GolfConfig, RelayStatus } from './config';

const config: GolfConfig = {
  host: 'gspro-vm',
  port: 921,
  instanceId: 'i-0abc123',
  region: 'us-west-2',
  instanceType: 'g4dn.xlarge',
  awsProfile: null,
  monthlyBudgetUsd: 30,
};

const LAUNCH = Date.parse('2026-11-08T18:00:00Z');

interface Harness {
  deps: Deps;
  lines: string[];
  calls: string[];
  setStates(states: InstanceState[]): void;
}

/** A clock that advances on every sleep, and an instance that walks through `states`. */
function harness(
  over: Partial<Deps> = {},
  relay: Partial<RelayStatus> | null = {},
): Harness {
  let clock = LAUNCH + 60_000;
  let states: InstanceState[] = ['stopped'];
  const lines: string[] = [];
  const calls: string[] = [];
  const info = (state: InstanceState): InstanceInfo => ({
    state,
    instanceType: 'g4dn.xlarge',
    availabilityZone: 'us-west-2a',
    launchTimeMs: LAUNCH,
  });
  const deps: Deps = {
    config,
    aws: {
      describe: async () => {
        calls.push('describe');
        const state = states.length > 1 ? states.shift()! : states[0];
        return info(state);
      },
      start: async () => {
        calls.push('start');
      },
      stop: async () => {
        calls.push('stop');
      },
      monthToDateUsd: async () => 8.42,
      networkOutBytes: async () => 18e9,
    },
    tailscalePing: async () => true,
    hubRunning: async () => true,
    startHub: async () => {
      calls.push('startHub');
      return true;
    },
    // fresh by default: written "just now" by a live hub
    relayStatus: () => (relay === null ? null : { ...connectedRelay(), updatedAtMs: clock, ...relay }),
    openParsec: async () => {
      calls.push('openParsec');
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    out: (line) => lines.push(line),
    ...over,
  };
  return { deps, lines, calls, setStates: (s) => (states = [...s]) };
}

function connectedRelay(): RelayStatus {
  return {
    state: 'connected',
    host: 'gspro-vm',
    port: 921,
    shotsSent: 3,
    lastShotAtMs: LAUNCH + 30_000,
    player: { handed: 'RH', club: '7I' },
    updatedAtMs: LAUNCH,
    startedAtMs: LAUNCH - 3_600_000,
  };
}

describe('golf up', () => {
  it('starts a stopped VM and walks it to Parsec', async () => {
    const h = harness();
    h.setStates(['stopped', 'pending', 'pending', 'running']);
    const result = await up(h.deps);
    expect(result.code).toBe(0);
    expect(h.calls.filter((c) => c !== 'describe')).toEqual(['start', 'openParsec']);
    expect(h.lines.join('\n')).toContain('relay connected (gspro-vm:921)');
    expect(h.lines.join('\n')).toContain('~$0.71/h');
  });

  it('does not start an already-running VM', async () => {
    const h = harness();
    h.setStates(['running']);
    await up(h.deps);
    expect(h.calls).not.toContain('start');
  });

  it('waits for an in-progress stop before starting', async () => {
    const h = harness();
    h.setStates(['stopping', 'stopping', 'stopped', 'running']);
    await up(h.deps);
    expect(h.calls).toContain('start');
    expect(h.lines[0]).toContain('previous stop');
  });

  it('fails loudly, leaving the VM up, when Tailscale never answers', async () => {
    const h = harness({ tailscalePing: async () => false });
    h.setStates(['stopped', 'running']);
    const result = await up(h.deps);
    expect(result.code).toBe(1);
    expect(h.lines.join('\n')).toMatch(/not reachable over Tailscale[\s\S]*golf down/);
    expect(h.calls).not.toContain('openParsec');
  });

  it('starts the hub when it is not running and waits for its fresh status', async () => {
    const h = harness({ hubRunning: async () => false }, { startedAtMs: Number.MAX_SAFE_INTEGER });
    h.setStates(['running']);
    const result = await up(h.deps);
    expect(h.calls).toContain('startHub');
    expect(result.code).toBe(0);
  });

  it('opens Parsec before the relay connects — GSPro only starts once you sign in', async () => {
    const h = harness({}, { state: 'waiting' });
    h.setStates(['running']);
    const result = await up(h.deps);
    expect(result.code).toBe(0);
    expect(h.lines.join('\n')).toContain('relay waiting → gspro-vm:921 — waiting for GSPConnect');
    expect(h.calls).toContain('openParsec');
  });

  it('reports the address the relay actually uses', async () => {
    const h = harness({}, { host: '100.64.0.9' });
    h.setStates(['running']);
    await up(h.deps);
    expect(h.lines.join('\n')).toContain('relay connected (100.64.0.9:921)');
  });

  it('does not trust a status file a dead hub left behind', async () => {
    const h = harness({}, { updatedAtMs: LAUNCH - 3_600_000 });
    h.setStates(['running']);
    const result = await up(h.deps);
    expect(result.code).toBe(1);
    expect(h.lines.join('\n')).toContain('relay is not reporting');
  });

  it('ignores the old process\'s status after starting a new hub', async () => {
    // fresh-looking, but written by a process that started before this run launched the hub
    const h = harness({ hubRunning: async () => false });
    h.setStates(['running']);
    const result = await up(h.deps);
    expect(h.calls).toContain('startHub');
    expect(result.code).toBe(1);
  });

  it('measures the boot deadline from the start, not from a long wait for a stop', async () => {
    const h = harness();
    // 7 minutes of "stopping" (allowed: 10), then a normal boot
    h.setStates([...Array<InstanceState>(85).fill('stopping'), 'stopped', 'pending', 'running']);
    const result = await up(h.deps);
    expect(result.code).toBe(0);
  });

  it('refuses a terminated instance', async () => {
    const h = harness();
    h.setStates(['terminated']);
    await expect(up(h.deps)).rejects.toThrow('terminated');
  });
});

describe('golf down', () => {
  it('stops, waits for stopped, and reports the session cost', async () => {
    const h = harness();
    h.setStates(['running', 'stopping', 'stopping', 'stopped']);
    expect(await down(h.deps)).toBe(0);
    expect(h.calls.filter((c) => c !== 'describe')).toEqual(['stop']);
    const text = h.lines.join('\n');
    expect(text).toContain('✓ stopped');
    expect(text).toMatch(/18\.0 GB egress \$1\.62/);
    expect(text).toContain('Nothing is running');
  });

  it('is a no-op when already stopped', async () => {
    const h = harness();
    h.setStates(['stopped']);
    expect(await down(h.deps)).toBe(0);
    expect(h.calls).not.toContain('stop');
  });

  it('lets a start in progress finish before stopping', async () => {
    const h = harness();
    h.setStates(['pending', 'pending', 'running', 'stopping', 'stopped']);
    await down(h.deps);
    expect(h.calls.filter((c) => c !== 'describe')).toEqual(['stop']);
    expect(h.lines[0]).toContain('start in progress');
  });

  it('says egress is unavailable instead of printing $0.00', async () => {
    const h = harness();
    h.deps.aws.networkOutBytes = async () => {
      throw new Error('throttled');
    };
    h.setStates(['running', 'stopped']);
    await down(h.deps);
    expect(h.lines.join('\n')).toContain('egress unavailable');
  });

  it('waits on an in-progress stop without re-issuing it', async () => {
    const h = harness();
    h.setStates(['stopping', 'stopped']);
    await down(h.deps);
    expect(h.calls).not.toContain('stop');
  });
});

describe('golf status', () => {
  it('shows uptime, session cost, relay and month-to-date', async () => {
    const h = harness();
    h.setStates(['running']);
    await status(h.deps);
    const text = h.lines.join('\n');
    expect(text).toContain('running · g4dn.xlarge · us-west-2a · i-0abc123 · up 0:01:00');
    expect(text).toMatch(/Session {3}~\$1\.63 · compute/);
    expect(text).toContain('Tailscale gspro-vm reachable');
    expect(text).toContain('connected → gspro-vm:921 · 3 shot(s)');
    expect(text).toContain('GSPro club 7I');
    expect(text).toContain('$8.42 of $30.00 budget');
  });

  it('keeps going when Cost Explorer is unavailable', async () => {
    const h = harness();
    h.deps.aws.monthToDateUsd = async () => {
      throw new Error('AccessDenied');
    };
    h.setStates(['stopped']);
    await status(h.deps);
    expect(h.lines.join('\n')).toContain('Month     unavailable: AccessDenied');
  });
});

describe('relay status freshness', () => {
  it('shows a stale relay as not reporting in status', async () => {
    const h = harness({}, { updatedAtMs: 0 });
    h.setStates(['stopped']);
    await status(h.deps);
    expect(h.lines.join('\n')).toContain('Relay     not reporting');
  });
});
