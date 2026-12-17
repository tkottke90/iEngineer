import type { Application } from 'express';
import { AnalysisPipeline } from './entities/analysis-pipeline.js';
import { CheckpointStore } from './entities/checkpoint-store.js';
import { RaceEventPublisher } from './entities/race-event-publisher.js';
import { RaceState } from './entities/race-state.js';
import { StreamConsumer } from './entities/stream-consumer.js';
import { TelemetryIngest } from './entities/telemetry-ingest.js';
import { TelemetryStore } from './entities/telemetry-store.js';
import { FuelSettingsStore } from './entities/fuel-settings.js';
import { PipelineConfigSchema, RedisConfigSchema } from './types/config.js';

/**
 * Attaches the telemetry store, the race state, the analysis pipeline and the stream consumer that feeds it.
 * `app.pipeline.recover()` and then `app.streams.start()` begin the work. Needs `app.redis`, `app.persistence` and `app.dao`.
 */
export function setupTelemetry(app: Application) {
  const { consumerName, keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  const { safetyMarginLaps, carSampleIntervalS } = app.config.getSection('pipeline', PipelineConfigSchema);
  const logger = app.logger.createChildLogger('race-telemetry');

  app.telemetry = new TelemetryStore();
  app.fuelSettings = new FuelSettingsStore(app.dao.fuelSettings, logger.createChildLogger('fuel-settings'));
  app.race = new RaceState();
  app.raceEvents = new RaceEventPublisher(app.redis.command, logger.createChildLogger('race-events'), keyPrefix, (record) =>
    app.persistence.enqueue(record)
  );
  app.pipeline = new AnalysisPipeline({
    ingest: new TelemetryIngest(app.telemetry, logger, Date.now, app.iracingLinker, app.sessionMembership),
    telemetry: app.telemetry,
    race: app.race,
    events: app.raceEvents,
    checkpoints: new CheckpointStore(app.redis.command, keyPrefix, logger.createChildLogger('race-checkpoints')),
    logger: logger.createChildLogger('race-pipeline'),
    persist: (record) => app.persistence.enqueue(record),
    safetyMarginLaps,
    carSampleIntervalS,
    fuelSettings: app.fuelSettings,
    membership: app.sessionMembership
  });
  app.streams = new StreamConsumer(
    app.redis,
    app.pipeline,
    // One attempt: the pipeline's handlers are not idempotent (a retry would re-run the analysis on the same frame
    // and re-publish its events), so a failing entry is logged and dropped, as the hub did.
    { consumerName, keyPrefix, maxAttempts: 1 },
    logger.createChildLogger('race-streams')
  );
}
