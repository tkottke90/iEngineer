import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { ExplorerService } from './entities/explorer/explorer-service.js';
import { DatabaseConfigSchema } from './types/config.js';

export const EXPLORER_CHANNEL = 'explorer';

/**
 * Attaches the session explorer on a pool of its own, fed by pipeline changes. Nothing is read until `start()` or a
 * slice request. Needs `app.telemetry`, `app.pipeline` and `app.channels`.
 */
export function setupExplorer(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.explorer = new ExplorerService(connectionUrl(database), app.logger.createChildLogger('explorer'), {
    liveSessionKey: () => app.telemetry.sessionKey,
    playerCarIdx: () => app.telemetry.live?.playerCarIdx ?? null,
    publish: (event) => app.channels.publish(EXPLORER_CHANNEL, event),
    subscriberCount: () => app.channels.subscriberCount(EXPLORER_CHANNEL)
  });
  app.pipeline.onChange((reason) => app.explorer.notify(reason));

  return app.explorer;
}
