import { positiveInt } from './config';
import { GSPRO_PORT } from './message';
import { startMockGspro } from './mock-server';

/**
 * `yarn nx run hub:mock-gspro` — a local GSPConnect stand-in.
 *   GSPRO_MOCK_PORT  default 921
 *   GSPRO_MOCK_HOST  default 127.0.0.1
 * Point the hub (or `hub:gspro-replay`) at it with GSPRO_HOST=127.0.0.1.
 */
async function main(): Promise<void> {
  const port = positiveInt(process.env.GSPRO_MOCK_PORT, GSPRO_PORT, 'GSPRO_MOCK_PORT');
  const host = process.env.GSPRO_MOCK_HOST ?? '127.0.0.1';
  const server = await startMockGspro({
    port,
    host,
    log: (event, fields) =>
      console.log(`[mock-gspro] ${event}`, fields ? JSON.stringify(fields) : ''),
  });
  console.log(`[mock-gspro] listening on ${host}:${server.port}`);
  process.on('SIGINT', () => {
    console.log(
      `\n[mock-gspro] ${server.shots.length} shots, ${server.heartbeats.length} heartbeats, ` +
        `${server.invalid.length} invalid`,
    );
    void server.close().then(() => process.exit(server.invalid.length > 0 ? 1 : 0));
  });
}

void main();
