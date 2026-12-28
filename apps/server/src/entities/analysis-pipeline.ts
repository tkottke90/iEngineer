import type { StopHistory } from './strategy-engine.js';
import type {
  ConnectionEvent,
  LiveFrame,
  SessionEvent,
  SessionFrame,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import { SessionTracker, type SessionTransition } from './session-tracker.js';
import type { CarHistorySeed } from './car-history.js';
import { CarTracker, type IncidentSource } from './car-tracker.js';
import type { CheckpointStore, SessionIdentity } from './checkpoint-store.js';
import { SessionProcessor } from './session-processor.js';
import { SessionEventProcessor } from './session-event-processor.js';
import { GapModelEngine } from './gap-model.js';
import { CarAnalysis } from './car-analysis.js';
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

/** How one client's entry takes part in its session, as its `SessionContext` decided (Docs/Specs/per-car-analysis.md §1). */
export interface EntryRole {
  clientId: string;
  /** The field client: its entries drive the field, the session's identity and its store. */
  field: boolean;
  /** The car whose analysis this client feeds, or null. */
  carIdx: number | null;
  /** Whose the client's incident counters are. */
  incidents: IncidentSource;
}

export interface AnalysisPipelineDeps {
  /**
   * The session's store, written by its `SessionContext` before each handler runs: the pipeline reads receive times and
   * the session info there.
   */
  telemetry: TelemetryStore;
  /** The session's field client, for its recovery checkpoint (`SessionContext`). */
  fieldClient: () => string | null;
  /** The driver a session client has in the car now (`CarSources.claimedOccupant`), for occupancy. */
  claimedOccupant?: (carIdx: number, now: number) => string | null;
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
  /** A car's stored stints, stops and marks, for its next-stop prediction. */
  stopHistory?: (sessionKey: string, carIdx: number) => Promise<StopHistory>;
  /** Who is bound to the live session (Docs/Specs/session-bindings.md §2). */
  membership?: Pick<SessionMembership, 'onSessionStarted' | 'onSessionEnded' | 'onOccupancy'>;
  /**
   * The largest stint number already recorded per car for a session key (Docs/Specs/schedule-actuals.md §2), so a
   * key that comes back numbers on instead of overwriting its stints. Without it, numbering starts at 1 as before.
   */
  stintSeed?: (sessionKey: string) => Promise<Map<number, number>>;
  /** The drivers and starting positions already recorded for a session key (Docs/Specs/spotter-insights-views.md). */
  carHistory?: (sessionKey: string) => Promise<Map<number, CarHistorySeed>>;
}

/** How long a session's stint work waits for its seed before it numbers from what it has. */
const STINT_SEED_TIMEOUT_MS = 2_000;

/**
 * One session's analysis: session identity, then analysis and the race-state processors. Stream inputs stay separate:
 * live frames drive lap boundaries and pit state, session frames drive fuel and the field. Nothing here awaits
 * PostgreSQL; persistence is fire-and-forget.
 *
 * A port of the hub's `HubPipeline` (`pipeline/hub-pipeline.ts`). Decoding, the field client and each car's feeder
 * are decided before it (`SessionRouter`, `SessionContext`); the store and race state are its session's, injected.
 * Field work runs on the field client's entries; each analysed car's `CarAnalysis` on its feeder's.
 */
export class AnalysisPipeline {
  readonly tracker: SessionTracker;
  readonly gapModel = new GapModelEngine();
  /** Each analysed car's laps, fuel, tyres, incidents and signals, by car. */
  readonly analyses = new Map<number, CarAnalysis>();
  readonly sessionProcessor: SessionProcessor;
  readonly sessionEventProcessor: SessionEventProcessor;
  readonly cars: CarTracker;
  private readonly checkpoints: CheckpointStore;
  private readonly listeners = new Set<ChangeListener>();
  private readonly transitionListeners = new Set<(t: SessionTransition) => void>();
  private lastCamCarIdx: number | null | undefined;
  private lastCheckpointAt = 0;
  private checkpointDue = false;
  private persistedType: string | null = null;
  private readonly stopFuelSettings: (() => void) | undefined;

  /** The base of the identity checkpoint last saved, cleared when its session ends. */
  private identityBase: string | null = null;
  /** The session key whose planned end was sent. */
  private plannedEndFor: string | null = null;

  constructor(private readonly deps: AnalysisPipelineDeps) {
    this.tracker = new SessionTracker(deps.base ?? null);
    this.sessionProcessor = new SessionProcessor(
      deps.race,
      deps.events,
      {
        analysed: () => [...this.analyses.keys()],
        get: (carIdx) => this.analyses.get(carIdx) ?? null,
      },
      this.gapModel,
      deps.logger,
    );
    this.sessionEventProcessor = new SessionEventProcessor(
      deps.race,
      deps.events,
      deps.logger,
      (drivers) => this.sessionProcessor.seedFieldState(drivers),
    );
    this.checkpoints = deps.checkpoints;
    this.cars = new CarTracker(
      {
        persist: (record) => this.persistCarRecord(record),
        sampleIntervalS: deps.carSampleIntervalS ?? 5,
        claimedOccupant: deps.claimedOccupant,
      },
      deps.race,
    );
    // A saved setting for a car and track reaches the strategies at once.
    this.stopFuelSettings = deps.fuelSettings?.onChange((car, track, settings) => {
      for (const analysis of this.analyses.values())
        analysis.fuelSettingsChanged(car, track, settings);
    });
  }

  /** A car's analysis, or null for a car without one. */
  analysisOf(carIdx: number | null): CarAnalysis | null {
    return carIdx === null ? null : (this.analyses.get(carIdx) ?? null);
  }

  /** A car's analysis, made on its first client; a car joining mid-session starts in the current session. */
  private analysisFor(carIdx: number): CarAnalysis {
    let analysis = this.analyses.get(carIdx);
    if (!analysis) {
      analysis = new CarAnalysis({
        carIdx,
        race: this.deps.race,
        events: this.deps.events,
        logger: this.deps.logger,
        persist: this.deps.persist,
        safetyMarginLaps: this.deps.safetyMarginLaps,
        fuelSettings: this.deps.fuelSettings,
        history: this.deps.stopHistory,
        driverId: () => this.cars.occupantId(carIdx),
        notify: (reason) => this.notify(reason),
      });
      const key = this.tracker.currentKey;
      if (key) analysis.startSession(key);
      this.analyses.set(carIdx, analysis);
    }
    return analysis;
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

  /** A client's live frame; the field client's is already in the store. */
  async onLive(frame: LiveFrame, receivedAt: number, role: EntryRole): Promise<void> {
    if (role.field)
      this.applyTransition(
        this.tracker.onSessionNum(frame.sessionNum),
        this.deps.telemetry.sessionInfo,
      );
    if (role.carIdx !== null) this.analysisFor(role.carIdx).onLive(frame, receivedAt);
    this.cars.onClientLive(role.clientId, frame, receivedAt, role.incidents);
    if (role.field || role.carIdx !== null) this.notify('live');
    if (role.field) this.noteCamera(frame.camCarIdx);
  }

  /** Pushes `camera` when the car on camera changes (not on the first frame). */
  private noteCamera(camCarIdx: number | null | undefined): void {
    const idx = camCarIdx ?? null;
    const changed = this.lastCamCarIdx !== undefined && this.lastCamCarIdx !== idx;
    this.lastCamCarIdx = idx;
    if (changed) this.notify('camera');
  }

  /** A client's session frame; the field client's is already in the store. */
  async onSession(frame: SessionFrame, receivedAt: number, role: EntryRole): Promise<void> {
    if (role.carIdx !== null) this.analysisFor(role.carIdx).onSession(frame, receivedAt);
    if (role.field) {
      const t = this.deps.telemetry;
      const live = t.freshLive(receivedAt);
      await this.sessionProcessor.onSessionFrame(frame, live, t.sessionInfo);
      this.notePlannedEnd(frame, t.sessionInfo);
      this.cars.onSession(frame, live, receivedAt);
      this.checkpointCars(receivedAt);
    }
    for (const analysis of this.analyses.values()) analysis.flushStops(receivedAt);
    if (role.field || role.carIdx !== null) this.notify('session');
  }

  /**
   * The Race session's own end (Docs/Specs/schedule-forecast.md §2): the first frame carrying a time remaining sets
   * it, once per session key. A schedule's forecast holds the race end there.
   */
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

  /** The field client's session event, already in the store. */
  async onSessionEvent(event: SessionEvent): Promise<void> {
    this.applyTransition(this.tracker.onSessionEvent(event), event);
    this.noteSessionType(event);
    const key = this.tracker.currentKey;
    this.deps.telemetry.setSessionKey(key);
    this.cars.onSessionEvent(event);
    await this.sessionEventProcessor.apply(event, key);
    this.notify('session_event');
  }

  /** The active session event of the client feeding a car: its tank, car and fuel setting. */
  onCarEvent(carIdx: number, event: SessionEvent): void {
    this.analysisFor(carIdx).setSourceEvent(event);
  }

  /** A connection event from the field client, or the last client's disconnect, already in the store. */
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
      for (const analysis of this.analyses.values()) analysis.restore(id.key);
      this.cars.start(id.key);
      this.cars.restore(await this.checkpoints.loadCars(id.key));
      // The checkpoint can trail the stints written after it; the recorded ones settle it.
      this.cars.seed(id.key, await this.stintSeedOf(id.key));
      this.seedHistory(id.key);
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
      return await Promise.race([seed(sessionKey), late]);
    } catch (err) {
      this.deps.logger.warn('Reading the recorded stints failed; numbering from 1', {
        sessionKey,
        error: String(err),
      });
      return new Map();
    } finally {
      clearTimeout(timer);
    }
  }

  /** Merged whenever it arrives: nothing waits on it. */
  private seedHistory(sessionKey: string): void {
    this.deps
      .carHistory?.(sessionKey)
      .then((cars) => this.cars.seedHistory(sessionKey, cars))
      .catch((err) =>
        this.deps.logger.warn('Reading the recorded car history failed', {
          sessionKey,
          error: String(err),
        }),
      );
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
      for (const analysis of this.analyses.values()) analysis.flushStops(Infinity);
      const base = this.identityBase;
      this.identityBase = null;
      (base ? this.checkpoints.clearIdentity(base) : Promise.resolve())
        .then(() => this.checkpoints.expireCars(t.ended!))
        .catch((err) => logger.warn('Checkpoint cleanup failed', { error: String(err) }));
      for (const analysis of this.analyses.values()) analysis.endSession();
      logger.info('Session closed', { sessionKey: t.ended });
    }
    if (t.started) {
      for (const analysis of this.analyses.values()) analysis.startSession(t.started);
      this.cars.start(t.started, { seeding: this.deps.stintSeed !== undefined });
      const started = t.started;
      void this.stintSeedOf(started).then((lastNos) => this.cars.seed(started, lastNos));
      this.seedHistory(started);
      this.checkpointDue = false;
      const identity = this.tracker.identity();
      if (identity) {
        this.identityBase = identity.base;
        this.checkpoints
          .saveIdentity({ ...identity, clientId: this.deps.fieldClient() })
          .catch((err) => logger.warn('Identity checkpoint failed', { error: String(err) }));
      }
      this.persistedType = null;
      this.sessionProcessor.reset();
      this.gapModel.reset();
      race.reset();
      this.persistSession(t.started, info);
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

  /**
   * Writes the session's row. `info` can still describe the session before this one (SessionNum moved first), so its
   * type is left out then; the client's next event fills it in.
   */
  private persistSession(sessionKey: string, info: SessionEvent | null): void {
    const num = this.tracker.identity()?.sessionNum;
    const stale = info?.session_num !== undefined && info.session_num !== num;
    const sessionType = stale ? null : (info?.session_type ?? null);
    this.persistedType = sessionType;
    this.deps.persist?.({
      kind: 'session_start',
      sessionKey,
      startedAt: Date.now(),
      subSessionId: info?.sub_session_id || null,
      sessionId: info?.session_id || null,
      sessionNum: this.deps.telemetry.live?.sessionNum ?? null,
      trackName: info?.track_name ?? null,
      carName: info?.player_car_name ?? null,
      sessionType,
    });
  }

  /** Corrects the row's type once an event says it is for this very session. An older client cannot say. */
  private noteSessionType(event: SessionEvent): void {
    const id = this.tracker.identity();
    if (!id || !event.active || event.session_num !== id.sessionNum) return;
    if (!event.session_type || event.session_type === this.persistedType) return;
    this.persistSession(id.key, event);
  }

  /** Updates the membership, then tells the transition listeners. Never awaited: the live path does not wait. */
  private async afterTransition(t: SessionTransition): Promise<void> {
    const { membership, logger } = this.deps;
    await Promise.all([
      t.ended ? membership?.onSessionEnded(t.ended) : undefined,
      t.started ? membership?.onSessionStarted(t.started) : undefined,
    ]);
    for (const listener of this.transitionListeners) {
      try {
        listener(t);
      } catch (err) {
        logger.warn('A session transition listener failed', { error: String(err) });
      }
    }
  }

  /** `CarTracker`'s records: an analysed car's go through its analysis's merge; everything else passes through. */
  private persistCarRecord(r: PersistRecord): void {
    if (
      (r.kind === 'lap' || r.kind === 'pit_stop') &&
      this.analyses.get(r.record.carIdx)?.takeCarRecord(r)
    )
      return;
    if (r.kind === 'stint') this.analyses.get(r.carIdx)?.noteStint(r);
    // A linked driver taking a car joins the session's members before the occupancy is queued.
    if (r.kind === 'occupancy') void this.deps.membership?.onOccupancy(r);
    this.deps.persist?.(r);
  }
}
