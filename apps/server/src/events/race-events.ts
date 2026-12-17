import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { notBound } from '../entities/live-gate.js';
import { RACE_EVENTS_CHANNEL } from '../race-events.js';

/** How many of the newest events the subscribe reply carries: the Redis ring's length. */
const RECENT = 100;

/**
 * `events:subscribe` (signed-in only) joins the race event feed and replies with the current session's last 100
 * events, newest first; `events:unsubscribe` leaves it. New events arrive as `events:new`.
 */
export function createRaceEventsEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('subscribe', async function (req) {
    const user = await req.user();
    if (!user) {
      return { type: 'system:error:unauthorized', message: 'Sign in to see race events' };
    }
    // Only admins and members on the live player car (Docs/Specs/session-bindings.md §5).
    if (!(await app.liveGate.canWatch(user))) return notBound('events');

    app.liveGate.track(user, this);
    app.channels.subscribe(RACE_EVENTS_CHANNEL, this);
    const sessionId = app.race.getSnapshot().session?.sessionId ?? null;
    const events = sessionId ? await app.raceEvents.recent(sessionId, RECENT) : [];
    return { details: { sessionId, events } };
  });

  router.use('unsubscribe', function () {
    app.channels.unsubscribe(RACE_EVENTS_CHANNEL, this);
  });

  return router;
}
