import type { Application } from 'express';
import { createSchedulePublisher } from './entities/schedules/schedule-publisher.js';
import { ScheduleService } from './entities/schedules/schedule-service.js';

/** The room a schedule's viewers join for `schedule:changed` (Docs/Specs/schedule-undo-live.md §2). */
export const scheduleRoom = (id: number): string => `schedule:${id}`;

/**
 * Attaches the endurance schedules (Docs/Specs/schedule-core.md). They use the shared database client. Each committed
 * change is pushed to the schedule's room; `app.channels` is read when a push is sent, since the WebSockets are set up
 * after the schedules.
 */
export function setupSchedules(app: Application) {
  const publisher = createSchedulePublisher((id, lastGroupId) =>
    app.channels?.publish(scheduleRoom(id), {
      type: 'schedule:changed',
      details: { id, lastGroupId },
    }),
  );
  app.schedules = new ScheduleService(app.dao.schedules, undefined, publisher.notify);
  return app.schedules;
}
