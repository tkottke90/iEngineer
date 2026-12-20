import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { ScheduleActualsService } from './entities/schedules/actuals-service.js';
import { ScheduleForecastService } from './entities/schedules/forecast-service.js';
import { ScheduleOffPlan } from './entities/schedules/off-plan-watcher.js';
import { createSchedulePublisher } from './entities/schedules/schedule-publisher.js';
import { scheduleRoom } from './schedules.js';
import type { PersistRecord } from './types/persist-records.js';
import { baseOfKey } from './utils/schedule-link.utils.js';
import { DatabaseConfigSchema } from './types/config.js';

/** How often written records may refetch a schedule's actuals: a race writes something every second. */
const ACTUALS_PUSH_MS = 5_000;
/** Race events that change the actuals at once: a stop starting or ending, a tow. */
const PROMPT_EVENTS = /:(pit_entry|pit_exit|status_change|tow)$/;

/** The session and car a persisted record is about, when it can change a schedule's actuals. */
function carOf(r: PersistRecord): { sessionKey: string; carIdx: number } | null {
  switch (r.kind) {
    case 'lap':
    case 'pit_stop':
      return { sessionKey: r.record.sessionKey, carIdx: r.record.carIdx };
    case 'stint':
    case 'occupancy':
      return { sessionKey: r.sessionKey, carIdx: r.carIdx };
    case 'car_sample':
      return { sessionKey: r.sample.sessionKey, carIdx: r.sample.carIdx };
    default:
      return null;
  }
}

/**
 * Attaches a schedule's actuals (Docs/Specs/schedule-actuals.md §2): the read service on its own pool, and the push
 * (`schedule:update { id, kind: 'actuals' }`) that tells a schedule's open pages to fetch them again. Written records
 * for a linked Race session's car push at most every 5 s; a stop, a tow or a correction pushes at once. The push carries no data: the page fetches.
 */
export function setupScheduleActuals(app: Application) {
  // `schedule:update`, a push the browser's socket routes to the schedule's listeners; `kind` tells it apart from
  // `schedule:changed`, which carries the plan's newest change group.
  const update = (id: number, kind: 'actuals' | 'plan') =>
    app.channels?.publish(scheduleRoom(id), { type: 'schedule:update', details: { id, kind } });
  // New actuals may change the plan state (Docs/Specs/schedule-off-plan.md §3), so each push re-evaluates it.
  const send = (id: number) => {
    update(id, 'actuals');
    void app.scheduleOffPlan?.evaluate(id);
  };
  const database = app.config.getSection('database', DatabaseConfigSchema);
  app.scheduleActuals = new ScheduleActualsService(connectionUrl(database), {
    schedules: app.schedules,
    dao: app.dao.schedules,
    session: (key) => app.sessions.get(key),
    logger: app.logger.createChildLogger('schedule-actuals'),
    // A correction (Docs/Specs/schedule-corrections.md §2) changes the actuals at once.
    notifyActuals: send,
  });
  // The forecast (Docs/Specs/schedule-forecast.md §2) reads on the same pool and changes when the actuals do, so pages
  // fetch it again on the same push.
  app.scheduleForecast = new ScheduleForecastService({
    schedules: app.schedules,
    actuals: app.scheduleActuals,
  });
  app.scheduleOffPlan = new ScheduleOffPlan({
    forecast: app.scheduleForecast,
    schedules: app.schedules,
    links: app.scheduleLinks,
    logger: app.logger.createChildLogger('schedule-off-plan'),
  });
  app.scheduleOffPlan.onTransition((t) => update(t.id, 'plan'));
  app.scheduleOffPlan.onLocked((id) => update(id, 'plan'));
  const throttled = createSchedulePublisher((id) => send(id), ACTUALS_PUSH_MS);
  /** The schedules whose Race session and car these are. */
  const schedulesFor = (sessionKey: string, carIdx: number | null): number[] => {
    if (carIdx === null) return [];
    if (app.sessions.get(sessionKey)?.telemetry.sessionInfo?.session_type !== 'Race') return [];
    return app.scheduleLinks
      .linkedOn(baseOfKey(sessionKey))
      .filter((s) => s.carIdx === carIdx)
      .map((s) => s.id);
  };

  app.persistence.onWritten((batch) => {
    const seen = new Set<string>();
    for (const r of batch) {
      const car = carOf(r);
      if (!car || seen.has(`${car.sessionKey}|${car.carIdx}`)) continue;
      seen.add(`${car.sessionKey}|${car.carIdx}`);
      for (const id of schedulesFor(car.sessionKey, car.carIdx)) throttled.notify(id, null);
    }
  });
  app.raceEvents.onPublish((event) => {
    if (!PROMPT_EVENTS.test(event.type)) return;
    for (const id of schedulesFor(event.sessionId, event.carIdx ?? null)) send(id);
  });
  return app.scheduleActuals;
}
