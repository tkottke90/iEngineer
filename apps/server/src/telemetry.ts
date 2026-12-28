import type { CarHistorySeed } from './entities/car-history.js';
import type { Application } from 'express';
import { CheckpointStore, type CarCheckpointEntry } from './entities/checkpoint-store.js';
import { RaceEventPublisher } from './entities/race-event-publisher.js';
import { SessionContext } from './entities/session-context.js';
import { SessionRegistry } from './entities/session-registry.js';
import { SessionRouter } from './entities/session-router.js';
import { StreamConsumer } from './entities/stream-consumer.js';
import { FuelSettingsStore } from './entities/fuel-settings.js';
import { PipelineConfigSchema, RedisConfigSchema } from './types/config.js';
import { isCompatibleClient } from './version.js';

/**
 * Attaches the live sessions (`app.sessions`, one `SessionContext` each), the router that feeds them and the stream
 * consumer (Docs/Specs/concurrent-sessions.md). `app.sessions.recover()` and then `app.streams.start()` begin the work.
 * Needs `app.redis`, `app.persistence`, `app.dao` and the membership and linker (`setupClients`).
 */
export function setupTelemetry(app: Application) {
  const { consumerName, keyPrefix } = app.config.getSection('redis', RedisConfigSchema);
  const { safetyMarginLaps, carSampleIntervalS, maxLiveSessions } = app.config.getSection(
    'pipeline',
    PipelineConfigSchema,
  );
  const logger = app.logger.createChildLogger('race-telemetry');

  app.fuelSettings = new FuelSettingsStore(
    app.dao.fuelSettings,
    logger.createChildLogger('fuel-settings'),
  );
  app.raceEvents = new RaceEventPublisher(
    app.redis.command,
    logger.createChildLogger('race-events'),
    keyPrefix,
    (record) => app.persistence.enqueue(record),
  );
  const checkpoints = new CheckpointStore(
    app.redis.command,
    keyPrefix,
    logger.createChildLogger('race-checkpoints'),
  );
  const pipelineLogger = logger.createChildLogger('race-pipeline');

  app.sessions = new SessionRegistry({
    create: (base) =>
      new SessionContext({
        base,
        events: app.raceEvents,
        checkpoints,
        logger: pipelineLogger,
        persist: (record) => app.persistence.enqueue(record),
        safetyMarginLaps,
        carSampleIntervalS,
        fuelSettings: app.fuelSettings,
        membership: app.sessionMembership,
        stintSeed: (sessionKey) => recordedStints(app, checkpoints, sessionKey),
        carHistory: (sessionKey) => recordedCarHistory(app, sessionKey),
        stopHistory: (sessionKey, carIdx) => app.dao.stops.history(sessionKey, carIdx),
      }),
    logger: logger.createChildLogger('sessions'),
    checkpoints,
    maxLive: maxLiveSessions,
  });

  const router = new SessionRouter({
    registry: app.sessions,
    logger,
    linker: app.iracingLinker,
    membership: app.sessionMembership,
    compatibleVersion: isCompatibleClient,
  });
  app.streams = new StreamConsumer(
    app.redis,
    router,
    // One attempt: the pipeline's handlers are not idempotent (a retry would re-run the analysis on the same frame
    // and re-publish its events), so a failing entry is logged and dropped, as the hub did.
    { consumerName, keyPrefix, maxAttempts: 1 },
    logger.createChildLogger('race-streams'),
  );
}

/**
 * The largest stint number recorded per car for a session key (Docs/Specs/schedule-actuals.md §2): the stints table,
 * or the car checkpoint when it is ahead (stints still in the persistence queue).
 */
async function recordedStints(
  app: Application,
  checkpoints: CheckpointStore,
  sessionKey: string,
): Promise<Map<number, number>> {
  const [rows, cars] = await Promise.all([
    app.database.orm.public.Stints.where({ sessionKey }).all(),
    checkpoints.loadCars(sessionKey).catch(() => new Map<number, CarCheckpointEntry>()),
  ]);
  const last = new Map<number, number>();
  const take = (carIdx: number, no: number) =>
    last.set(carIdx, Math.max(last.get(carIdx) ?? 0, no));
  for (const r of rows) take(r.carIdx, r.stintNo);
  for (const [carIdx, e] of cars) take(carIdx, e.lastStintNo);
  return last;
}

/** Who the database has seen drive each car of a session key, and where each car started. */
async function recordedCarHistory(
  app: Application,
  sessionKey: string,
): Promise<Map<number, CarHistorySeed>> {
  const { CarOccupancy, SessionCars } = app.database.orm.public;
  const [occupancy, cars] = await Promise.all([
    CarOccupancy.where({ sessionKey }).all(),
    SessionCars.where({ sessionKey }).all(),
  ]);
  const out = new Map<number, CarHistorySeed>();
  const of = (carIdx: number) => {
    let seed = out.get(carIdx);
    if (!seed) out.set(carIdx, (seed = { driverIds: [], start: null }));
    return seed;
  };
  for (const o of occupancy) if (o.driverId !== null) of(o.carIdx).driverIds.push(o.driverId);
  for (const c of cars) {
    if (c.startClassPosition !== null && c.startLap !== null) {
      of(c.carIdx).start = { classPosition: c.startClassPosition, lap: c.startLap };
    }
  }
  return out;
}
