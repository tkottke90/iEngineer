import type { Application } from 'express';
import { connectionUrl } from './database.js';
import { MetricsService } from './entities/metrics/metrics-service.js';
import { DatabaseConfigSchema, MetricsConfigSchema } from './types/config.js';

/** Attaches configurable metrics on their own pool. Nothing connects until a route runs or `seed()` is called. */
export function setupMetrics(app: Application) {
  const database = app.config.getSection('database', DatabaseConfigSchema);

  app.metrics = new MetricsService(
    connectionUrl(database),
    app.logger.createChildLogger('metrics'),
    app.config.getSection('metrics', MetricsConfigSchema),
  );

  return app.metrics;
}
