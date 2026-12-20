import './env.js'; // load .env (DATABASE_URL, REDIS_URL, …) before anything reads process.env
import type Redis from 'ioredis';
import { createConsumerConnection, createCommandConnection } from './redis/client.js';
import {
  setupConsumerGroups,
  reclaimPendingMessages,
  streamConsumerLoop,
} from './redis/consumer.js';
import { HubPipeline, type ChangeReason } from './pipeline/hub-pipeline.js';
import { PersistenceQueue } from './persistence/queue.js';
import { createPgWriter, applyRetention } from './persistence/pg-writer.js';
import { startSampler } from './persistence/sampler.js';
import { getPool, runMigrations, closePool } from './db/client.js';
import { getTelemetryState } from './state/telemetry-store.js';
import { setRuntime, getRuntime } from './server/runtime.js';
import { CameraService } from './camera/camera-service.js';
import { createDashboardNotifier, publishDashboard } from './realtime/channels.js';
import { OverlayDataFeed } from './overlays/data-feed.js';
import { OverlayStore } from './overlays/store.js';
import { seedOverlays } from './overlays/seed.js';
import { seedBuiltins } from './metrics/store.js';
import { startExplorer } from './explorer/runner.js';
import { metricsInput } from './overlays/metrics/cache.js';
import { startOverlayMetrics } from './overlays/metrics/evaluator.js';
import { DRIVER_TAG_SEED } from './overlays/static-assets.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getSnapshot } from './state/race-state.js';
import { logger } from './logger.js';

