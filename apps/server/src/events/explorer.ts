import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { EXPLORER_CHANNEL } from '../explorer.js';

/**
 * `explorer:subscribe` (signed-in only) joins the feed; after each rebuild of the live session the server pushes
 * `explorer:changed`, and the client fetches its own slice from `GET /api/v1/explorer`. `explorer:unsubscribe` leaves.
 */
export function createExplorerEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('subscribe', async function (req) {
    if (!(await req.user())) {
      return { type: 'system:error:unauthorized', message: 'Sign in to see the explorer' };
    }

    app.channels.subscribe(EXPLORER_CHANNEL, this);
    return { details: { liveSessionKey: app.telemetry.sessionKey } };
  });

  router.use('unsubscribe', function () {
    app.channels.unsubscribe(EXPLORER_CHANNEL, this);
  });

  return router;
}
