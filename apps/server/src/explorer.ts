import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { ExplorerService } from './entities/explorer/explorer-service.js';
import { DatabaseConfigSchema } from './types/config.js';
import { roomOf } from './utils/live-view.utils.js';

/** The live session's explorer room (Docs/Specs/live-views.md §2), or null with no live session. */
function liveRoom(app: Application): string | null {
  const sessionKey = app.sessions.oldest()?.key;
  return sessionKey ? roomOf('explorer', { sessionKey, carIdx: null }) : null;
}

/**
 * Attaches the session explorer on a pool of its own, fed by pipeline changes. Nothing is read until `start()` or a
 * slice request. `explorer:changed` goes to the live session's room. Needs `app.sessions` and `app.channels`.
 */
export function setupExplorer(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.explorer = new ExplorerService(connectionUrl(database), app.logger.createChildLogger('explorer'), {
    liveSessionKey: () => app.sessions.oldest()?.key ?? null,
    playerCarIdx: () => app.sessions.oldest()?.telemetry.live?.playerCarIdx ?? null,
    publish: (event) => {
      const room = liveRoom(app);
      if (room) app.channels.publish(room, event);
    },
    subscriberCount: () => {
      const room = liveRoom(app);
      return room ? app.channels.subscriberCount(room) : 0;
    }
  });
  app.sessions.onChange((reason) => app.explorer.notify(reason));

  return app.explorer;
}
