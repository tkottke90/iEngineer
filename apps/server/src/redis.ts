import type { Application } from 'express';
import { RedisService } from './entities/redis-service.js';
import { RedisConfigSchema } from './types/config.js';

/** Attaches the Redis connections. Connecting happens in the background, so a Redis outage does not block startup. */
export function setupRedis(app: Application) {
  const config = app.config.getSection('redis', RedisConfigSchema);

  app.redis = new RedisService(
    { url: process.env.REDIS_URL ?? config.url, maxRetryDelayMs: config.maxRetryDelayMs },
    app.logger.createChildLogger('redis'),
  );

  return app.redis;
}
