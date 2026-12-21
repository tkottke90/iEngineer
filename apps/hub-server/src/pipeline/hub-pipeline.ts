import type Redis from 'ioredis';
import type {
  ConnectionEvent,
  CarPitStopRecord,
  LapRecord,
  PitStopRecord,
  SessionEvent,
  SessionFrame,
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

/** Stands in for a client that predates `_client` / `client_id`. */
const LEGACY_CLIENT = 'legacy';
/** An accepted client silent for this long gives way to the next one that sends. */
const CLIENT_STALE_MS = 5_000;

/** Why the pipeline asks the realtime layer to push an update. */
export type ChangeReason =
  | 'live'
  | 'session'
  | 'session_event'
  | 'connection'
  | 'lap'
  | 'pit_stop'
  /** The camera moved to another car (from telemetry, not from a command). */
  | 'camera';

export interface HubPipelineDeps {
  commandConn: Redis;
  /** Persistence sink; must not block (PersistenceQueue.enqueue). */
  persist?: (record: PersistRecord) => void;
  /** Called after state changes; the realtime layer throttles. */
  notify?: (reason: ChangeReason) => void;
  safetyMarginLaps?: number;
  /** Seconds between per-car samples (0 = off). Default 5. */
  carSampleIntervalS?: number;
  /**
   * The largest stint number already recorded per car for a session key (Docs/Specs/schedule-actuals.md §2), so a
   * key that comes back numbers on instead of overwriting its stints. Without it, numbering starts at 1 as before.
   */
  stintSeed?: (sessionKey: string) => Promise<Map<number, number>>;
}

/** How long a session's stint work waits for its seed before it numbers from what it has. */
const STINT_SEED_TIMEOUT_MS = 2_000;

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
  private lastCamCarIdx: number | null | undefined;
  /** The session key whose planned end was sent. */
  private plannedEndFor: string | null = null;
  private lastCheckpointAt = 0;
  private checkpointDue = false;
  /** Laps and pit-stop laps `StrategyEngine` wrote for the player's car this session. */
  private readonly heroLaps = new Set<number>();
  private readonly heroStopLaps = new Set<number>();
  private pendingHeroStops: Array<{ due: number; record: CarPitStopRecord }> = [];
  /**
   * Until per-car analysis exists, one client at a time drives the pipeline:
   * the first to send, sticky until it goes silent. Other clients are only
   * recorded in the store.
   */
  private accepted: { id: string; lastSeen: number } | null = null;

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
      persist: (record) => this.persistCarRecord(record),
      sampleIntervalS: deps.carSampleIntervalS ?? 5,
    });
  }

  /** True when this client's entry should drive the pipeline. */
  private accept(clientId: string | null | undefined, now: number): boolean {
    const id = clientId || LEGACY_CLIENT;
    const a = this.accepted;
    if (!a || a.id === id || now - a.lastSeen > CLIENT_STALE_MS) {
      this.accepted = { id, lastSeen: now };
      return true;
    }
    return false;
  }

  async onLive(payload: string): Promise<void> {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = Date.now();
    const frame = toLiveFrame(raw, receivedAt);
    store.recordClient(
      frame.clientId || LEGACY_CLIENT,
      { live: frame, liveReceivedAt: receivedAt },
      receivedAt,
    );
    if (!this.accept(frame.clientId, receivedAt)) return;
    store.setLive(frame, receivedAt);
    this.applyTransition(
      this.tracker.onSessionNum(frame.sessionNum),
      store.getTelemetryState().sessionInfo,
    );
    this.strategy.onLive(frame, receivedAt);
    this.liveProcessor.onFrame(frame);
    this.cars.onLive(frame, receivedAt);
    this.deps.notify?.('live');
    this.noteCamera(frame.camCarIdx);
  }

  /** Pushes `camera` when the car on camera changes (not on the first frame). */
  private noteCamera(camCarIdx: number | null | undefined): void {
    const idx = camCarIdx ?? null;
    const changed = this.lastCamCarIdx !== undefined && this.lastCamCarIdx !== idx;
    this.lastCamCarIdx = idx;
    if (changed) this.deps.notify?.('camera');
  }

  async onSession(payload: string): Promise<void> {
    const raw = parseRawFrame(payload);
    if (!raw) return;
    const receivedAt = Date.now();
    const frame = toSessionFrame(raw, receivedAt);
    store.recordClient(
      frame.clientId || LEGACY_CLIENT,
      { session: frame, sessionReceivedAt: receivedAt },
      receivedAt,
    );
    if (!this.accept(frame.clientId, receivedAt)) return;
    store.setSessionFrame(frame, receivedAt);
    this.strategy.onSession(frame, receivedAt);
    const t = store.getTelemetryState();
    await this.sessionProcessor.onSessionFrame(frame, t.live);
    this.notePlannedEnd(frame, t.sessionInfo);
    this.cars.onSession(frame, t.live, t.liveReceivedAt, receivedAt);
    this.checkpointCars(receivedAt);
    this.flushHeroStops(receivedAt);
    this.deps.notify?.('session');
  }

  /** The Race session's own end: the first frame carrying a time remaining sets it, once per session key. */
  private notePlannedEnd(frame: SessionFrame, info: SessionEvent | null): void {
    const key = this.tracker.currentKey;
    if (key === null || key === this.plannedEndFor) return;
    if (info?.session_type !== 'Race' || frame.sessionTimeRemain === null) return;
    this.plannedEndFor = key;
    this.deps.persist?.({
      kind: 'session_planned_end',
      sessionKey: key,
      plannedEndAt: frame.ts + frame.sessionTimeRemain * 1000,
    });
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
    const now = Date.now();
    store.recordClient(
      event.client_id || LEGACY_CLIENT,
      { sessionInfo: event.active ? event : null },
      now,
    );
    if (!this.accept(event.client_id, now)) return;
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
    const now = Date.now();
    store.recordClient(event.client_id || LEGACY_CLIENT, { iracingConnected: connected }, now);
    if (!this.accept(event.client_id, now)) return;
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
      // The checkpoint can trail the stints written after it; the recorded ones settle it.
      this.cars.seed(id.key, await this.stintSeedOf(id.key));
      logger.info('[hub] Recovered session after restart', { sessionKey: id.key });
    } catch (err) {
      logger.warn('[hub] Session recovery failed; starting clean', { error: String(err) });
    }
  }

  /** The recorded stint numbers for a session key, or none when they cannot be read in time. Never throws. */
  private async stintSeedOf(sessionKey: string): Promise<Map<number, number>> {
    const seed = this.deps.stintSeed;
    if (!seed) return new Map();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), STINT_SEED_TIMEOUT_MS);
      timer.unref?.();
    });
    try {
      // The checkpoint covers stints still in the persistence queue, which the table does not have yet.
      const [recorded, cars] = await Promise.race([
        Promise.all([seed(sessionKey), this.checkpoints.loadCars(sessionKey)]),
        late,
      ]);
      for (const [carIdx, e] of cars) {
        recorded.set(carIdx, Math.max(recorded.get(carIdx) ?? 0, e.lastStintNo));
      }
      return recorded;
    } catch (err) {
      logger.warn('[hub] Reading the recorded stints failed; numbering from 1', {
        sessionKey,
        error: String(err),
      });
      return new Map();
    } finally {
      clearTimeout(timer);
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
      this.flushHeroStops(Infinity);
      this.checkpoints
        .clearIdentity()
        .then(() => this.checkpoints.expireCars(t.ended!))
        .catch((err) => logger.warn('[hub] Checkpoint cleanup failed', { error: String(err) }));
      this.strategy.endSession();
      logger.info('[hub] Session closed', { sessionKey: t.ended });
    }
    if (t.started) {
      this.strategy.startSession(t.started);
      this.cars.start(t.started, { seeding: this.deps.stintSeed !== undefined });
      const started = t.started;
      void this.stintSeedOf(started).then((lastNos) => this.cars.seed(started, lastNos));
      this.heroLaps.clear();
      this.heroStopLaps.clear();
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

  /**
   * The player's car has two writers. `StrategyEngine` (live frames, fuel and
   * exclusions) wins when its record is sound; `CarTracker` (iRacing's own lap
   * times, no fuel) keeps the lap when the live stream had a gap, which is what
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
    this.heroStopLaps.add(stop.lap);
    this.deps.persist?.({ kind: 'pit_stop', record: { ...stop, ...this.heroIdentity() } });
    this.deps.notify?.('pit_stop');
  }
}
