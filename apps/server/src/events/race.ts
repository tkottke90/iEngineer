import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { notBound } from '../entities/live-gate.js';
import { RACE_CHANNEL } from '../race.js';

/**
 * `race:subscribe` (signed-in only) joins the race feed and replies with the current race state, so a client needs no
 * separate first load; `race:unsubscribe` leaves it. Updates arrive as `race:update`.
 */
export function createRaceEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('subscribe', async function (req) {
    const user = await req.user();
    if (!user) {
      return { type: 'system:error:unauthorized', message: 'Sign in to see the race' };
    }
    // Only admins and members on the live player car (Docs/Specs/session-bindings.md §5).
    if (!(await app.liveGate.canWatch(user))) return notBound('race');

    app.liveGate.track(user, this);
    app.channels.subscribe(RACE_CHANNEL, this);
    return { details: { ...app.race.getSnapshot() } };
  });

  router.use('unsubscribe', function () {
    app.channels.unsubscribe(RACE_CHANNEL, this);
  });

  return router;
}
