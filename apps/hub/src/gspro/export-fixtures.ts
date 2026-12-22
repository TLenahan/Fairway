import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { createDataStore } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { MeasuredShot } from '@golf/types';

import { positiveInt } from './config';

/**
 * `yarn nx run hub:gspro-export-fixtures -- <out.json> [limit]`
 *
 * Writes the measured data of real recorded shots from hub.db (read-only) as
 * a `{ shots: [...] }` replay fixture. Only MINI measurements are exported —
 * no session, club or flight data — newest first, discarded shots skipped.
 */
async function main(): Promise<void> {
  const [out, limitArg] = process.argv.slice(2);
  if (!out) {
    console.error('usage: yarn nx run hub:gspro-export-fixtures -- <out.json> [limit=50]');
    process.exit(2);
  }
  const limit = positiveInt(limitArg, 50, 'limit');
  const dataDir = process.env.FAIRWAY_DATA_DIR ?? join(homedir(), '.fairway');
  const dbPath = join(dataDir, 'hub.db');
  if (!existsSync(dbPath)) {
    console.error(`[export] no hub database at ${dbPath}`);
    process.exit(1);
  }

  const data = createDataStore(openNodeDatabase(dbPath, { readonly: true }));
  const shots: MeasuredShot[] = [];
  const sessions = (await data.listSessions()).sort((a, b) => b.startedAt - a.startedAt);
  for (const session of sessions) {
    const records = (await data.listShots(session.id))
      .filter((r) => !r.discarded)
      .sort((a, b) => b.capturedAt - a.capturedAt);
    for (const record of records) {
      shots.push(record.measured);
      if (shots.length >= limit) break;
    }
    if (shots.length >= limit) break;
  }

  writeFileSync(
    out,
    `${JSON.stringify(
      {
        _comment: `Real EYE MINI shots exported from hub.db on ${new Date().toISOString()} — measured data only.`,
        shots,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`[export] wrote ${shots.length} shot(s) to ${out}`);
}

void main();
