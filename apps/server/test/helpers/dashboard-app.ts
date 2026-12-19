import type { Application } from 'express';
import { stub, type SinonStub } from 'sinon';
import { ClientFrames, TelemetryStore } from '../../src/entities/telemetry-store.js';
import { RaceState } from '../../src/entities/race-state.js';
import type { ChangeListener } from '../../src/entities/analysis-pipeline.js';
import { playerCarOf } from '../../src/utils/live-view.utils.js';

/** The one live session's state the feeds read: real store and race state, a stubbed strategy. */
export interface FakeAnalysis {
  strategy: { snapshot: SinonStub };
}

export interface FakeContext {
  telemetry: TelemetryStore;
  race: RaceState;
  pipeline: {
    cars: { occupantId: SinonStub };
    analysisOf(carIdx: number | null): FakeAnalysis | null;
  };
  /** The analysed car's analysis: a stubbed strategy. */
  analysis: FakeAnalysis;
  /** The cars with analysis: the player car's, as with one client, unless a test says otherwise. */
  analysed: number[] | null;
  readonly key: string | null;
  playerCar(): number | null;
  playerAnalysis(): FakeAnalysis | null;
  carTelemetry(carIdx: number | null): TelemetryStore | null;
}

export interface DashboardApp {
  app: Application;
  channels: {
    subscribe: SinonStub;
    unsubscribe: SinonStub;
    publish: SinonStub;
    subscriberCount: SinonStub;
  };
  /** The views with subscribers: none, until a test says otherwise. */
  liveViewers: { activeViews: SinonStub };
  logger: { warn: SinonStub };
  /** The session every view reads: `app.sessions.get` answers it for any key. */
  context: FakeContext;
  /** Calls every listener registered with `app.sessions.onChange`. */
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
  const context: FakeContext = {
    telemetry: new TelemetryStore(),
    race: new RaceState(),
    pipeline: {
      cars: { occupantId: stub().returns(null) },
      analysisOf: (carIdx) => {
        const analysed = context.analysed ?? [context.playerCar()];
        return carIdx !== null && analysed.includes(carIdx) ? context.analysis : null;
      },
    },
    analysis: { strategy: { snapshot: stub().returns(null) } },
    analysed: null,
    playerAnalysis() {
      return this.pipeline.analysisOf(this.playerCar());
    },
    carTelemetry(carIdx) {
      return this.pipeline.analysisOf(carIdx) ? this.telemetry : null;
    },
    get key() {
      return this.telemetry.sessionKey;
    },
    playerCar() {
      return playerCarOf(this.telemetry.sessionInfo, this.race.getSnapshot());
    },
  };
  const sessions = {
    clients: new ClientFrames(),
    get: () => context,
    list: () => (context.key ? [context] : []),
    onChange: (listener: ChangeListener) => listeners.push(listener),
    onTransition: stub(),
    onFieldClientChange: stub(),
    onOpened: stub(),
    onClosed: stub(),
  };
  const app = {
    liveViewers,
    logger: { ...logger, createChildLogger: () => logger },
    sessions,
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

  return {
    app,
    channels,
    liveViewers,
    logger,
    context,
    emitChange: (reason) => listeners.forEach((l) => l(reason)),
  };
}
