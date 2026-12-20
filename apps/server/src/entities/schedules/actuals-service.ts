import {
  actualsOf,
  NO_ACTUALS,
  type ActualsInput,
  type ScheduleActuals,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { SchedulesDao } from '../../dao/schedules.dao.js';
import { ScheduleError, toScheduleError } from '../../errors/schedule-error.js';
import { drivingTimeByDriver } from '../car-queries.js';
import type { SessionContext } from '../session-context.js';
import {
  occupancyOf,
  openPitEntryOf,
  raceSessionOf,
  sampleTimesOf,
  stintsOf,
  stopsOf,
  towsOf,
} from './actuals-queries.js';
import type { ScheduleService } from './schedule-service.js';

export type PoolFactory = (config: PoolConfig) => Pool;

export interface ScheduleActualsDeps {
  schedules: Pick<ScheduleService, 'get'>;
  dao: Pick<SchedulesDao, 'detail' | 'iracingIdsOf'>;
  /** A live session's context, for the driver and the stop under way. */
  session: (sessionKey: string) => SessionContext | null;
  logger: NamespacedLogger;
  now?: () => number;
}

/** Far enough ahead to stand for "no end": before End race every record counts. */
const OPEN_END = new Date(8.64e15);

/**
 * A schedule's actuals (Docs/Specs/schedule-actuals.md §2): read on request from the linked Race session's records for
 * the team's car, on a pool of its own (two connections, 3 s statement timeout) so it never starves the writer, and
 * worked out by `actualsOf`. A database outage becomes `unavailable`.
 */
export class ScheduleActualsService {
  private readonly pool: Pool;
  readonly #now: () => number;

  constructor(
    connectionString: string,
    private readonly deps: ScheduleActualsDeps,
    factory: PoolFactory = (config) => new pg.Pool(config),
  ) {
    this.#now = deps.now ?? Date.now;
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    this.pool.on('error', (err) =>
      deps.logger.warn('Schedule actuals pool error', { error: String(err) }),
    );
  }

  async actualsFor(id: number, userId: number): Promise<ScheduleActuals> {
    // Members only: `get` refuses anyone else as it does for the schedule itself.
    const detail = await this.deps.schedules.get(id, userId);
    try {
      const bundle = await this.deps.dao.detail(id);
      if (!bundle) throw new ScheduleError('not_found', 'No such schedule');
      const { row } = bundle;
      if (row.linkState !== 'linked' || row.sessionBase === null || row.carIdx === null) {
        return NO_ACTUALS;
      }
      const key = await raceSessionOf(this.pool, row.sessionBase);
      if (key === null) return NO_ACTUALS;
      const carIdx = row.carIdx;
      const until = row.raceEndedAt ?? OPEN_END;
      const memberIds = detail.members.map((m) => m.userId);
      const [stints, occupancy, stops, tows, samples, laps, accounts] = await Promise.all([
        stintsOf(this.pool, key, carIdx, until),
        occupancyOf(this.pool, key, carIdx, until),
        stopsOf(this.pool, key, carIdx, until),
        towsOf(this.pool, key, carIdx, until),
        sampleTimesOf(this.pool, key, carIdx, until),
        drivingTimeByDriver(this.pool, key, carIdx, row.raceEndedAt ?? new Date(this.#now())),
        this.deps.dao.iracingIdsOf(memberIds),
      ]);
      const names = new Map(detail.members.map((m) => [m.userId, m.name]));
      const members: ActualsInput['members'] = Object.fromEntries(
        [...accounts].map(([iracingId, memberId]) => [
          iracingId,
          { userId: memberId, name: names.get(memberId) ?? 'Someone' },
        ]),
      );
      return actualsOf({
        sessionKey: key,
        stints,
        occupancy,
        stops,
        tows,
        samples,
        lapsByDriver: laps.map((l) => ({
          driverId: l.driverId,
          driverName: l.driverName,
          laps: l.laps,
        })),
        repairThresholdS: row.repairThresholdS,
        members,
        // Once the race has ended, nothing live counts.
        live: row.raceEndedAt === null ? await this.live(key, carIdx) : null,
        now: new Date(this.#now()).toISOString(),
      });
    } catch (err) {
      throw toScheduleError(err);
    }
  }

  /** While the Race session is live: who is in the car, and the stop under way with its repair time. */
  private async live(key: string, carIdx: number): Promise<ActualsInput['live']> {
    const context = this.deps.session(key);
    if (!context || context.key !== key) return null;
    const driverId = context.pipeline.cars.occupantId(carIdx);
    if (!context.race.getSnapshot().field[carIdx]?.onPitRoad) return { driverId, inPit: null };
    const enteredAt =
      (await openPitEntryOf(this.pool, key, carIdx)) ?? new Date(this.#now()).toISOString();
    // The strategy snapshot is not cheap: read only while the car is on pit road.
    const service = context.pipeline.analysisOf(carIdx)?.strategy.snapshot().pit.service;
    return { driverId, inPit: { enteredAt, repairLeftS: service?.repairLeft ?? null } };
  }

  async stop(): Promise<void> {
    await this.pool.end();
  }
}
