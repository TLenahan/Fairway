import { HUB_SERVICE_TYPE, Responder, announceHub } from './announce';

describe('announcing the hub on Bonjour', () => {
  const platform = process.platform;
  afterEach(() =>
    Object.defineProperty(process, 'platform', { value: platform }),
  );

  function fake() {
    const calls: { command: string; args: readonly string[] }[] = [];
    let killed = 0;
    const run = (command: string, args: string[]): Responder => {
      calls.push({ command, args });
      return {
        on: () => undefined,
        kill: () => {
          killed += 1;
        },
      };
    };
    return { calls, run, killed: () => killed };
  }

  it('uses dns-sd on a Mac and avahi on the Pi, and stops it', () => {
    for (const [os, command] of [
      ['darwin', 'dns-sd'],
      ['linux', 'avahi-publish-service'],
    ] as const) {
      Object.defineProperty(process, 'platform', { value: os });
      const f = fake();
      const stop = announceHub(4272, 'Fairway Hub', f.run);
      expect(f.calls[0].command).toBe(command);
      expect(f.calls[0].args).toContain(HUB_SERVICE_TYPE);
      expect(f.calls[0].args).toContain('4272');
      stop?.();
      stop?.();
      expect(f.killed()).toBe(1);
    }
  });

  it('nothing where there is no responder', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    expect(announceHub(4272, 'Fairway Hub', fake().run)).toBeNull();
  });
});
