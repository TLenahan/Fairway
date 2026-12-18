import { loadShotHistory } from '@golf/data';
import { analyzeShots, serializeReport, toInsightShots } from '@golf/insights';
import { DataStore } from '@golf/types';

import { HubInsightsPayload } from './shared/protocol';

/**
 * The engine run behind `GET /api/insights` and the coach recap: the whole
 * shot history through `analyzeShots`, projected onto the wire by
 * `serializeReport`. Read-only — it writes nothing, so serving it from a GET
 * has no side effects.
 */
export async function buildInsightsPayload(
  data: DataStore,
): Promise<HubInsightsPayload> {
  const { shots, clubs } = await loadShotHistory(data);
  const report = analyzeShots(toInsightShots(shots, clubs));
  return serializeReport(report, clubs);
}
