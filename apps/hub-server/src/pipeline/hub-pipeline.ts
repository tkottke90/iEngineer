import type Redis from 'ioredis';
import type {
  ConnectionEvent,
  LapRecord,
  PitStopRecord,
  SessionEvent,
} from '@iracing-engineer/types';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../telemetry/decode.js';
import { SessionTracker, type SessionTransition } from '../session/session-tracker.js';
import { StrategyEngine } from '../analysis/strategy-engine.js';
import { CarTracker } from '../cars/car-tracker.js';
import { CheckpointStore } from '../cars/checkpoint.js';
import { SessionProcessor } from './session-processor.js';
import { SessionEventProcessor } from './session-event-processor.js';
import { LiveProcessor } from './live-processor.js';
import { publishEvent } from './event-bus.js';
import { FuelModelEngine } from '../models/fuel-model.js';
import { TireModelEngine } from '../models/tire-model.js';
import { GapModelEngine } from '../models/gap-model.js';
import * as raceState from '../state/race-state.js';
import * as store from '../state/telemetry-store.js';
import type { PersistRecord } from '../persistence/records.js';
import { logger } from '../logger.js';

/** Why the pipeline asks the realtime layer to push an update. */
export type ChangeReason = 'live' | 'session' | 'session_event' | 'connection' | 'lap' | 'pit_stop';

export interface HubPipelineDeps {
  commandConn: Redis;
  /** Persistence sink; must not block (PersistenceQueue.enqueue). */
  persist?: (record: PersistRecord) => void;
  /** Called after state changes; the realtime layer throttles. */
  notify?: (reason: ChangeReason) => void;
  safetyMarginLaps?: number;
  /** Seconds between per-car samples (0 = off). Default 5. */
  carSampleIntervalS?: number;
}

/**
 * Routes each stream's entries through decode → session identity → analysis
 * and the race-state processors. Stream inputs stay separate: live frames
 * drive lap boundaries and pit state, session frames drive fuel and the field.
 * Nothing here awaits PostgreSQL; persistence is fire-and-forget.
 */
export class HubPipeline {
  readonly tracker = new SessionTracker();
  readonly fuelModel = new FuelModelEngine();
  readonly tireModel = new TireModelEngine();
  readonly gapModel = new GapModelEngine();
  readonly strategy: StrategyEngine;
  readonly sessionProcessor: SessionProcessor;
  readonly sessionEventProcessor: SessionEventProcessor;
  readonly liveProcessor: LiveProcessor;
  readonly cars: CarTracker;
  private readonly checkpoints: CheckpointStore;
  private lastCheckpointAt = 0;
  private checkpointDue = false;

  constructor(private readonly deps: HubPipelineDeps) {
    this.strategy = new StrategyEngine(
      { fuelModel: this.fuelModel, safetyMarginLaps: deps.safetyMarginLaps },
      { onLap: (lap) => this.onLap(lap), onPitStop: (stop) => this.onPitStop(stop) },
    );
    this.sessionProcessor = new SessionProcessor(
      deps.commandConn,
      this.fuelModel,
      this.tireModel,
      this.gapModel,
    );
    this.sessionEventProcessor = new SessionEventProcessor(deps.commandConn, (drivers) =>
      this.sessionProcessor.seedFieldState(drivers),
    );
    this.liveProcessor = new LiveProcessor(deps.commandConn);
    this.checkpoints = new CheckpointStore(deps.commandConn);
    this.cars = new CarTracker({
      persist: (record) => deps.persist?.(record),
      sampleIntervalS: deps.carSampleIntervalS ?? 5,
    });
  }

  async onLive(payload: string): Promise<void> {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = Date.now();
    const frame = toLiveFrame(raw, receivedAt);
    store.setLive(frame, receivedAt);
    this.applyTransition(
      this.tracker.onSessionNum(frame.sessionNum),
      store.getTelemetryState().sessionInfo,
    );
    this.strategy.onLive(frame, receivedAt);
    this.liveProcessor.onFrame(frame);
    this.cars.onLive(frame, receivedAt);
    this.deps.notify?.('live');
  }

  async onSession(payload: string): Promise<void> {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = Date.now();
    const frame = toSessionFrame(raw, receivedAt);
    store.setSessionFrame(frame, receivedAt);
    this.strategy.onSession(frame, receivedAt);
    const t = store.getTelemetryState();
    await this.sessionProcessor.onSessionFrame(frame, t.live);
    this.cars.onSession(frame, t.live, t.liveReceivedAt, receivedAt);
    this.checkpointCars(receivedAt);
    this.deps.notify?.('session');
  }

  async onSessionEvent(payload: string): Promise<void> {
    let event: SessionEvent;
    try {
      event = JSON.parse(payload) as SessionEvent;
    } catch (err) {
      logger.error('[hub] Failed to parse session event', {
        error: String(err),
        snippet: payload.slice(0, 200),
      });
      return;
    }
    this.applyTransition(this.tracker.onSessionEvent(event), event);
    const key = this.tracker.currentKey;
    store.setSessionInfo(event.active ? event : null, key);
    this.cars.onSessionEvent(event);
    if (event.active) {
      this.strategy.setTankCapacity(event.fuel_max_ltr, event.max_fuel_pct);
      store.setConnection(true);
    }
    await this.sessionEventProcessor.apply(event, key);
    this.deps.notify?.('session_event');
  }

