import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { ExplorerService } from './entities/explorer/explorer-service.js';
import { DatabaseConfigSchema } from './types/config.js';
import { roomOf } from './utils/live-view.utils.js';

/** A live session's explorer room (Docs/Specs/live-views.md §2). */
const roomFor = (sessionKey: string) => roomOf('explorer', { sessionKey, carIdx: null });

/**
 * Attaches the session explorer on a pool of its own, fed by pipeline changes. Nothing is read until `start()` or a
 * slice request. `explorer:changed` goes to the live session's room. Needs `app.sessions` and `app.channels`.
 */
export function setupExplorer(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.explorer = new ExplorerService(connectionUrl(database), app.logger.createChildLogger('explorer'), {
    liveKeys: () => app.sessions.list().map((context) => context.key as string),
    playerCarIdx: (sessionKey) => app.sessions.get(sessionKey)?.telemetry.live?.playerCarIdx ?? null,
    publish: (sessionKey, event) => app.channels.publish(roomFor(sessionKey), event),
    subscriberCount: (sessionKey) => app.channels.subscriberCount(roomFor(sessionKey))
  });
  app.sessions.onChange((reason) => app.explorer.notify(reason));

  return app.explorer;
}
