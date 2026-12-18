import { DataStore, practiceDayOf } from '@golf/types';

import { ClipStore } from './clip-store';

/**
 * Frees the disk (training design §12): a clip older than the last
 * `keepPracticeDays` practice days is deleted, file and row. The shot and its
 * data stay. Check visits' clips are kept: the model clips and their
 * candidates are cut from those balls. Returns how many went.
 */
export async function sweepClips(
  data: DataStore,
  clips: ClipStore,
  keepPracticeDays: number,
): Promise<number> {
  const sessions = await data.listSessions();
  const days = [
    ...new Set(sessions.map((s) => practiceDayOf(s.startedAt))),
  ].sort();
  if (days.length <= keepPracticeDays) return 0;
  // the first practice day still kept
  const keepFrom = days[days.length - keepPracticeDays];
  const kept = new Set(
    sessions.filter((s) => s.visitKind === 'check').map((s) => s.id),
  );
  const firstKeptSession = sessions
    .filter((s) => practiceDayOf(s.startedAt) >= keepFrom)
    .reduce((t, s) => Math.min(t, s.startedAt), Infinity);
  let swept = 0;
  for (const clip of await data.listClipsBefore(firstKeptSession)) {
    if (kept.has(clip.sessionId)) continue;
    if (practiceDayOf(clip.capturedAt) >= keepFrom) continue;
    // the row first: a row must never point at a missing file
    await data.deleteClip(clip.id);
    await clips.remove(clip.path);
    swept += 1;
  }
  return swept;
}