function envNumber(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Start the telemetry pipeline once per process: Redis consumers, analysis,
 * persistence (non-blocking), retention and the realtime notifier. Safe to
 * call repeatedly; the first call wins. A PostgreSQL failure degrades
 * persistence only — ingestion and live state keep running.
 */
export async function startPipeline(): Promise<void> {
  if (getRuntime()) return;

  const consumerConn = createConsumerConnection();
  const commandConn = createCommandConnection();
  const abortSignal = { aborted: false };

  const persistence = new PersistenceQueue(createPgWriter(getPool()), {
    maxSamples: envNumber('PERSIST_QUEUE_MAX', 10_000),
    flushMs: envNumber('PERSIST_FLUSH_MS', 1_000),
  });

  const listeners = new Set<(reason: ChangeReason) => void>();
  const pipeline = new HubPipeline({
    commandConn,
    persist: (r) => persistence.enqueue(r),
    notify: (reason) => listeners.forEach((l) => l(reason)),
    safetyMarginLaps: envNumber('FUEL_SAFETY_MARGIN_LAPS', 0.5),
    carSampleIntervalS: envNumber('CAR_SAMPLE_INTERVAL_S', 5),
    // A session key that comes back numbers its stints on from the recorded ones (Docs/Specs/schedule-actuals.md §2).
    stintSeed: async (sessionKey) => {
      const { rows } = await getPool().query<{ car_idx: number; last: number }>(
        'SELECT car_idx, max(stint_no)::int AS last FROM stints WHERE session_key = $1 GROUP BY car_idx',
        [sessionKey],
      );
      return new Map(rows.map((r) => [r.car_idx, r.last]));
    },
  });

  // Realtime: coalesce pipeline changes into dashboard pushes.
  // Overlay data: versioned at the same coalesced rate as the dashboard.
  const overlayFeed = new OverlayDataFeed(() => ({
    telemetry: getTelemetryState(),
    race: getSnapshot(),
    strategy: pipeline.strategy.snapshot(),
    metrics: metricsInput((carIdx) => pipeline.cars.occupantId(carIdx)),
  }));

  const overlays = new OverlayStore(getPool());

  const notifier = createDashboardNotifier(() => {
    overlayFeed.bump();
    try {
      publishDashboard();
    } catch (err) {
      logger.warn('[hub] Dashboard publish failed', { error: String(err) });
    }
  });
  listeners.add(notifier.notify);

  const explorer = startExplorer();
  listeners.add(explorer.notify);

  // Metrics offered to overlays: evaluated in the background into memory, so
  // `/o/*` never queries PostgreSQL. It reads the same standings the overlay
  // context holds, and redraws live overlays when a rebuild lands.
  const overlayMetrics = startOverlayMetrics({
    sessionKey: () => getTelemetryState().sessionKey ?? null,
    aliases: () => {
      const ctx = overlayFeed.current().context;
      return {
        standings: ctx.standings,
        playerIdx: ctx.player?.carIdx ?? null,
        cameraIdx: ctx.camera.driver?.carIdx ?? null,
      };
    },
    occupant: (carIdx) => pipeline.cars.occupantId(carIdx),
    bump: () => overlayFeed.bump(),
  });
  listeners.add(overlayMetrics.notify);

  const camera = new CameraService(commandConn, commandConn.duplicate(), {
    sessionInfo: () => getTelemetryState().sessionInfo,
    onChange: () => notifier.notify('camera'),
  });
  camera
    .start()
    .catch((err) => logger.error('[hub] Camera service failed to start', { error: String(err) }));

  const runtime = setRuntime({
    pipeline,
    persistence,
    camera,
    overlayFeed,
    overlays,
    commandConn,
    migrations: { state: 'pending', error: null, applied: [] },
    onChange: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  });

  // Migrations, then persistence. Failure is explicit and non-fatal.
  runMigrations().then(
    (applied) => {
      runtime.migrations = { state: 'ok', error: null, applied };
      logger.info('[hub] Migrations applied', { applied });
      void loadOverlays(overlays);
      void seedMetrics();
    },
    (err) => {
      runtime.migrations = { state: 'failed', error: String(err), applied: [] };
      logger.error(
        '[hub] Migrations failed — persistence will retry writes but tables may be missing',
        {
          error: String(err),
        },
      );
    },
  );
  persistence.start();

  const stopSampler = startSampler(
    () => getTelemetryState(),
    (sample) => {
      const carIdx = getTelemetryState().live?.playerCarIdx;
      const driverId = carIdx == null ? null : pipeline.cars.occupantId(carIdx);
      persistence.enqueue({ kind: 'sample', sample: { ...sample, driverId } });
    },
    envNumber('PERSIST_SAMPLE_HZ', 1),
  );

  const retentionDays = envNumber('TELEMETRY_RETENTION_DAYS', 30);
  const retention = setInterval(
    () => {
      applyRetention(getPool(), retentionDays).then(
        (deleted) =>
          deleted && logger.info('[hub] Retention removed samples', { deleted, retentionDays }),
        (err) => logger.warn('[hub] Retention failed', { error: String(err) }),
      );
    },
    60 * 60 * 1000,
  );
  retention.unref?.();

  await pipeline.recover();

  try {
    await setupConsumerGroups(commandConn);
    await reclaimPendingMessages(commandConn);
  } catch (err) {
    logger.error('[hub] Redis consumer setup failed — retrying in the consumer loop', {
      error: String(err),
    });
  }

  streamConsumerLoop(
    consumerConn,
    commandConn,
    {
      live: (p) => pipeline.onLive(p),
      session: (p) => pipeline.onSession(p),
      sessionEvent: (p) => pipeline.onSessionEvent(p),
      connectionEvent: (p) => pipeline.onConnectionEvent(p),
    },
    abortSignal,
  ).catch((err) => logger.error('[hub] Consumer loop fatal error', { error: String(err) }));
  logger.info('[hub] Pipeline started — awaiting telemetry');

  const shutdown = async () => {
    logger.info('[hub] Graceful shutdown initiated');
    abortSignal.aborted = true;
    stopSampler();
    clearInterval(retention);
    notifier.stop();
    await explorer.stop();
    overlayMetrics.stop();
    camera.stop();
    await persistence.stop().catch(() => {});
    await closePool().catch(() => {});
    await Promise.allSettled([consumerConn.quit(), (commandConn as Redis).quit()]);
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

/** Static roots that may hold public/ files (built: dist/client; dev: public). */
const STATIC_ROOTS = [
  fileURLToPath(new URL('../client', import.meta.url)),
  fileURLToPath(new URL('../public', import.meta.url)),
].filter((p) => existsSync(p));

/** Seed the built-in metrics, retrying while PostgreSQL is unavailable. */
async function seedMetrics(attempt = 0): Promise<void> {
  try {
    await seedBuiltins(getPool());
  } catch (err) {
    const retryMs = Math.min(30_000, 2_000 * 2 ** attempt);
    logger.warn('[metrics] Seeding built-ins failed — retrying', { error: String(err), retryMs });
    setTimeout(() => void seedMetrics(attempt + 1), retryMs).unref?.();
  }
}

/** Load overlays into memory (retrying while PostgreSQL is unavailable), then seed. */
async function loadOverlays(store: OverlayStore, attempt = 0): Promise<void> {
  try {
    await store.load();
    await seedOverlays(store, DRIVER_TAG_SEED, STATIC_ROOTS);
    logger.info('[overlays] Loaded', { overlays: store.list().length });
  } catch (err) {
    const retryMs = Math.min(30_000, 2_000 * 2 ** attempt);
    logger.warn('[overlays] Load failed — retrying', { error: String(err), retryMs });
    setTimeout(() => void loadOverlays(store, attempt + 1), retryMs).unref?.();
  }
}
