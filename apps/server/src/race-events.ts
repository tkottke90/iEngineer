import type { Application } from 'express';

export const RACE_EVENTS_CHANNEL = 'events';

/**
 * Pushes each published race event to the `events` channel as `events:new`, while anyone is subscribed. Needs
 * `app.raceEvents` and `app.channels`. Returns the remover.
 */
export function setupRaceEventsFeed(app: Application): () => void {
  return app.raceEvents.onPublish((event) => {
    if (app.channels.subscriberCount(RACE_EVENTS_CHANNEL) === 0) return;
    app.channels.publish(RACE_EVENTS_CHANNEL, { type: 'events:new', details: { ...event } });
  });
}
