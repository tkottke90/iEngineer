import type { Application } from 'express';
import { StreamConsumer } from './entities/stream-consumer.js';
import { TelemetryIngest } from './entities/telemetry-ingest.js';
import { TelemetryStore } from './entities/telemetry-store.js';
import { RedisConfigSchema } from './types/config.js';

/** Attaches the telemetry store and the stream consumer that fills it. `app.streams.start()` begins reading. */
export function setupTelemetry(app: Application) {
  const { consumerName, keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  const logger = app.logger.createChildLogger('race-telemetry');

  app.telemetry = new TelemetryStore();
  app.streams = new StreamConsumer(
    app.redis,
    new TelemetryIngest(app.telemetry, logger),
    { consumerName, keyPrefix },
    logger.createChildLogger('race-streams')
  );
}
