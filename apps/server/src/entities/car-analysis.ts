import type {
  CarPitStopRecord,
  CarState,
  HeroState,
  LapRecord,
  LiveFrame,
  PitStopRecord,
  SessionEvent,
  SessionFrame,
  StopMark,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import { StrategyEngine, type StopHistory } from './strategy-engine.js';
import type { StintRow } from './next-stop.js';
import { FuelModelEngine } from './fuel-model.js';
import { TireModelEngine } from './tire-model.js';
import { LiveProcessor } from './live-processor.js';
import { LIVE_STALE_MS } from './telemetry-store.js';
import type { RaceState } from './race-state.js';
import type { RaceEventPublisher } from './race-event-publisher.js';
import type { FuelSettingsStore } from './fuel-settings.js';
import type { PersistRecord, StintRecord } from '../types/persist-records.js';

/** Publishes one race event for the session processor's cycle (its session, time and clock). */
export type EmitEvent = (
  type: Parameters<RaceEventPublisher['publish']>[0]['type'],
  lapNumber: number | null,
  lapDistPct: number | null,
  payload: Record<string, unknown>,
  /** The car the event is about; default: the payload's `carIdx`. */
  carIdx?: number | null,
) => Promise<unknown>;

export interface CarAnalysisDeps {
  carIdx: number;
  race: RaceState;
  events: RaceEventPublisher;
  logger: NamespacedLogger;
  /** Persistence sink; must not block (PersistenceQueue.enqueue). */
  persist?: (record: PersistRecord) => void;
  safetyMarginLaps?: number;
  fuelSettings?: Pick<FuelSettingsStore, 'get' | 'load'>;
  /** What PostgreSQL holds of this car's stops; read off the live path. */
  history?: (sessionKey: string, carIdx: number) => Promise<StopHistory>;
  /** The car's driver now, once known, for the records this analysis writes. */
  driverId: () => string | null;
  /** Tells the session's change listeners. */
  notify: (reason: 'lap' | 'pit_stop') => void;
}

/**
 * The analysis of one car fed by its client's in-car data (Docs/Specs/per-car-analysis.md §2): its laps, fuel and pit
 * stops (`StrategyEngine`), the fuel and tyre models, incident detection, the pit window and pace signals, and the
 * car's hero snapshot. Field-wide work stays in the session's `SessionProcessor`.
 */
export class CarAnalysis {
  readonly carIdx: number;
  readonly fuelModel = new FuelModelEngine();
  readonly tireModel = new TireModelEngine();
  readonly strategy: StrategyEngine;
  readonly liveProcessor: LiveProcessor;
  /** Laps and pit-stop laps `StrategyEngine` wrote for this car this session. */
  private readonly laps = new Set<number>();
  private readonly stopLaps = new Set<number>();
  private pendingStops: Array<{ due: number; record: CarPitStopRecord }> = [];
  private readonly stints = new Map<number, StintRow>();
  private readonly stopDurations = new Map<number, number>();
  private readonly marks = new Map<number, StopMark>();
  private earlier: StopHistory['earlier'] = { fuelPerLap: null, lapTime: null };
  /** The car and track whose fuel setting the strategy has, `car\0track`. */
  private fuelSettingsKey: string | null = null;
  private prevPitWindowOpen = false;
  private prevDegradationSignal = 'nominal';
  private live: LiveFrame | null = null;
  private liveReceivedAt: number | null = null;
  private session: SessionFrame | null = null;
  private sessionReceivedAt: number | null = null;
  /** The feeding client's latest session event: this car's tank, name and the session as its client sees it. */
  private sourceEvent: SessionEvent | null = null;

  constructor(private readonly deps: CarAnalysisDeps) {
    this.carIdx = deps.carIdx;
    this.strategy = new StrategyEngine(
      {
        fuelModel: this.fuelModel,
        safetyMarginLaps: deps.safetyMarginLaps,
        carIdx: deps.carIdx,
        history: () => ({
          stints: [...this.stints.values()],
          stopDurations: this.stopDurations,
          marks: this.marks,
          earlier: this.earlier,
        }),
      },
      { onLap: (lap) => this.onLap(lap), onPitStop: (stop) => this.onPitStop(stop) },
    );
    this.liveProcessor = new LiveProcessor(deps.race, deps.events, deps.carIdx);
  }

  onLive(frame: LiveFrame, receivedAt: number): void {
    this.live = frame;
    this.liveReceivedAt = receivedAt;
    this.strategy.onLive(frame, receivedAt);
    this.liveProcessor.onFrame(frame);
  }

  onSession(frame: SessionFrame, receivedAt: number): void {
    this.session = frame;
    this.sessionReceivedAt = receivedAt;
    this.strategy.onSession(frame, receivedAt);
  }

  /** The session event of the car's client: its tank, its car index and its car's fuel setting. */
  setSourceEvent(event: SessionEvent): void {
    this.sourceEvent = event;
    this.strategy.setTankCapacity(event.fuel_max_ltr, event.max_fuel_pct);
    this.strategy.setPlayerCarIdx(event.player_car_idx);
    this.applyFuelSettings(event);
  }

  /** The feeding client's latest frames and session event: the car's own telemetry, for its views. */
  frames(): {
    live: LiveFrame | null;
    liveReceivedAt: number | null;
    session: SessionFrame | null;
    sessionReceivedAt: number | null;
    sessionInfo: SessionEvent | null;
  } {
    return {
      live: this.live,
      liveReceivedAt: this.liveReceivedAt,
      session: this.session,
      sessionReceivedAt: this.sessionReceivedAt,
      sessionInfo: this.sourceEvent,
    };
  }

  /** A saved fuel setting reaches the strategy at once when it is this car's car and track. */
  fuelSettingsChanged(
    car: string,
    track: string,
    settings: Parameters<StrategyEngine['setFuelSettings']>[0],
  ): void {
    if (this.fuelSettingsKey === `${car}\u0000${track}`) this.strategy.setFuelSettings(settings);
  }

  /** The tyres changed at a pit exit (the field arrays' edge). */
  onPitExit(compound: string | null): void {
    this.tireModel.onPitStop(compound);
  }

  /**
   * The car's hero snapshot: its field entry plus the car data of its latest session frame and the live frame fresh at
   * that frame. Unknown is null, never 0.
   */
  heroState(field: CarState): HeroState {
    const s = this.session;
    const at = this.sessionReceivedAt;
    const live =
      this.live &&
      this.liveReceivedAt !== null &&
      at !== null &&
      at - this.liveReceivedAt <= LIVE_STALE_MS
        ? this.live
        : null;
    return {
      ...field,
      fuelLevel: s?.fuelLevel ?? null,
      fuelUsePerHour: s?.fuelUsePerHour ?? null,
      brake: live?.brake ?? null,
      throttle: live?.throttle ?? null,
      latAccel: live?.latAccel ?? null,
      longAccel: live?.longAccel ?? null,
      speed: live?.speed ?? null,
      gear: live?.gear ?? null,
      waterTemp: s?.waterTemp ?? null,
      oilTemp: s?.oilTemp ?? null,
      incidentCount: s?.incidentCount ?? null,
      lapDeltaToBest: s?.lapDeltaToBestLap ?? null,
      lapCurrentTime: s?.lapCurrentLapTime ?? null,
    };
  }

  /** Pit window: fuel is sufficient to finish AND tyres have aged/degraded. An unknown deficit keeps it closed. */
  pitWindowOpen(): boolean {
    const fuel = this.fuelModel.getSnapshot();
    const tire = this.tireModel.getSnapshot();
    return (
      fuel.fuelDeficit !== null &&
      fuel.fuelDeficit <= 0 &&
      (tire.degradationSignal !== 'nominal' || tire.lapAge > 5)
    );
  }

  /** The pit window and pace signals, with their events on a change. Returns whether the pit window is open. */
  async evaluateSignals(emit: EmitEvent, lap: number | null): Promise<boolean> {
    const pitWindowOpen = this.pitWindowOpen();
    if (pitWindowOpen && !this.prevPitWindowOpen) {
      const fuel = this.fuelModel.getSnapshot();
      const tire = this.tireModel.getSnapshot();
      await emit(
        'hero:pit_window_open',
        lap,
        null,
        { lapAge: tire.lapAge, fuelDeficit: fuel.fuelDeficit },
        this.carIdx,
      );
    }
    this.prevPitWindowOpen = pitWindowOpen;

    const tireSnap = this.tireModel.getSnapshot();
    if (
      tireSnap.degradationSignal !== this.prevDegradationSignal &&
      (tireSnap.degradationSignal === 'watch' || tireSnap.degradationSignal === 'critical')
    ) {
      await emit(
        'hero:pace_degradation',
        lap,
        null,
        { signal: tireSnap.degradationSignal, trend: tireSnap.paceDegradationTrend },
        this.carIdx,
      );
    }
    this.prevDegradationSignal = tireSnap.degradationSignal;
    return pitWindowOpen;
  }

  /**
   * This car has two writers. `StrategyEngine` (live frames, fuel and exclusions) wins when its record is sound;
   * `CarTracker` (iRacing's own lap times, no fuel) keeps the lap when the live stream had a gap, which is what the
   * driver leaving the car looks like. Returns true when it took the record (dropped, or held for a frame).
   */
  takeCarRecord(r: PersistRecord): boolean {
    if (r.kind === 'pit_stop') this.stopDurations.set(r.record.lap, r.record.durationS);
    if (r.kind === 'lap' && this.laps.has(r.record.lap)) return true;
    if (r.kind === 'pit_stop') {
      // StrategyEngine's record of the same stop may land a frame later.
      this.pendingStops.push({ due: Date.now() + 500, record: r.record });
      return true;
    }
    return false;
  }

  /** `CarTracker`'s stint records: the stints the next stop is predicted from. */
  noteStint({ stintNo, startLap, endLap, closedReason }: StintRecord): void {
    this.stints.set(stintNo, { stintNo, startLap, endLap, closedReason });
  }

  /** A stop mark set or cleared by a user. */
  setMark(lap: number, mark: StopMark | null): void {
    // There is one typed-in last stop per car.
    if (mark?.mark === 'entered')
      for (const [l, m] of this.marks) if (m.mark === 'entered') this.marks.delete(l);
    if (mark) this.marks.set(lap, mark);
    else this.marks.delete(lap);
    this.deps.notify('pit_stop');
  }

  /** Fills in what PostgreSQL holds; anything seen live since wins. Never throws, never awaited on the live path. */
  async loadHistory(sessionKey: string): Promise<void> {
    if (!this.deps.history) return;
    try {
      const stored = await this.deps.history(sessionKey, this.carIdx);
      if (this.strategy.currentSessionKey !== sessionKey) return;
      for (const s of stored.stints) if (!this.stints.has(s.stintNo)) this.stints.set(s.stintNo, s);
      for (const [lap, d] of stored.stopDurations)
        if (!this.stopDurations.has(lap)) this.stopDurations.set(lap, d);
      for (const [lap, m] of stored.marks) if (!this.marks.has(lap)) this.marks.set(lap, m);
      this.earlier = stored.earlier;
      this.deps.notify('pit_stop');
    } catch (err) {
      this.deps.logger.warn('Reading the stop history failed', {
        sessionKey,
        error: String(err),
      });
    }
  }

  /** Writes `CarTracker`'s held stops that `StrategyEngine` did not record by now. */
  flushStops(now: number): void {
    if (!this.pendingStops.length) return;
    const keep: typeof this.pendingStops = [];
    for (const p of this.pendingStops) {
      if (p.due > now) keep.push(p);
      else if (!this.stopLaps.has(p.record.lap))
        this.deps.persist?.({ kind: 'pit_stop', record: p.record });
    }
    this.pendingStops = keep;
  }

  /** A new session: per-session state is discarded; the tank, car and fuel setting stay. */
  startSession(sessionKey: string): void {
    this.forgetStops();
    this.strategy.startSession(sessionKey);
    void this.loadHistory(sessionKey);
    this.laps.clear();
    this.stopLaps.clear();
    this.liveProcessor.reset();
    this.tireModel.reset();
    this.prevPitWindowOpen = false;
    this.prevDegradationSignal = 'nominal';
  }

  /** Carries on a restored session, with nothing of its laps known. */
  restore(sessionKey: string): void {
    this.strategy.startSession(sessionKey);
    void this.loadHistory(sessionKey);
  }

  endSession(): void {
    this.forgetStops();
    this.strategy.endSession();
  }

  private forgetStops(): void {
    this.stints.clear();
    this.stopDurations.clear();
    this.marks.clear();
    this.earlier = { fuelPerLap: null, lapTime: null };
  }

  /**
   * The fuel setting follows the car and track: the cached value at once, then PostgreSQL's when it answers (if the car
   * and track are still the same). Never awaited: PostgreSQL stays off the live path.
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

  private onLap(lap: LapRecord): void {
    if (!lap.exclusions.includes('missing_data')) {
      this.laps.add(lap.lap);
      this.deps.persist?.({
        kind: 'lap',
        record: { ...lap, carIdx: this.carIdx, driverId: this.deps.driverId() },
      });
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
    this.deps.events
      .publish(
        {
          type: 'hero:lap_complete',
          sessionId,
          carIdx: this.carIdx,
          sessionTime: null,
          lapNumber: lap.lap,
          lapDistPct: null,
          payload: { ...lap },
        },
        sessionId,
        Date.now(),
      )
      .catch(() => {});
    // Only a measured level raises the alarm: an estimate (no in-car fuel) is a planning aid, not a reading.
    if (fuel.source === 'live' && fuel.lapsOfFuel !== null && fuel.lapsOfFuel < 1) {
      this.deps.events
        .publish(
          {
            type: 'hero:fuel_critical',
            sessionId,
            carIdx: this.carIdx,
            sessionTime: null,
            lapNumber: lap.lap,
            lapDistPct: null,
            payload: { lapsOfFuel: fuel.lapsOfFuel, fuelLevel: fuel.level },
          },
          sessionId,
          Date.now(),
        )
        .catch(() => {});
    }
    this.deps.notify('lap');
  }

  private onPitStop(stop: PitStopRecord): void {
    this.stopLaps.add(stop.lap);
    this.stopDurations.set(stop.lap, stop.durationS);
    this.deps.persist?.({
      kind: 'pit_stop',
      record: { ...stop, carIdx: this.carIdx, driverId: this.deps.driverId() },
    });
    this.deps.notify('pit_stop');
  }
}
