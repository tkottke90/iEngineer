import type { ScheduleForecast } from '@iracing-engineer/types';
import type { AlertSlot, AlertSource } from '../../utils/schedule-alerts.utils.js';
import type { SessionContext } from '../session-context.js';
import type { LinkedRace } from './actuals-service.js';
import type { ScheduleForecastService } from './forecast-service.js';

/** With no telemetry for this long, the forecast is no longer to be believed. */
export const STALE_MS = 120_000;
const MINUTE_MS = 60_000;

/** The slot times of the last forecast made while the car ran normally (`schedules.alert_times`). */
export interface HeldTimes {
  /** The Race session they are of: another link or race starts with none. */
  key: string;
  at: string;
  /** When a timed repair said the car would be back. Kept, as the game stops saying once the car goes quiet. */
  backAt?: string;
  slots: { slotNo: number; start: string; end: string }[];
}

export interface ScheduleTimes {
  source: AlertSource;
  slots: AlertSlot[];
  lapMs: number | null;
  /** The car's laps to its next stop; only while it runs. */
  stopInLaps: number | null;
  inPits: boolean;
  /** When the held times date from, if they are held for want of telemetry. */
  staleSince: Date | null;
  /** When the held times date from, for whatever reason they are held. */
  heldSince: Date | null;
  /** The forecast they were read from: its drift and fair share (Docs/Specs/discord-plan-alerts.md §2). */
  forecast: ScheduleForecast;
}

export interface AlertTimesDeps {
  forecast: Pick<ScheduleForecastService, 'forecastFor'>;
  /** The linked Race session and car, or null before there is one. */
  race: (id: number) => Promise<LinkedRace | null>;
  session: (key: string) => SessionContext | undefined;
  save: (id: number, times: HeldTimes) => Promise<void>;
}

/** What the forecast cannot be trusted to say (Docs/Specs/discord-schedule-alerts.md §3): which times alerts follow. */
export class AlertTimes {
  constructor(private readonly deps: AlertTimesDeps) {}

  async timesFor(
    schedule: { id: number; ownerId: number; stintMin: number | null; alertTimes: unknown },
    now: number,
  ): Promise<ScheduleTimes> {
    const { id } = schedule;
    // The owner is always a member: the forecast reads as them.
    const forecast = await this.deps.forecast.forecastFor(id, schedule.ownerId);
    const linked = forecast.basis === 'race' ? await this.deps.race(id) : null;
    const lapMs = forecast.lapTime.workingMs;
    const idle = { stopInLaps: null, inPits: false, staleSince: null, heldSince: null, forecast };
    if (!linked) return { source: 'plan', slots: slotsOf(forecast), lapMs, ...idle };

    const context = this.deps.session(linked.key);
    const fresh = context?.key === linked.key && now - context.lastEntryAt < STALE_MS;
    const car = fresh ? context.race.getSnapshot().field[linked.carIdx] : undefined;
    const strategy = fresh ? context.pipeline.analysisOf(linked.carIdx)?.strategy : undefined;
    const pit = strategy?.snapshot(now).pit;
    const running =
      car !== undefined && !car.onPitRoad && !['out', 'towing', 'stopped'].includes(car.status);

    if (running) {
      const slots = slotsOf(forecast);
      await this.deps.save(id, {
        key: linked.key,
        at: new Date(now).toISOString(),
        slots: slots.map((s) => ({
          slotNo: s.slotNo,
          start: new Date(s.start).toISOString(),
          end: new Date(s.end).toISOString(),
        })),
      });
      return {
        source: 'live',
        slots,
        lapMs,
        stopInLaps: pit?.nextStop?.lapsToGo ?? null,
        inPits: false,
        staleSince: null,
        heldSince: null,
        forecast,
      };
    }

    const inPits = car?.onPitRoad ?? false;
    const saved = schedule.alertTimes as HeldTimes | null;
    const held = saved?.key === linked.key ? saved : null;
    // A car that has not yet run leaves nothing to hold: the plan's times, not a forecast sliding with the clock.
    if (!held) {
      const slots = planned(forecast, schedule.stintMin);
      return { source: 'plan', slots, lapMs, ...idle, inPits };
    }
    const heldAt = Date.parse(held.at);
    // A repair the game has timed delays everything after it by all the time lost since the car last ran.
    const repairS = pit?.heldRepair?.leftS ?? pit?.service.repairLeft ?? 0;
    const known = held.backAt ? Date.parse(held.backAt) : 0;
    const backAt = repairS > 0 ? Math.max(known, now + repairS * 1000) : known;
    // Written only when it moves by more than a check's jitter.
    if (backAt - known > 10_000) {
      await this.deps.save(id, { ...held, backAt: new Date(backAt).toISOString() });
    }
    const lost = backAt > 0 ? backAt - heldAt : 0;
    const times = new Map(held.slots.map((s) => [s.slotNo, s]));
    const later = (ms: number) => (ms > heldAt ? ms + lost : ms);
    const slots = slotsOf(forecast).map((slot) => {
      const was = times.get(slot.slotNo);
      return was
        ? { ...slot, start: later(Date.parse(was.start)), end: later(Date.parse(was.end)) }
        : slot;
    });
    return {
      source: 'held',
      slots,
      lapMs,
      stopInLaps: null,
      inPits,
      staleSince: fresh ? null : new Date(heldAt),
      heldSince: new Date(heldAt),
      forecast,
    };
  }
}

/** The forecast's slots as alerts read them: a dropped slot is nobody's turn, an added one has no driver yet. */
function slotsOf(forecast: ScheduleForecast): AlertSlot[] {
  return forecast.slots.flatMap((s) =>
    s.state === 'dropped'
      ? []
      : [
          {
            slotNo: s.slotNo,
            state: s.state === 'added' ? ('ahead' as const) : s.state,
            driverId: s.driverId,
            start: Date.parse(s.start),
            end: Date.parse(s.end),
          },
        ],
  );
}

/** The same slots at their planned times; one the plan never had keeps the forecast's. */
function planned(forecast: ScheduleForecast, stintMin: number | null): AlertSlot[] {
  const at = new Map(forecast.slots.map((s) => [s.slotNo, s.plannedStart]));
  return slotsOf(forecast).map((slot) => {
    const plannedStart = at.get(slot.slotNo);
    if (!plannedStart) return slot;
    const start = Date.parse(plannedStart);
    return { ...slot, start, end: start + (stintMin ?? 0) * MINUTE_MS };
  });
}
