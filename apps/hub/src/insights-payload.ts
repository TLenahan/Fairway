import { loadShotHistory } from '@golf/data';
import {
  analyzeShots,
  InsightsWire,
  serializeReport,
  toInsightShots,
} from '@golf/insights';
import { DataStore, practiceDayOf } from '@golf/types';

/**
 * The engine run behind `GET /api/insights` and the coach recap: the whole
 * shot history through `analyzeShots`, projected onto the wire by
 * `serializeReport`. Read-only — it writes nothing, so serving it from a GET
 * has no side effects.
 */
export async function buildInsightsPayload(
  data: DataStore,
): Promise<InsightsWire> {
  const { shots, clubs } = await loadShotHistory(data);
  const report = analyzeShots(toInsightShots(shots, clubs));
  return serializeReport(report, clubs);
}

/**
 * Insights wait for the day's last visit (training design §10 row 11): held
 * while a session started today and today hasn't been ended. A day with no
 * visits yet shows what the last day left.
 */
export async function insightsHeld(
  data: DataStore,
  now: number = Date.now(),
): Promise<boolean> {
  const today = practiceDayOf(now);
  const sessions = await data.listSessions();
  if (!sessions.some((s) => practiceDayOf(s.startedAt) === today)) return false;
  const day = await data.getPracticeDay(today);
  return day?.endedAt == null;
}