  async onConnectionEvent(payload: string): Promise<void> {
    let event: ConnectionEvent;
    try {
      event = JSON.parse(payload) as ConnectionEvent;
    } catch {
      return;
    }
    const connected = event.status === 'Connected';
    store.setConnection(connected, event.ts);
    if (!connected) {
      this.applyTransition(this.tracker.onDisconnect(), null);
      store.setSessionInfo(null, null);
    }
    this.deps.notify?.('connection');
  }

  /**
   * Carry on the session this hub was in before it restarted. Call once, before
   * the stream consumers start: they then replay the latest session event and
   * live frames into the restored session instead of opening a new one.
   */
  async recover(): Promise<void> {
    try {
      const id = await this.checkpoints.loadIdentity();
      if (!id) return;
      this.tracker.restore(id);
      this.strategy.startSession(id.key);
      this.cars.start(id.key);
      this.cars.restore(await this.checkpoints.loadCars(id.key));
      logger.info('[hub] Recovered session after restart', { sessionKey: id.key });
    } catch (err) {
      logger.warn('[hub] Session recovery failed; starting clean', { error: String(err) });
    }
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
      .catch((err) => logger.warn('[hub] Car checkpoint failed', { error: String(err) }));
  }

  private applyTransition(t: SessionTransition, info: SessionEvent | null): void {
    if (t.ended) {
      this.deps.persist?.({ kind: 'session_end', sessionKey: t.ended, endedAt: Date.now() });
      this.cars.end();
      this.checkpoints
        .clearIdentity()
        .then(() => this.checkpoints.expireCars(t.ended!))
        .catch((err) => logger.warn('[hub] Checkpoint cleanup failed', { error: String(err) }));
      this.strategy.endSession();
      logger.info('[hub] Session closed', { sessionKey: t.ended });
    }
    if (t.started) {
      this.strategy.startSession(t.started);
      this.cars.start(t.started);
      this.checkpointDue = false;
      const identity = this.tracker.identity();
      if (identity) {
        this.checkpoints
          .saveIdentity(identity)
          .catch((err) => logger.warn('[hub] Identity checkpoint failed', { error: String(err) }));
      }
      this.sessionProcessor.reset();
      this.liveProcessor.reset();
      this.tireModel.reset();
      this.gapModel.reset();
      raceState.resetRaceState();
      const live = store.getTelemetryState().live;
      this.deps.persist?.({
        kind: 'session_start',
        sessionKey: t.started,
        startedAt: Date.now(),
        subSessionId: info?.sub_session_id || null,
        sessionId: info?.session_id || null,
        sessionNum: live?.sessionNum ?? null,
        trackName: info?.track_name ?? null,
        carName: info?.player_car_name ?? null,
        sessionType: info?.session_type ?? null,
      });
      logger.info('[hub] Session opened', { sessionKey: t.started });
      // A SessionNum change can open a session without a new session event:
      // re-apply the last known session info under the new key.
      if (info?.active) {
        this.sessionEventProcessor
          .apply(info, t.started)
          .catch((err) =>
            logger.error('[hub] Failed to apply session info', { error: String(err) }),
          );
      }
    }
    if (t.started || t.ended) {
      store.setSessionInfo(store.getTelemetryState().sessionInfo, this.tracker.currentKey);
    }
  }

  /** The player's car and, once known, its driver. -1 = the player's car index was not reported. */
  private heroIdentity(): { carIdx: number; driverId: string | null } {
    const carIdx = store.getTelemetryState().live?.playerCarIdx ?? -1;
    return { carIdx, driverId: this.cars.occupantId(carIdx) };
  }

  private onLap(lap: LapRecord): void {
    this.deps.persist?.({ kind: 'lap', record: { ...lap, ...this.heroIdentity() } });
    if (lap.lapTime !== null) {
      this.tireModel.onLapCompletion(
        lap.lapTime,
        lap.exclusions.includes('out_lap'),
        lap.exclusions.includes('in_lap'),
      );
    }
    const sessionId = lap.sessionKey;
    const fuel = this.strategy.snapshot().fuel;
    publishEvent(
      {
        type: 'hero:lap_complete',
        sessionId,
        sessionTime: 0,
        lapNumber: lap.lap,
        lapDistPct: 0,
        payload: { ...lap },
      },
      this.deps.commandConn,
      sessionId,
      Date.now(),
    ).catch(() => {});
    if (fuel.lapsOfFuel !== null && fuel.lapsOfFuel < 1) {
      publishEvent(
        {
          type: 'hero:fuel_critical',
          sessionId,
          sessionTime: 0,
          lapNumber: lap.lap,
          lapDistPct: 0,
          payload: { lapsOfFuel: fuel.lapsOfFuel, fuelLevel: fuel.level },
        },
        this.deps.commandConn,
        sessionId,
        Date.now(),
      ).catch(() => {});
    }
    this.deps.notify?.('lap');
  }

  private onPitStop(stop: PitStopRecord): void {
    this.deps.persist?.({ kind: 'pit_stop', record: { ...stop, ...this.heroIdentity() } });
    this.deps.notify?.('pit_stop');
  }
}
