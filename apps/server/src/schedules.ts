import type { Application } from 'express';
import { ScheduleService } from './entities/schedules/schedule-service.js';

/** Attaches the endurance schedules (Docs/Specs/schedule-core.md). They use the shared database client. */
export function setupSchedules(app: Application) {
  app.schedules = new ScheduleService(app.dao.schedules);
  return app.schedules;
}
