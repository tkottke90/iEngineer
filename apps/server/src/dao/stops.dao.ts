import type { StopMark } from '@iracing-engineer/types';
import type { StopHistory } from '../entities/strategy-engine.js';
import type { Db } from '../prisma/db.js';
import { LapsDao } from './laps.dao.js';

/** Measured fuel per lap is averaged over this many of the newest fuel laps, as the live analysis does. */
const FUEL_LAPS = 5;

/**
 * One car's stops for the next-stop prediction (Docs/Specs/pit-plan-next-stop.md): its recorded stints and pit stops,
 * the users' stop marks, and what earlier sessions of the event measured. Read off the live path.
 */
export class StopsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): StopsDao {
    return new StopsDao(db);
  }

  async history(sessionKey: string, carIdx: number): Promise<StopHistory> {
    const { Stints, PitStops, StopMarks } = this.db.orm.public;
    const [stints, stops, marks, earlier] = await Promise.all([
      Stints.where((s) => s.sessionKey.eq(sessionKey))
        .where((s) => s.carIdx.eq(carIdx))
        .all(),
      PitStops.where((s) => s.sessionKey.eq(sessionKey))
        .where((s) => s.carIdx.eq(carIdx))
        .all(),
      StopMarks.where((m) => m.sessionKey.eq(sessionKey))
        .where((m) => m.carIdx.eq(carIdx))
        .all(),
      this.earlier(sessionKey, carIdx),
    ]);
    return {
      stints: stints.map(({ stintNo, startLap, endLap, closedReason }) => ({
        stintNo,
        startLap,
        endLap,
        closedReason,
      })),
      stopDurations: new Map(stops.map((s) => [s.lap, s.durationS])),
      marks: new Map(
        marks.map((m) => [
          m.lap,
          { lap: m.lap, mark: m.mark as StopMark['mark'], litres: m.litres },
        ]),
      ),
      earlier,
    };
  }

  /** Sets the car's mark for a lap, or removes it. A car has one typed-in last stop. */
  async setMark(
    sessionKey: string,
    carIdx: number,
    lap: number,
    mark: StopMark | null,
    updatedBy: string | null,
  ): Promise<void> {
    const { StopMarks } = this.db.orm.public;
    const own = () =>
      StopMarks.where((m) => m.sessionKey.eq(sessionKey)).where((m) => m.carIdx.eq(carIdx));
    if (!mark) {
      await own()
        .where((m) => m.lap.eq(lap))
        .delete();
      return;
    }
    if (mark.mark === 'entered')
      await own()
        .where((m) => m.mark.eq('entered'))
        .deleteAll();
    const fields = { mark: mark.mark, litres: mark.litres, updatedBy, updatedAt: new Date() };
    await StopMarks.upsert({
      create: { sessionKey, carIdx, lap, ...fields },
      update: fields,
      conflictOn: { sessionKey, carIdx, lap },
    });
  }

  /** Fuel per lap and lap time from the newest earlier session of the event that has them. */
  private async earlier(sessionKey: string, carIdx: number): Promise<StopHistory['earlier']> {
    const laps = LapsDao.createInstance(this.db);
    const found = { fuelPerLap: null as number | null, lapTime: null as number | null };
    for (const car of (await laps.earlierCars(sessionKey, carIdx)) ?? []) {
      const { laps: recorded } = await laps.forCar(car.sessionKey, car.carIdx);
      const fuel = recorded
        .filter((l) => l.validForFuel && l.fuelUsed !== null)
        .map((l) => l.fuelUsed!)
        .slice(-FUEL_LAPS);
      const pace = recorded
        .filter((l) => l.validForPace && l.lapTime !== null)
        .map((l) => l.lapTime!)
        .sort((a, b) => a - b);
      found.fuelPerLap ??= fuel.length ? fuel.reduce((a, b) => a + b, 0) / fuel.length : null;
      found.lapTime ??= pace.length ? pace[Math.floor(pace.length / 2)] : null;
      if (found.fuelPerLap !== null && found.lapTime !== null) break;
    }
    return found;
  }
}
