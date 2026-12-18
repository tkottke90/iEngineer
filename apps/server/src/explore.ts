import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { ExploreService } from './entities/explore/explore-service.js';
import { DatabaseConfigSchema, ExploreConfigSchema } from './types/config.js';

/** Attaches the Data Explorer's queries on their own pool. Nothing connects until a route runs. */
export function setupExplore(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);
  const explore = app.config.getSection('explore', ExploreConfigSchema);

  app.explore = new ExploreService(connectionUrl(database), app.logger.createChildLogger('explore'), explore);

  return app.explore;
}
