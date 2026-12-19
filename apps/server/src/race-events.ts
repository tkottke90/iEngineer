import type { Application } from 'express';
import type { RaceEvent } from '@iracing-engineer/types';
import { contextOf } from './sessions.js';
import { eventVisible, roomOf, type View } from './utils/live-view.utils.js';

/** How many of the newest events a subscribe reply or reset carries: the Redis ring's length. */
export const RECENT_EVENTS = 100;

/** The live session's newest events a view may see, newest first (`hero:*` only for their own car's view). */
export async function recentEvents(
  app: Application,
  view: View,
  count = RECENT_EVENTS,
): Promise<{ sessionId: string | null; events: RaceEvent[] }> {
  const context = contextOf(app, view);
  const sessionId = context?.race.getSnapshot().session?.sessionId ?? null;
  if (!context || !sessionId) return { sessionId, events: [] };
  const player = context.playerCar();
  const events = await app.raceEvents.recent(sessionId, count);
  return { sessionId, events: events.filter((e) => eventVisible(e, view, player)) };
}

/**
 * Pushes each published race event as `events:new` to every `events` room of its session whose view may see it.
 * Needs `app.raceEvents`, `app.channels` and `app.liveViewers`. Returns the remover.
 */
export function setupRaceEventsFeed(app: Application): () => void {
  return app.raceEvents.onPublish((event) => {
    // A race event's session id is its session key.
    const player = app.sessions.get(event.sessionId)?.playerCar() ?? null;
    for (const view of app.liveViewers.activeViews('events')) {
      if (view.sessionKey !== event.sessionId || !eventVisible(event, view, player)) continue;
      app.channels.publish(roomOf('events', view), { type: 'events:new', details: { ...event } });
    }
  });
}
