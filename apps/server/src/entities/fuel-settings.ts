import type { FuelSettings } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { FuelSettingsDao } from '../dao/fuel-settings.dao.js';
import { HTTPError } from '../errors/http.js';
import { isSchemaNotReady } from '../utils/sql-errors.utils.js';

export type FuelSettingsErrorCode = 'invalid' | 'no_session' | 'unavailable' | 'schema_outdated';

const STATUS: Record<FuelSettingsErrorCode, number> = {
  invalid: 400,
  no_session: 409,
  unavailable: 503,
  schema_outdated: 503,
};

/** An HTTPError whose status follows its code; its message reaches the client even on a 503. */
export class FuelSettingsError extends HTTPError {
  override readonly expose = true;
  constructor(
    readonly code: FuelSettingsErrorCode,
    message: string,
  ) {
    super(message, STATUS[code]);
    this.name = 'FuelSettingsError';
    this.metadata = { code };
  }
}

export type FuelSettingsListener = (
  carName: string,
  trackName: string,
  settings: FuelSettings,
) => void;

const toSettings = (row: FuelSettings): FuelSettings => ({
  fuelPerLap: row.fuelPerLap,
  stopFill: row.stopFill,
  ...(row.lapTime === null || row.lapTime === undefined ? {} : { lapTime: row.lapTime }),
});

const keyOf = (carName: string, trackName: string) => `${carName}\u0000${trackName}`;

/**
 * Fuel settings per car and track, cached in memory so the strategy never waits on PostgreSQL (the live-path
 * invariant). Writes go to PostgreSQL first and update the cache only after they commit; while PostgreSQL is down
 * reads keep the cached value and writes fail with `unavailable`.
 */
export class FuelSettingsStore {
  readonly #cache = new Map<string, FuelSettings>();
  readonly #listeners = new Set<FuelSettingsListener>();

  constructor(
    private readonly dao: Pick<FuelSettingsDao, 'get' | 'upsert'>,
    private readonly logger: NamespacedLogger,
  ) {}

  /** The cached setting, or null when none is known. */
  get(carName: string, trackName: string): FuelSettings | null {
    return this.#cache.get(keyOf(carName, trackName)) ?? null;
  }

  /** Reads the setting from PostgreSQL into the cache. A failure is logged and the cached value returned. */
  async load(carName: string, trackName: string): Promise<FuelSettings | null> {
    try {
      const row = await this.dao.get(carName, trackName);
      if (!row) {
        this.#cache.delete(keyOf(carName, trackName));
        return null;
      }
      const settings = toSettings(row);
      this.#cache.set(keyOf(carName, trackName), settings);
      return settings;
    } catch (error) {
      const reason = isSchemaNotReady(error)
        ? 'the database schema is behind'
        : 'the database failed';
      this.logger.warn(`Fuel settings could not be read: ${reason}`, {
        carName,
        trackName,
        error: String(error),
      });
      return this.get(carName, trackName);
    }
  }

  /** Saves the setting: PostgreSQL first, then the cache, then the listeners. */
  async save(
    carName: string,
    trackName: string,
    values: FuelSettings,
    updatedBy: string | null,
  ): Promise<FuelSettings> {
    let saved: FuelSettings;
    try {
      const row = await this.dao.upsert(carName, trackName, values, updatedBy);
      saved = toSettings(row);
    } catch (error) {
      // A missing table or column: the server started while PostgreSQL was down, so the migration gate could not run.
      if (isSchemaNotReady(error)) {
        this.logger.warn('Fuel settings could not be saved: the database schema is behind', {
          carName,
          trackName,
          error: String(error),
        });
        throw new FuelSettingsError(
          'schema_outdated',
          'Fuel settings could not be saved: the database needs a migration; restart the server to apply it',
        );
      }
      this.logger.warn('Fuel settings could not be saved', {
        carName,
        trackName,
        error: String(error),
      });
      throw new FuelSettingsError(
        'unavailable',
        'Fuel settings could not be saved: the database is unavailable',
      );
    }
    this.#cache.set(keyOf(carName, trackName), saved);
    for (const listener of this.#listeners) {
      try {
        listener(carName, trackName, saved);
      } catch (error) {
        this.logger.error('A fuel settings listener failed', { error: String(error) });
      }
    }
    return saved;
  }

  /** Calls `listener` after each save; returns the unsubscribe. */
  onChange(listener: FuelSettingsListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
