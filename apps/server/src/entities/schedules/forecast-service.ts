import { forecastOf, type ForecastInput, type ScheduleForecast } from '@iracing-engineer/types';
import { toScheduleError } from '../../errors/schedule-error.js';
import { lapsOf, raceTimesOf } from './actuals-queries.js';
import type { ScheduleActualsService } from './actuals-service.js';
import type { ScheduleService } from './schedule-service.js';

export interface ScheduleForecastDeps {
  schedules: Pick<ScheduleService, 'get'>;
  actuals: Pick<ScheduleActualsService, 'actualsFor' | 'raceOf' | 'read'>;
  now?: () => number;
}

/** Far enough ahead to stand for "no end": before End race every lap counts. */
const OPEN_END = new Date(8.64e15);
const MINUTE_MS = 60_000;

/**
 * A schedule's forecast (Docs/Specs/schedule-forecast.md §2): read on request, on the actuals' pool, from the actuals
 * (corrections and the End race freeze included), the Race session's laps and its planned end, and worked out by
 * `forecastOf`. Before a link or a Race session it is the plan's own.
 */
export class ScheduleForecastService {
  readonly #now: () => number;

  constructor(private readonly deps: ScheduleForecastDeps) {
    this.#now = deps.now ?? Date.now;
  }

  async forecastFor(id: number, userId: number): Promise<ScheduleForecast> {
    // Members only: `get` refuses anyone else as it does for the schedule itself.
    const detail = await this.deps.schedules.get(id, userId);
    try {
      const input: ForecastInput = {
        settings: detail,
        members: detail.members.map((m) => ({
          userId: m.userId,
          name: m.name,
          availability: m.availability,
          fairShareOptOut: m.fairShareOptOut,
        })),
        positions: detail.positions,
        actuals: null,
        laps: [],
        race: null,
        ended: false,
        now: new Date(this.#now()).toISOString(),
      };
      const linked = await this.deps.actuals.raceOf(id);
      if (!linked) return forecastOf(input);
      const { row, key, carIdx } = linked;
      const [actuals, laps, times] = await Promise.all([
        this.deps.actuals.actualsFor(id, userId),
        this.deps.actuals.read((pool) => lapsOf(pool, key, carIdx, row.raceEndedAt ?? OPEN_END)),
        this.deps.actuals.read((pool) => raceTimesOf(pool, key)),
      ]);
      if (!times) return forecastOf(input);
      // The race end is fixed (A9): the session's own, else the plan's, else the session's start plus the duration.
      const duration = (detail.durationMin ?? 0) * MINUTE_MS;
      const planEnd =
        detail.startsAt === null
          ? Date.parse(times.startedAt) + duration
          : Date.parse(detail.startsAt) + duration;
      const forecast = forecastOf({
        ...input,
        actuals,
        laps,
        race: {
          startedAt: times.startedAt,
          endAt: times.plannedEndAt ?? new Date(planEnd).toISOString(),
          endSource: times.plannedEndAt === null ? 'plan' : 'session',
        },
        ended: row.raceEndedAt !== null,
        // After End race the record is frozen: the forecast reads it at that moment.
        now: row.raceEndedAt?.toISOString() ?? input.now,
      });
      // Since when it is off plan, as the watcher recorded it (Docs/Specs/schedule-off-plan.md §3), while it agrees.
      if (forecast.plan.state === 'off' && row.planState === 'off' && row.offPlanSince) {
        forecast.plan.since = row.offPlanSince.toISOString();
      }
      return forecast;
    } catch (err) {
      throw toScheduleError(err);
    }
  }
}
