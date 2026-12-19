import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { Persistence } from './entities/persistence.js';
import { DatabaseConfigSchema, PipelineConfigSchema } from './types/config.js';

/** Attaches the persistence pool and queue. Nothing connects or flushes until `app.persistence.start()`. */
export function setupPersistence(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);
  const { persistence } = app.config.getSection('pipeline', PipelineConfigSchema);

  app.persistence = new Persistence(
    connectionUrl(database),
    persistence,
    app.logger.createChildLogger('persistence'),
  );

  return app.persistence;
}
