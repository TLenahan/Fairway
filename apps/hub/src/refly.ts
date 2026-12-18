import { launchConditionsFrom } from '@golf/store';
import { DataStore, Environment, FlightModel, Session } from '@golf/types';

/**
 * Sessions filed below this altitude were flown at sea level: the hub ran at
 * 0 m until 17 December (training design §10 row 1). Only sessions started
 * before a cut-off are touched, so a later session truly at sea level (a
 * range trip) is left alone.
 */
export const SEA_LEVEL_MAX_M = 100;

export interface ReflySession {
  sessionId: string;
  startedAt: number;
  fromAltitudeM: number;
  /** shots with a flight to re-fly (putts have none) */
  shots: number;
  /** median carry change, percent */
  medianCarryChangePct: number | null;
}

export interface ReflyReport {
  applied: boolean;
  target: Environment;
  sessions: ReflySession[];
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Re-fly every shot of every sea-level session started before `before` at
 * `target`, from its stored measurement, and the carry of any wedge-drill rep
 * joined to one of those shots. A dry run (the default) only reports what would change. With
 * `apply`, each shot's flight is replaced and then its session is re-filed
 * at `target`, which is what marks it done: a run cut short is simply run
 * again, since every flight is recomputed from the measurement.
 */
export async function reflySeaLevelSessions(
  data: DataStore,
  model: FlightModel,
  target: Environment,
  before: number,
  apply: boolean,
): Promise<ReflyReport> {
  const seaLevel = (await data.listSessions()).filter(
    (s: Session) =>
      s.environment.altitudeM < SEA_LEVEL_MAX_M && s.startedAt < before,
  );
  const sessions: ReflySession[] = [];
  for (const session of seaLevel) {
    const shots = (await data.listShots(session.id)).filter(
      (s) => s.flight !== null,
    );
    const changes: number[] = [];
    const reps = await data.listDrillReps([
      ...new Set(shots.map((s) => s.clubId)),
    ]);
    for (const shot of shots) {
      const flight = model.simulate(
        launchConditionsFrom(shot.measured),
        target,
      );
      const was = shot.flight?.carryM ?? 0;
      if (was > 0) changes.push((100 * (flight.carryM - was)) / was);
      if (!apply) continue;
      await data.attachFlight(shot.id, flight);
      for (const rep of reps.filter((r) => r.shotId === shot.id)) {
        await data.setDrillRepCarry(rep.id, shot.id, flight.carryM);
      }
    }
    if (apply) await data.setSessionEnvironment(session.id, target);
    sessions.push({
      sessionId: session.id,
      startedAt: session.startedAt,
      fromAltitudeM: session.environment.altitudeM,
      shots: shots.length,
      medianCarryChangePct: median(changes),
    });
  }
  return { applied: apply, target, sessions };
}
