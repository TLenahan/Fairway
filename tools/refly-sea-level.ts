/**
 * Re-fly the shots the hub stored at sea level (before 17 December) at the
 * garage's 1,981 m, from their stored measurements (training design §10
 * row 1). A dry run unless --apply is given; it reports each session it
 * would change and its median carry change.
 *
 *   node -r @swc-node/register -r ./apps/hub/scripts/register-paths.cjs \
 *     tools/refly-sea-level.ts --db <path/to/hub.db> [--apply]
 *
 * Stop the hub first, and copy the database before --apply. The database
 * must already be at the hub's current schema (start the hub on it once).
 */
import { createDataStore, MIGRATIONS } from '@golf/data';
import { openNodeDatabase } from '@golf/data/node';
import { flightModel } from '@golf/flight-model';
import { Environment } from '@golf/types';

import { reflySeaLevelSessions } from '../apps/hub/src/refly';

const GARAGE: Environment = {
  altitudeM: 1981,
  temperatureC: 20,
  presetName: null,
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = args.indexOf('--db');
  const path = at >= 0 ? args[at + 1] : undefined;
  if (!path) {
    console.error(
      'usage: tools/refly-sea-level.ts --db <path/to/hub.db> [--apply]',
    );
    process.exit(1);
  }
  const apply = args.includes('--apply');
  // the hub moved to the garage altitude on 17 December 2026: sessions
  // started before the next local midnight
  const before = new Date(2026, 11, 18).getTime();

  const db = openNodeDatabase(path);
  const version =
    (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
      ?.user_version ?? 0;
  const latest = MIGRATIONS[MIGRATIONS.length - 1].version;
  if (version !== latest) {
    console.error(
      `${path} is at schema v${version}, the hub at v${latest}. Start the hub on it once, then run this again.`,
    );
    db.close();
    process.exit(1);
  }

  const report = await reflySeaLevelSessions(
    createDataStore(db),
    flightModel,
    GARAGE,
    before,
    apply,
  );
  db.close();

  const total = report.sessions.reduce((n, s) => n + s.shots, 0);
  for (const s of report.sessions) {
    const change =
      s.medianCarryChangePct === null
        ? '—'
        : `${s.medianCarryChangePct.toFixed(1)}%`;
    console.log(
      `${new Date(s.startedAt).toISOString().slice(0, 16)}  ${s.shots} shots at ${s.fromAltitudeM} m  median carry ${change}`,
    );
  }
  console.log(
    `${report.sessions.length} sea-level sessions, ${total} shots ${
      apply
        ? 're-flown at 1,981 m.'
        : 'would be re-flown at 1,981 m. Dry run: nothing changed. Add --apply to write.'
    }`,
  );
}

void main();
