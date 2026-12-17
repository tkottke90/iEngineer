import type {
  CarPitStopRecord,
  ConnectionEvent,
  LapRecord,
  LiveFrame,
  PitStopRecord,
  SessionEvent,
  SessionFrame
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import { SessionTracker, type SessionTransition } from './session-tracker.js';
import { StrategyEngine } from './strategy-engine.js';
import { CarTracker } from './car-tracker.js';
import type { CheckpointStore, SessionIdentity } from './checkpoint-store.js';
import { SessionProcessor } from './session-processor.js';
import { SessionEventProcessor } from './session-event-processor.js';
import { LiveProcessor } from './live-processor.js';
import { FuelModelEngine } from './fuel-model.js';
import { TireModelEngine } from './tire-model.js';
import { GapModelEngine } from './gap-model.js';
import type { RaceState } from './race-state.js';
import type { RaceEventPublisher } from './race-event-publisher.js';
import type { TelemetryStore } from './telemetry-store.js';
import type { PersistRecord } from '../types/persist-records.js';
import type { SessionMembership } from './session-membership.js';
import type { FuelSettingsStore } from './fuel-settings.js';

/** Why the pipeline tells its listeners something changed. */
export type ChangeReason =
  | 'live'
  | 'session'
  | 'session_event'
  | 'connection'
  | 'lap'
  | 'pit_stop'
  /** The camera moved to another car (from telemetry, not from a command). */
  | 'camera';

export type ChangeListener = (reason: ChangeReason) => void;

export interface AnalysisPipelineDeps {
  /**
   * The session's store, written by its `SessionContext` before each handler runs: the pipeline reads receive times and
   * the session info there.
   */
  telemetry: TelemetryStore;
  /** The client that drives the session, for its recovery checkpoint (`SessionContext`). */
  drivingClient: () => string | null;
  /** The session base its context serves; null derives it from each event. */
  base?: string | null;
  race: RaceState;
  events: RaceEventPublisher;
  checkpoints: CheckpointStore;
  logger: NamespacedLogger;
  /** Persistence sink; must not block (PersistenceQueue.enqueue). */
  persist?: (record: PersistRecord) => void;
  safetyMarginLaps?: number;
  /** Seconds between per-car samples (0 = off). Default 5. */
  carSampleIntervalS?: number;
  /** Fuel settings per car and track, for the strategy's estimate without in-car fuel. */
  fuelSettings?: Pick<FuelSettingsStore, 'get' | 'load' | 'onChange'>;
  /** Who is bound to the live session (Docs/Specs/session-bindings.md §2). */
  membership?: Pick<SessionMembership, 'onSessionStarted' | 'onSessionEnded' | 'onOccupancy'>;
}

/**
 * One session's analysis: session identity, then analysis and the race-state processors. Stream inputs stay separate:
 * live frames drive lap boundaries and pit state, session frames drive fuel and the field. Nothing here awaits
 * PostgreSQL; persistence is fire-and-forget.
 *
 * A port of the hub's `HubPipeline` (`pipeline/hub-pipeline.ts`). Decoding and choosing the driving client happen
 * before it (`SessionRouter`, `SessionContext`); the store and race state are its session's, injected.
 */
export class AnalysisPipeline {
  readonly tracker: SessionTracker;
  readonly fuelModel = new FuelModelEngine();
  readonly tireModel = new TireModelEngine();
  readonly gapModel = new GapModelEngine();
  readonly strategy: StrategyEngine;
  readonly sessionProcessor: SessionProcessor;
  readonly sessionEventProcessor: SessionEventProcessor;
  readonly liveProcessor: LiveProcessor;
  readonly cars: CarTracker;
  private readonly checkpoints: CheckpointStore;
  private readonly listeners = new Set<ChangeListener>();
  private readonly transitionListeners = new Set<(t: SessionTransition) => void>();
  private lastCamCarIdx: number | null | undefined;
  private lastCheckpointAt = 0;
  private checkpointDue = false;
  /** Laps and pit-stop laps `StrategyEngine` wrote for the player's car this session. */
  private readonly heroLaps = new Set<number>();
  private readonly heroStopLaps = new Set<number>();
  private pendingHeroStops: Array<{ due: number; record: CarPitStopRecord }> = [];
  /** The car and track whose fuel setting the strategy has, `car\0track`. */
  private fuelSettingsKey: string | null = null;
  private readonly stopFuelSettings: (() => void) | undefined;

  /** The base of the identity checkpoint last saved, cleared when its session ends. */
  private identityBase: string | null = null;

  constructor(private readonly deps: AnalysisPipelineDeps) {
    this.tracker = new SessionTracker(deps.base ?? null);
    this.strategy = new StrategyEngine(
      { fuelModel: this.fuelModel, safetyMarginLaps: deps.safetyMarginLaps },
      { onLap: (lap) => this.onLap(lap), onPitStop: (stop) => this.onPitStop(stop) }
    );
    this.sessionProcessor = new SessionProcessor(
      deps.race,
      deps.events,
      this.fuelModel,
      this.tireModel,
      this.gapModel,
      deps.logger
    );
    this.sessionEventProcessor = new SessionEventProcessor(deps.race, deps.events, deps.logger, (drivers) =>
      this.sessionProcessor.seedFieldState(drivers)
    );
    this.liveProcessor = new LiveProcessor(deps.race, deps.events);
    this.checkpoints = deps.checkpoints;
    this.cars = new CarTracker(
      {
        persist: (record) => this.persistCarRecord(record),
        sampleIntervalS: deps.carSampleIntervalS ?? 5
      },
      deps.race
    );
    // A saved setting for the session's car and track reaches the strategy at once.
    this.stopFuelSettings = deps.fuelSettings?.onChange((car, track, settings) => {
      if (this.fuelSettingsKey === `${car}\u0000${track}`) this.strategy.setFuelSettings(settings);
    });
  }

  /** Stops listening to shared services; the session's context is closing. */
  dispose(): void {
    this.stopFuelSettings?.();
    this.listeners.clear();
    this.transitionListeners.clear();
  }

  /** Subscribe to changes; returns an unsubscribe function. */
  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Told after a session opened or closed, once the membership has caught up with it (Docs/Specs/live-views.md §1).
   * Returns the remover.
   */
  onTransition(listener: (t: SessionTransition) => void): () => void {
    this.transitionListeners.add(listener);
    return () => this.transitionListeners.delete(listener);
  }

  private notify(reason: ChangeReason): void {
    this.listeners.forEach((listener) => listener(reason));
  }

  /** A live frame from the driving client, already in the store. */
  async onLive(frame: LiveFrame): Promise<void> {
    const store = this.deps.telemetry;
    const receivedAt = store.liveReceivedAt ?? Date.now();

    this.applyTransition(this.tracker.onSessionNum(frame.sessionNum), store.sessionInfo);
    this.strategy.onLive(frame, receivedAt);
    this.liveProcessor.onFrame(frame);
    this.cars.onLive(frame, receivedAt);
    this.notify('live');
    this.noteCamera(frame.camCarIdx);
  }

  /** Pushes `camera` when the car on camera changes (not on the first frame). */
  private noteCamera(camCarIdx: number | null | undefined): void {
    const idx = camCarIdx ?? null;
    const changed = this.lastCamCarIdx !== undefined && this.lastCamCarIdx !== idx;
    this.lastCamCarIdx = idx;
    if (changed) this.notify('camera');
  }

  /** A session frame from the driving client, already in the store. */
  async onSession(frame: SessionFrame): Promise<void> {
    const t = this.deps.telemetry;
    const receivedAt = t.sessionReceivedAt ?? Date.now();

    const live = t.freshLive(receivedAt);

    this.strategy.onSession(frame, receivedAt);
    await this.sessionProcessor.onSessionFrame(frame, live, t.sessionInfo);
    this.cars.onSession(frame, live, receivedAt);
    this.checkpointCars(receivedAt);
    this.flushHeroStops(receivedAt);
    this.notify('session');
  }

  /** A session event from the driving client, already in the store. */
  async onSessionEvent(event: SessionEvent): Promise<void> {
    this.applyTransition(this.tracker.onSessionEvent(event), event);
    const key = this.tracker.currentKey;
    this.deps.telemetry.setSessionKey(key);
    this.cars.onSessionEvent(event);
    if (event.active) {
      this.strategy.setTankCapacity(event.fuel_max_ltr, event.max_fuel_pct);
      this.strategy.setPlayerCarIdx(event.player_car_idx);
      this.applyFuelSettings(event);
    }
    await this.sessionEventProcessor.apply(event, key);
    this.notify('session_event');
  }

  /** A connection event from the driving client, already in the store. */
  async onConnection(event: ConnectionEvent): Promise<void> {
    if (event.status !== 'Connected') {
      this.applyTransition(this.tracker.onDisconnect(), null);
      this.deps.telemetry.setSessionKey(null);
    }
    this.notify('connection');
  }

  /**
   * Carry on a session this server was in before it restarted (its checkpoint). Call before the stream consumers
   * start: they then replay the latest session event and live frames into the restored session instead of opening a
   * new one.
   */
  async restore(id: SessionIdentity): Promise<void> {
    try {
      this.tracker.restore(id);
      this.identityBase = id.base;
      this.deps.telemetry.setSessionKey(id.key);
      this.strategy.startSession(id.key);
      this.cars.start(id.key);
      this.cars.restore(await this.checkpoints.loadCars(id.key));
      this.deps.logger.info('Recovered session after restart', { sessionKey: id.key });
    } catch (err) {
      this.deps.logger.warn('Session recovery failed; starting clean', { error: String(err) });
    }
  }

  /** Ends the session as a disconnect would: its client went quiet, or its context is closing. */
  end(): void {
    this.applyTransition(this.tracker.onDisconnect(), null);
    this.deps.telemetry.setSessionKey(null);
  }

  /** Rewrite the car checkpoint when something changed, at most every 5 s. */
  private checkpointCars(now: number): void {
    if (this.cars.takeDirty()) this.checkpointDue = true;
    const key = this.tracker.currentKey;
    if (!this.checkpointDue || !key || now - this.lastCheckpointAt < 5_000) return;
    this.checkpointDue = false;
    this.lastCheckpointAt = now;
    this.checkpoints
      .saveCars(key, this.cars.checkpoint())
      .catch((err) => this.deps.logger.warn('Car checkpoint failed', { error: String(err) }));
  }

  private applyTransition(t: SessionTransition, info: SessionEvent | null): void {
    const { telemetry, race, logger } = this.deps;

    if (t.ended) {
      this.deps.persist?.({ kind: 'session_end', sessionKey: t.ended, endedAt: Date.now() });
      this.cars.end();
      this.flushHeroStops(Infinity);
      const base = this.identityBase;
      this.identityBase = null;
      (base ? this.checkpoints.clearIdentity(base) : Promise.resolve())
        .then(() => this.checkpoints.expireCars(t.ended!))
        .catch((err) => logger.warn('Checkpoint cleanup failed', { error: String(err) }));
      this.strategy.endSession();
      logger.info('Session closed', { sessionKey: t.ended });
    }
    if (t.started) {
      this.strategy.startSession(t.started);
      this.cars.start(t.started);
      this.heroLaps.clear();
      this.heroStopLaps.clear();
      this.checkpointDue = false;
      const identity = this.tracker.identity();
      if (identity) {
        this.identityBase = identity.base;
        this.checkpoints
          .saveIdentity({ ...identity, clientId: this.deps.drivingClient() })
          .catch((err) => logger.warn('Identity checkpoint failed', { error: String(err) }));
      }
      this.sessionProcessor.reset();
      this.liveProcessor.reset();
      this.tireModel.reset();
      this.gapModel.reset();
      race.reset();
      const live = telemetry.live;
      this.deps.persist?.({
        kind: 'session_start',
        sessionKey: t.started,
        startedAt: Date.now(),
        subSessionId: info?.sub_session_id || null,
        sessionId: info?.session_id || null,
        sessionNum: live?.sessionNum ?? null,
        trackName: info?.track_name ?? null,
        carName: info?.player_car_name ?? null,
        sessionType: info?.session_type ?? null
      });
      logger.info('Session opened', { sessionKey: t.started });
      // A SessionNum change can open a session without a new session event: re-apply the last known session info
      // under the new key.
      if (info?.active) {
        this.sessionEventProcessor
          .apply(info, t.started)
          .catch((err) => logger.error('Failed to apply session info', { error: String(err) }));
      }
    }
    if (t.started || t.ended) {
      telemetry.setSessionKey(this.tracker.currentKey);
    }
    // After the key is set and session_start is queued, so new bindings land under the new key and after its row.
    if (t.started || t.ended) void this.afterTransition(t);
  }

  /** Updates the membership, then tells the transition listeners. Never awaited: the live path does not wait. */
  private async afterTransition(t: SessionTransition): Promise<void> {
    const { membership, logger } = this.deps;
    await Promise.all([
      t.ended ? membership?.onSessionEnded(t.ended) : undefined,
      t.started ? membership?.onSessionStarted(t.started) : undefined
    ]);
    for (const listener of this.transitionListeners) {
      try {
        listener(t);
      } catch (err) {
        logger.warn('A session transition listener failed', { error: String(err) });
      }
    }
  }

  /**
   * The strategy's fuel setting follows the session's car and track: the cached value at once, then PostgreSQL's when
   * it answers (if the car and track are still the same). Never awaited: PostgreSQL stays off the live path.
   */
  private applyFuelSettings(event: SessionEvent): void {
    const store = this.deps.fuelSettings;
    if (!store) return;
    const car = event.player_car_name;
    const track = event.track_name;
    const key = car && track ? `${car}\u0000${track}` : null;
    if (key === this.fuelSettingsKey) return;
    this.fuelSettingsKey = key;
    if (!car || !track) {
      this.strategy.setFuelSettings(null);
      return;
    }
    this.strategy.setFuelSettings(store.get(car, track));
    store
      .load(car, track)
      .then((settings) => {
        if (this.fuelSettingsKey === key) this.strategy.setFuelSettings(settings);
      })
      .catch((err) => this.deps.logger.warn('Fuel settings load failed', { error: String(err) }));
  }

  /** The player's car and, once known, its driver. -1 = the player's car index was not reported. */
  private heroIdentity(): { carIdx: number; driverId: string | null } {
    const carIdx = this.deps.telemetry.live?.playerCarIdx ?? -1;
    return { carIdx, driverId: this.cars.occupantId(carIdx) };
  }

  /**
   * The player's car has two writers. `StrategyEngine` (live frames, fuel and exclusions) wins when its record is
   * sound; `CarTracker` (iRacing's own lap times, no fuel) keeps the lap when the live stream had a gap, which is what
   * the player leaving the car looks like. Everything else passes straight through.
   */
  private persistCarRecord(r: PersistRecord): void {
    const hero = this.cars.playerCar();
    if (r.kind === 'lap' && r.record.carIdx === hero && this.heroLaps.has(r.record.lap)) return;
    if (r.kind === 'pit_stop' && r.record.carIdx === hero) {
      // StrategyEngine's record of the same stop may land a frame later.
      this.pendingHeroStops.push({ due: Date.now() + 500, record: r.record });
      return;
    }
    // A linked driver taking a car joins the session's members before the occupancy is queued.
    if (r.kind === 'occupancy') void this.deps.membership?.onOccupancy(r);
    this.deps.persist?.(r);
  }

  private flushHeroStops(now: number): void {
    if (!this.pendingHeroStops.length) return;
    const keep: typeof this.pendingHeroStops = [];
    for (const p of this.pendingHeroStops) {
      if (p.due > now) keep.push(p);
      else if (!this.heroStopLaps.has(p.record.lap)) {
        this.deps.persist?.({ kind: 'pit_stop', record: p.record });
      }
    }
    this.pendingHeroStops = keep;
  }

  private onLap(lap: LapRecord): void {
    if (!lap.exclusions.includes('missing_data')) {
      this.heroLaps.add(lap.lap);
      this.deps.persist?.({ kind: 'lap', record: { ...lap, ...this.heroIdentity() } });
    }
    if (lap.lapTime !== null) {
      this.tireModel.onLapCompletion(
        lap.lapTime,
        lap.exclusions.includes('out_lap'),
        lap.exclusions.includes('in_lap')
      );
    }
    const sessionId = lap.sessionKey;
    const fuel = this.strategy.snapshot().fuel;
    this.deps.events
      .publish(
        {
          type: 'hero:lap_complete',
          sessionId,
          sessionTime: null,
          lapNumber: lap.lap,
          lapDistPct: null,
          payload: { ...lap }
        },
        sessionId,
        Date.now()
      )
      .catch(() => {});
    // Only a measured level raises the alarm: an estimate (no in-car fuel) is a planning aid, not a reading.
    if (fuel.source === 'live' && fuel.lapsOfFuel !== null && fuel.lapsOfFuel < 1) {
      this.deps.events
        .publish(
          {
            type: 'hero:fuel_critical',
            sessionId,
            sessionTime: null,
            lapNumber: lap.lap,
            lapDistPct: null,
            payload: { lapsOfFuel: fuel.lapsOfFuel, fuelLevel: fuel.level }
          },
          sessionId,
          Date.now()
        )
        .catch(() => {});
    }
    this.notify('lap');
  }

  private onPitStop(stop: PitStopRecord): void {
    this.heroStopLaps.add(stop.lap);
    this.deps.persist?.({ kind: 'pit_stop', record: { ...stop, ...this.heroIdentity() } });
    this.notify('pit_stop');
  }
}
