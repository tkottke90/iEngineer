import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { ExploreService } from './entities/explore/explore-service.js';
import { ExploreSignals } from './entities/explore/signals.js';
import { DatabaseConfigSchema, ExploreConfigSchema } from './types/config.js';
import { roomOf } from './utils/live-view.utils.js';

const roomFor = (sessionKey: string) => roomOf('explore', { sessionKey, carIdx: null });

/**
 * Attaches the Data Explorer's queries on their own pools. Nothing connects until a route runs. Live results
 * (Docs/Specs/live-session-charts.md §2): each batch the persistence queue commits moves its live sessions' versions,
 * and the session's `explore` room hears of it. Needs `app.persistence`, `app.sessions` and `app.channels`.
 */
export function setupExplore(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);
  const explore = app.config.getSection('explore', ExploreConfigSchema);

  app.explore = new ExploreService(
    connectionUrl(database),
    app.logger.createChildLogger('explore'),
    explore,
  );
  const signals = new ExploreSignals(
    {
      publish: (key, event) => app.channels.publish(roomFor(key), event),
      subscribers: (key) => app.channels.subscriberCount(roomFor(key)),
    },
    explore.live.signalMs,
  );
  const unsubscribe = app.persistence.onWritten((batch) => signals.onWritten(batch));
  app.explore.attachLive({
    isLive: (key) => app.sessions.get(key) !== null,
    versionsOf: (key) => signals.versionsOf(key),
    stop: () => {
      unsubscribe();
      signals.stop();
    },
  });

  return app.explore;
}
