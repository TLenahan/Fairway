import { spawn } from 'node:child_process';

/** The Bonjour service type the phone browses for. */
export const HUB_SERVICE_TYPE = '_fairway-hub._tcp';

/** The part of a child process the announcer uses. */
export interface Responder {
  on(event: 'error', listener: (err: Error) => void): unknown;
  kill(): unknown;
}

const runResponder = (command: string, args: string[]): Responder =>
  spawn(command, args, { stdio: 'ignore' });

/**
 * Announce the hub's camera port on Bonjour, so the phone finds it with
 * nothing typed (training design §12). Uses the system's own responder:
 * `dns-sd` on a Mac, `avahi-publish-service` on the Pi. Returns a stop, or
 * null where neither exists (the phone then needs the hub's address).
 */
export function announceHub(
  port: number,
  name = 'Fairway Hub',
  run: (command: string, args: string[]) => Responder = runResponder,
): (() => void) | null {
  const command: [string, string[]] | null =
    process.platform === 'darwin'
      ? ['dns-sd', ['-R', name, HUB_SERVICE_TYPE, 'local', String(port)]]
      : process.platform === 'linux'
        ? ['avahi-publish-service', [name, HUB_SERVICE_TYPE, String(port)]]
        : null;
  if (!command) return null;
  let child: Responder | null = run(command[0], command[1]);
  child.on('error', (err) => {
    console.error(`[capture] Bonjour announce failed: ${err.message}`);
    child = null;
  });
  return () => {
    child?.kill();
    child = null;
  };
}
