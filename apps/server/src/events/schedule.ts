import type { Application } from 'express';
import { treeifyError, z } from 'zod';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { isScheduleError } from '../errors/schedule-error.js';
import { scheduleRoom } from '../schedules.js';

const DetailsSchema = z.object({ id: z.number().int().min(1) });

/**
 * `schedule:subscribe { id }` (Docs/Specs/schedule-undo-live.md §2): a member joins the schedule's room and is told its
 * newest change group; `schedule:changed` pushes follow every committed change. A stranger, or a schedule that does not
 * exist, gets `system:error:not_found` (never `unauthorized`, which signs the client out). `schedule:unsubscribe` leaves.
 * The pushes carry no data: what a viewer sees always comes from the access-checked routes.
 */
export function createScheduleEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('subscribe', async function (req) {
    const user = await req.user();
    if (!user)
      return { type: 'system:error:unauthorized', message: 'Sign in to follow a schedule' };
    const details = DetailsSchema.safeParse(req.payload.details);
    if (!details.success) {
      return {
        type: 'system:error:invalid-message',
        message: 'schedule:subscribe needs { id }',
        details: treeifyError(details.error),
      };
    }
    const { id } = details.data;
    try {
      const schedule = await app.schedules.get(id, user.id);
      app.channels.subscribe(scheduleRoom(id), this);
      return { details: { id, lastGroupId: schedule.lastGroupId } };
    } catch (err) {
      // Only "no such schedule" is an answer here; an outage is the router's error to report.
      if (!isScheduleError(err) || err.code !== 'not_found') throw err;
      return {
        type: 'system:error:not_found',
        message: err.message,
        details: { channel: 'schedule', id },
      };
    }
  });

  router.use('unsubscribe', function (req) {
    const details = DetailsSchema.safeParse(req.payload.details);
    if (details.success) app.channels.unsubscribe(scheduleRoom(details.data.id), this);
  });

  return router;
}
