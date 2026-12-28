import {
  isLapExclusion,
  MAX_SESSION_LAPS,
  type SessionLap,
  type SessionLapStint,
  type SessionLaps,
} from '@iracing-engineer/types';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

type LapRow = RowOf<Db['orm']['public']['Laps']>;
type StintRow = RowOf<Db['orm']['public']['Stints']>;
type OccupancyRow = RowOf<Db['orm']['public']['CarOccupancy']>;

export interface EarlierCar {
  sessionKey: string;
  sessionNum: number;
  sessionType: string | null;
  carIdx: number;
}

/**
 * One car's laps and stints in a session, for its lap history (Docs/Specs/race-control-lap-history.md §1). Read on
 * request only, never on the live path. Not a `BaseDao`: these tables have composite keys and no `id`.
 */
export class LapsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): LapsDao {
    return new LapsDao(db);
  }

  /**
   * Where the car of `sessionKey` ran earlier in the same event (the same base, a lower SessionNum), newest first. It
   * is matched by car number, and by team name where both rows have one: a car index can differ between sessions.
   * Null while `sessionKey` has no car number stored.
   */
  async earlierCars(sessionKey: string, carIdx: number): Promise<EarlierCar[] | null> {
    const { Sessions, SessionCars } = this.db.orm.public;
    const [own] = await SessionCars.where((c) => c.sessionKey.eq(sessionKey))
      .where((c) => c.carIdx.eq(carIdx))
      .all();
    if (!own?.carNumber) return null;
    const carNumber = own.carNumber;

    const split = sessionKey.lastIndexOf(':');
    const base = sessionKey.slice(0, split);
    const found: EarlierCar[] = [];
    for (let sessionNum = Number(sessionKey.slice(split + 1)) - 1; sessionNum >= 0; sessionNum--) {
      const key = `${base}:${sessionNum}`;
      const cars = await SessionCars.where((c) => c.sessionKey.eq(key))
        .where((c) => c.carNumber.eq(carNumber))
        .all();
      const matches = cars.filter(
        (c) => !own.teamName || !c.teamName || c.teamName === own.teamName,
      );
      if (matches.length === 0) continue;
      const [session] = await Sessions.where((s) => s.sessionKey.eq(key)).all();
      for (const car of matches)
        found.push({
          sessionKey: key,
          sessionNum,
          sessionType: session?.sessionType ?? null,
          carIdx: car.carIdx,
        });
    }
    return found;
  }

  async forCar(sessionKey: string, carIdx: number): Promise<SessionLaps> {
    const { Laps, Stints, CarOccupancy } = this.db.orm.public;
    const [newestFirst, stints, occupancy] = await Promise.all([
      Laps.where((l) => l.sessionKey.eq(sessionKey))
        .where((l) => l.carIdx.eq(carIdx))
        .orderBy([(l) => l.lap.desc()])
        .limit(MAX_SESSION_LAPS)
        .all(),
      Stints.where((s) => s.sessionKey.eq(sessionKey))
        .where((s) => s.carIdx.eq(carIdx))
        .orderBy([(s) => s.stintNo.asc()])
        .all(),
      CarOccupancy.where((o) => o.sessionKey.eq(sessionKey))
        .where((o) => o.carIdx.eq(carIdx))
        .orderBy([(o) => o.startedAt.asc()])
        .all(),
    ]);

    const laps = [...newestFirst].reverse().map(toLap);
    const oldest = laps[0]?.lap;
    const names = namesOf(occupancy);
    return {
      sessionKey,
      carIdx,
      // The stints that hold the laps returned: past the cap, a stint that ended before the oldest lap has none.
      stints: stints
        .filter((s) => oldest === undefined || s.endLap === null || s.endLap >= oldest)
        .map((s) => toStint(s, names)),
      laps,
    };
  }
}

/** Each driver's latest name in the car: occupancy rows come oldest first, so a later row's name wins. */
function namesOf(rows: OccupancyRow[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of rows) {
    if (row.driverId !== null && row.driverName !== null) names.set(row.driverId, row.driverName);
  }
  return names;
}

function toStint(row: StintRow, names: Map<string, string>): SessionLapStint {
  return {
    stintNo: row.stintNo,
    driverId: row.driverId,
    driverName: row.driverId === null ? null : (names.get(row.driverId) ?? null),
    startLap: row.startLap,
    endLap: row.endLap,
  };
}

function toLap(row: LapRow): SessionLap {
  return {
    lap: row.lap,
    lapTime: row.lapTime,
    fuelUsed: row.fuelUsed,
    validForPace: row.validForPace,
    validForFuel: row.validForFuel,
    // The column is text[]: a value the type does not know is dropped rather than passed on.
    exclusions: (row.exclusions ?? []).filter(isLapExclusion),
    driverId: row.driverId,
  };
}
