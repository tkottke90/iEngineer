import type { FuelSettings } from '@iracing-engineer/types';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

type FuelSettingsCollection = Db['orm']['public']['FuelSettings'];
export type FuelSettingsRow = RowOf<FuelSettingsCollection>;

/**
 * Fuel settings per car and track (Docs/Specs/pit-plan-fuel-estimate.md). Not a `BaseDao`: the key is the car and
 * track names, not a numeric id.
 */
export class FuelSettingsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): FuelSettingsDao {
    return new FuelSettingsDao(db);
  }

  get(carName: string, trackName: string): Promise<FuelSettingsRow | null> {
    return this.db.orm.public.FuelSettings.first({ carName, trackName });
  }

  /** Creates or replaces the setting for this car and track. */
  upsert(
    carName: string,
    trackName: string,
    values: FuelSettings,
    updatedBy: string | null,
  ): Promise<FuelSettingsRow> {
    const fields = {
      fuelPerLap: values.fuelPerLap,
      stopFill: values.stopFill,
      // Left alone when not sent: a page from before this field must not wipe it.
      ...(values.lapTime === undefined ? {} : { lapTime: values.lapTime }),
      updatedBy,
      updatedAt: new Date(),
    };
    return this.db.orm.public.FuelSettings.upsert({
      create: { carName, trackName, ...fields },
      update: fields,
      conflictOn: { carName, trackName },
    });
  }
}
