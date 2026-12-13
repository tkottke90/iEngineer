import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { currentDashboard, DASHBOARD_CHANNEL } from '../dashboard.js';

/**
 * `dashboard:subscribe` (signed-in only) joins the feed and replies with the current snapshot, so a client needs no
 * separate first load; `dashboard:unsubscribe` leaves it. Updates arrive as `dashboard:update`.
 */
export function createDashboardEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('subscribe', async function (req) {
    if (!(await req.user())) {
      return { type: 'system:error:unauthorized', message: 'Sign in to see the dashboard' };
    }

    app.channels.subscribe(DASHBOARD_CHANNEL, this);
    return { details: { ...currentDashboard(app) } };
  });

  router.use('unsubscribe', function () {
    app.channels.unsubscribe(DASHBOARD_CHANNEL, this);
  });

  return router;
}
