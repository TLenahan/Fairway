import { readFileSync } from 'node:fs';

import { decodeShot } from '@golf/monitor';
import { MeasuredShot, MeasuredShotSchema } from '@golf/types';
import { z } from 'zod';

/**
 * Recorded MINI shots for replay, in either of the two shapes on disk:
 *
 * - `{ shots: MeasuredShot[] }` — what `hub:gspro-export-fixtures` writes from
 *   a real hub.db.
 * - `{ raw_shotdataEX1: {...} }` — the device-payload fixture @golf/monitor
 *   ships (libs/monitor/src/fixtures/sample-shot.json), decoded here exactly
 *   as the hub decodes it live.
 */
const ExportFileSchema = z.object({ shots: z.array(MeasuredShotSchema) });
const RawFileSchema = z.object({ raw_shotdataEX1: z.record(z.unknown()) });

export function parseShotFixture(value: unknown): MeasuredShot[] {
  const exported = ExportFileSchema.safeParse(value);
  if (exported.success) return exported.data.shots;
  const raw = RawFileSchema.safeParse(value);
  if (raw.success) return [decodeShot(raw.data.raw_shotdataEX1)];
  throw new Error('not a shot fixture: expected { shots: [...] } or { raw_shotdataEX1: {...} }');
}

export function loadShotFixture(path: string): MeasuredShot[] {
  return parseShotFixture(JSON.parse(readFileSync(path, 'utf8')));
}
