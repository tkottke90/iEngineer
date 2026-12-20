import type { Application } from 'express';
import { treeifyError, z } from 'zod';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { notBound } from '../entities/live-viewers.js';
import { liveSnapshot } from '../live-viewers.js';
import type { LiveFeed } from '../utils/live-view.utils.js';

const SIGN_IN: Record<LiveFeed, string> = {
  dashboard: 'Sign in to see the dashboard',
  race: 'Sign in to see the race',
  events: 'Sign in to see race events',
  explore: 'Sign in to see live results',
};

/**
 * `<feed>:subscribe` (signed-in only) puts the socket in its view's room and replies with the view's snapshot, so a
 * client needs no separate first load (Docs/Specs/live-views.md). A socket with no view is parked: it gets
 * `system:error:not_bound`, stays subscribed, and is sent `live:scope` and `<feed>:reset` once it has a view.
 * `<feed>:unsubscribe` leaves. Pushes arrive as `<feed>:update`, `events:new` or `explore:changed`.
 */
export function createLiveFeedEvents(app: Application, feed: LiveFeed): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('subscribe', async function (req) {
    const user = await req.user();
    if (!user) return { type: 'system:error:unauthorized', message: SIGN_IN[feed] };

    const view = await app.liveViewers.join(user, this, feed);
    if (!view) return notBound(feed);
    return { details: await liveSnapshot(app, feed, view) };
  });

  router.use('unsubscribe', function () {
    app.liveViewers.leave(this, feed);
  });

  return router;
}

const SelectDetailsSchema = z.object({ carIdx: z.number().int().min(0) });
const ScheduleDetailsSchema = z.object({ scheduleId: z.number().int().min(1) });

/** `live:select { carIdx }`: an admin picks the car their socket views; the new view arrives as `live:scope`. */
export function createLiveEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('select', async function (req) {
    const user = await req.user();
    if (!user) return { type: 'system:error:unauthorized', message: 'Sign in to pick a car' };

    const details = SelectDetailsSchema.safeParse(req.payload.details);
    if (!details.success) {
      return {
        type: 'system:error:invalid-message',
        message: 'live:select needs { carIdx }',
        details: treeifyError(details.error),
      };
    }
    return (
      (await app.liveViewers.select(user, this, details.data.carIdx)) ?? {
        details: { carIdx: details.data.carIdx },
      }
    );
  });

  // Which Live schedule the socket shows (L7, Docs/Specs/schedule-session-link.md §3).
  router.use('schedule', async function (req) {
    const user = await req.user();
    if (!user) return { type: 'system:error:unauthorized', message: 'Sign in to pick a schedule' };

    const details = ScheduleDetailsSchema.safeParse(req.payload.details);
    if (!details.success) {
      return {
        type: 'system:error:invalid-message',
        message: 'live:schedule needs { scheduleId }',
        details: treeifyError(details.error),
      };
    }
    return (
      (await app.liveViewers.pickSchedule(user, this, details.data.scheduleId)) ?? {
        details: { scheduleId: details.data.scheduleId },
      }
    );
  });

  return router;
}
