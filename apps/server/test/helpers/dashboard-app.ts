import type { Application } from 'express';
import { stub, type SinonStub } from 'sinon';
import { TelemetryStore } from '../../src/entities/telemetry-store.js';
import { RaceState } from '../../src/entities/race-state.js';
import type { ChangeListener } from '../../src/entities/analysis-pipeline.js';

export interface DashboardApp {
  app: Application;
  channels: { subscribe: SinonStub; unsubscribe: SinonStub; publish: SinonStub; subscriberCount: SinonStub };
  /** The views with subscribers: none, until a test says otherwise. */
  liveViewers: { activeViews: SinonStub };
  logger: { warn: SinonStub };
  /** Calls every listener registered with `app.pipeline.onChange`. */
  emitChange: ChangeListener;
}

/**
 * The parts of `app` the dashboard reads, with real in-memory telemetry and race state, a stubbed strategy, camera,
 * Redis and persistence, and a stubbed channel hub.
 */
export function createDashboardApp(): DashboardApp {
  const listeners: ChangeListener[] = [];
  const channels = {
    subscribe: stub(),
    unsubscribe: stub(),
    publish: stub(),
    subscriberCount: stub().returns(0),
  };
  const liveViewers = { activeViews: stub().returns([]) };
  const logger = { warn: stub(), info: stub(), error: stub(), debug: stub() };
  const app = {
    liveViewers,
    logger: { ...logger, createChildLogger: () => logger },
    telemetry: new TelemetryStore(),
    race: new RaceState(),
    pipeline: {
      strategy: { snapshot: stub().returns(null) },
      onChange: (listener: ChangeListener) => listeners.push(listener),
    },
    camera: { getPresences: stub().returns([]), lastCommandOf: stub().returns(null) },
    sessionMembership: { clientsIn: stub().returns([]) },
    redis: { ready: stub().returns(true) },
    persistence: {
      stats: stub().returns({
        queued: 0,
        queuedBoundary: 0,
        queuedSamples: 0,
        written: 0,
        dropped: 0,
        lastError: null,
        lastErrorAt: null,
        lastFlushAt: null,
        healthy: true,
      }),
    },
    channels,
  } as unknown as Application;

  return { app, channels, liveViewers, logger, emitChange: (reason) => listeners.forEach((l) => l(reason)) };
}
