import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { SampleRollup } from './entities/retention/sample-rollup.js';
import { DatabaseConfigSchema } from './types/config.js';

/**
 * Attaches `app.rollup`, which rolls finished sessions' samples up on a pool of its own (Docs/Specs/data-retention.md).
 * Nothing runs until `start()`. Needs `app.sessions`: live sessions are never rolled up.
 */
export function setupRetention(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.rollup = new SampleRollup(connectionUrl(database), app.logger.createChildLogger('rollup'), {
    liveKeys: () => app.sessions.all().flatMap((context) => (context.key ? [context.key] : [])),
  });

  return app.rollup;
}
