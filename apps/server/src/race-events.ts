import type { Application } from 'express';
import type { RaceEvent } from '@iracing-engineer/types';
import { eventVisible, playerCarOf, roomOf, type View } from './utils/live-view.utils.js';

/** How many of the newest events a subscribe reply or reset carries: the Redis ring's length. */
export const RECENT_EVENTS = 100;

/** The live session's newest events a view may see, newest first (`hero:*` only for the player car). */
export async function recentEvents(
  app: Application,
  view: View,
  count = RECENT_EVENTS
): Promise<{ sessionId: string | null; events: RaceEvent[] }> {
  const race = app.race.getSnapshot();
  const sessionId = race.session?.sessionId ?? null;
  if (!sessionId) return { sessionId, events: [] };
  const player = playerCarOf(app.telemetry.sessionInfo, race);
  const events = await app.raceEvents.recent(sessionId, count);
  return { sessionId, events: events.filter((e) => eventVisible(e, view, player)) };
}

/**
 * Pushes each published race event as `events:new` to every `events` room of its session whose view may see it.
 * Needs `app.raceEvents`, `app.channels` and `app.liveViewers`. Returns the remover.
 */
export function setupRaceEventsFeed(app: Application): () => void {
  return app.raceEvents.onPublish((event) => {
    const player = playerCarOf(app.telemetry.sessionInfo, app.race.getSnapshot());
    for (const view of app.liveViewers.activeViews('events')) {
      if (view.sessionKey !== event.sessionId || !eventVisible(event, view, player)) continue;
      app.channels.publish(roomOf('events', view), { type: 'events:new', details: { ...event } });
    }
  });
}
