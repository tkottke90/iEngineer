import {
  actualsOf,
  NO_ACTUALS,
  type ActualsInput,
  type ActualsStopInput,
  type CorrectionField,
  type CorrectionTarget,
  type ScheduleActuals,
  type ScheduleCorrectionKey,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { ScheduleRow, SchedulesDao } from '../../dao/schedules.dao.js';
import { ScheduleError, toScheduleError } from '../../errors/schedule-error.js';
import { drivingTimeByDriver } from '../car-queries.js';
import type { SessionContext } from '../session-context.js';
import {
  incidentCountsOf,
  lapsOf,
  occupancyOf,
  troublesOf,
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
  schedules: Pick<ScheduleService, 'get' | 'correct'>;
  dao: Pick<SchedulesDao, 'detail' | 'iracingIdsOf' | 'correctionsOf'>;
  /** A live session's context, for the driver and the stop under way. */
  session: (sessionKey: string) => SessionContext | null;
  logger: NamespacedLogger;
  /** Tells the schedule's open pages to fetch its actuals again. */
  notifyActuals?: (id: number) => void;
  now?: () => number;
}

/** A schedule's linked Race session and the team's car in it. */
export interface LinkedRace {
  row: ScheduleRow;
  key: string;
  carIdx: number;
}

/** Closes at `at` whatever was still open then, or ended later: once the race has ended, nothing runs on. */
function closedAt<T extends { endedAt: string | null }>(rows: T[], at: string): T[] {
  return rows.map((r) => (r.endedAt === null || r.endedAt > at ? { ...r, endedAt: at } : r));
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
      const race = await this.raceOf(id);
      if (!race) return NO_ACTUALS;
      const { row, key, carIdx } = race;
      const until = row.raceEndedAt ?? OPEN_END;
      const memberIds = detail.members.map((m) => m.userId);
      const [
        stints,
        occupancy,
        stops,
        tows,
        samples,
        laps,
        accounts,
        corrections,
        incidentCounts,
        troubles,
        completions,
      ] = await Promise.all([
        stintsOf(this.pool, key, carIdx, until),
        occupancyOf(this.pool, key, carIdx, until),
        stopsOf(this.pool, key, carIdx, until),
        towsOf(this.pool, key, carIdx, until),
        sampleTimesOf(this.pool, key, carIdx, until),
        drivingTimeByDriver(this.pool, key, carIdx, row.raceEndedAt ?? new Date(this.#now())),
        this.deps.dao.iracingIdsOf(memberIds),
        this.deps.dao.correctionsOf(id, key),
        incidentCountsOf(this.pool, key, carIdx, until),
        troublesOf(this.pool, key, carIdx, until),
        lapsOf(this.pool, key, carIdx, until),
      ]);
      const names = new Map(detail.members.map((m) => [m.userId, m.name]));
      const members: ActualsInput['members'] = Object.fromEntries(
        [...accounts].map(([iracingId, memberId]) => [
          iracingId,
          { userId: memberId, name: names.get(memberId) ?? 'Someone' },
        ]),
      );
      // After End race the record is frozen (L6): what was open then closes at that moment.
      const ended = row.raceEndedAt?.toISOString() ?? null;
      return actualsOf({
        sessionKey: key,
        stints: ended ? closedAt(stints, ended) : stints,
        occupancy: ended ? closedAt(occupancy, ended) : occupancy,
        stops: ended
          ? stops.map((st) =>
              st.exitedAt === null || st.exitedAt > ended
                ? {
                    ...st,
                    exitedAt: ended,
                    durationS: (Date.parse(ended) - Date.parse(st.enteredAt)) / 1000,
                  }
                : st,
            )
          : stops,
        tows: ended ? closedAt(tows, ended) : tows,
        // Incidents (Docs/Specs/schedule-off-plan.md §1).
        incidentCounts,
        troubles: ended ? closedAt(troubles, ended) : troubles,
        lapCompletions: completions.map((l) => l.completedAt),
        samples,
        lapsByDriver: laps.map((l) => ({
          driverId: l.driverId,
          driverName: l.driverName,
          laps: l.laps,
        })),
        repairThresholdS: row.repairThresholdS,
        members,
        corrections: corrections.rows.map((c) => ({
          target: c.target as CorrectionTarget,
          key: c.targetKey,
          field: c.field as CorrectionField,
          value: c.value,
          by: (c.userId !== null && corrections.names.get(c.userId)) || 'Someone',
          at: c.at.toISOString(),
        })),
        plannedSpotters: Object.fromEntries(
          detail.positions.filter((p) => p.role === 'spotter').map((p) => [p.slotNo, p.userId]),
        ),
        membersById: Object.fromEntries(names),
        // Once the race has ended, nothing live counts.
        live: ended === null ? await this.live(key, carIdx) : null,
        now: ended ?? new Date(this.#now()).toISOString(),
      });
    } catch (err) {
      throw toScheduleError(err);
    }
  }

  /**
   * Sets a correction of the linked Race session's records, or removes it with null (Docs/Specs/schedule-corrections.md
   * §2), and answers the actuals with it applied. Nothing to correct before there is a Race session is `invalid`.
   */
  async correct(
    id: number,
    userId: number,
    c: ScheduleCorrectionKey,
    value: unknown,
    options: { onlyUnanswered?: boolean } = {},
  ): Promise<ScheduleActuals> {
    // A stranger is refused before learning whether there is a race.
    await this.deps.schedules.get(id, userId);
    let race: LinkedRace | null;
    try {
      race = await this.raceOf(id);
    } catch (err) {
      throw toScheduleError(err);
    }
    if (!race) throw new ScheduleError('invalid', 'There is no race to correct yet');
    await this.deps.schedules.correct(id, userId, race.key, c, value, options);
    this.deps.notifyActuals?.(id);
    return this.actualsFor(id, userId);
  }

  /** The linked Race session's key and the team's car in it, or null before there is one. */
  async raceOf(id: number): Promise<LinkedRace | null> {
    const bundle = await this.deps.dao.detail(id);
    if (!bundle) throw new ScheduleError('not_found', 'No such schedule');
    const { row } = bundle;
    if (row.linkState !== 'linked' || row.sessionBase === null || row.carIdx === null) {
      return null;
    }
    const key = await raceSessionOf(this.pool, row.sessionBase);
    return key === null ? null : { row, key, carIdx: row.carIdx };
  }

  /** While the Race session is live: who is in the car, and the stop under way with its repair time. */
  private async live(key: string, carIdx: number): Promise<ActualsInput['live']> {
    const context = this.deps.session(key);
    if (!context || context.key !== key) return null;
    const driverId = context.pipeline.cars.occupantId(carIdx);
    const strategy = context.pipeline.analysisOf(carIdx)?.strategy;
    // The stop recorded last reaches the database through the persistence queue; until then it comes from here, so a
    // pit exit never leaves the car with no stop for a fetch (Docs/Specs/schedule-repair-stop-live.md §2).
    const last = strategy?.lastPitStop() ?? null;
    const lastStop: ActualsStopInput | null = last && {
      lap: last.lap,
      enteredAt: new Date(last.enteredAt).toISOString(),
      exitedAt: new Date(last.exitedAt).toISOString(),
      durationS: last.durationS,
      repairLeftS: last.repairLeftAtEntry,
      optRepairLeftS: last.optRepairLeftAtEntry,
    };
    if (!context.race.getSnapshot().field[carIdx]?.onPitRoad) {
      return { driverId, inPit: null, lastStop };
    }
    // The client's own entry time first: it is what the finished record will carry, on the same clock, so the stop
    // keeps one identity. The pit event's is the server's clock.
    const own = strategy?.openPit()?.enteredAt;
    const enteredAt = own
      ? new Date(own).toISOString()
      : ((await openPitEntryOf(this.pool, key, carIdx)) ?? new Date(this.#now()).toISOString());
    // The strategy snapshot is not cheap: read only while the car is on pit road.
    const pit = strategy?.snapshot(this.#now()).pit;
    // While the game is not reporting the repair time (the driver is out of the car), the held time counted down from the
    // last reading stands in for it (Docs/Specs/hold-repair-time.md). It never raises the peak that classes the stop.
    const held = pit?.heldRepair ?? null;
    return {
      driverId,
      inPit: {
        enteredAt,
        repairLeftS: held?.leftS ?? pit?.service.repairLeft ?? null,
        repairPeakS: strategy?.openPit()?.repairLeft ?? null,
        ...(held ? { repairEstimated: true } : {}),
      },
      lastStop,
    };
  }

  /** Runs a read on this service's pool, so the forecast (Docs/Specs/schedule-forecast.md §2) never starves the writer. */
  read<T>(fn: (pool: Pool) => Promise<T>): Promise<T> {
    return fn(this.pool);
  }

  async stop(): Promise<void> {
    await this.pool.end();
  }
}
