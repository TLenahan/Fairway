import {
  judgeStrapOn,
  MOVES,
  STRAP_ON_DAYS,
  StrapOnDay,
  strapOnCounts,
  StrapOnVerdict,
} from '@golf/training';
import { practiceDayOf, Session, ShotRecord } from '@golf/types';

/**
 * The strap-on test as it stands (section 12, Wrist sensor), from the
 * morning checks: a day counts only when both halves of 5, and the re-strap
 * between them, came in one trip. The morning check is split while fewer
 * than 10 days count, from `from` (when you last changed how the sensor
 * goes on).
 */

/** The day the strap-on test was last started again, kept by this name. */
export const STRAP_ON_FROM = 'strapOnFrom';

export interface StrapOnState {
  verdict: StrapOnVerdict;
  /** today's morning check is split for the re-strap */
  restrapToday: boolean;
}

const wristOf = (shots: readonly ShotRecord[]): number[] =>
  shots.flatMap((s) => {
    const v = MOVES.leadWrist.read(s);
    return v === null ? [] : [v];
  });

/** A morning check session's two halves, when one trip holds both. */
function halvesOf(
  trips: readonly ShotRecord[][],
  half: number,
): StrapOnDay | null {
  for (const shots of trips) {
    const kept = shots.filter((s) => !s.discarded && s.visitBall !== null);
    const day = {
      first: wristOf(kept.filter((s) => (s.visitBall ?? 0) <= half)),
      second: wristOf(kept.filter((s) => (s.visitBall ?? 0) > half)),
    };
    if (strapOnCounts(day)) return day;
  }
  return null;
}

export async function strapOnState(
  sessions: readonly Session[],
  shotsOf: (sessionId: string) => Promise<ShotRecord[]>,
  from: string | null,
  today: string,
  half = 5,
): Promise<StrapOnState> {
  const mornings = new Map<string, Session[]>();
  for (const s of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    if (s.visitKind !== 'check' || s.visitIndex !== 1) continue;
    const day = practiceDayOf(s.startedAt);
    if (from !== null && day < from) continue;
    mornings.set(day, [...(mornings.get(day) ?? []), s]);
  }
  const days: StrapOnDay[] = [];
  let countedBeforeToday = 0;
  for (const [day, list] of [...mornings].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    // a day only splits while the test still needs days
    if (days.length >= STRAP_ON_DAYS) break;
    const halves = halvesOf(
      await Promise.all(list.map((s) => shotsOf(s.id))),
      half,
    );
    if (halves) {
      days.push(halves);
      if (day < today) countedBeforeToday += 1;
    }
  }
  return {
    verdict: judgeStrapOn(days),
    restrapToday: countedBeforeToday < STRAP_ON_DAYS,
  };
}
