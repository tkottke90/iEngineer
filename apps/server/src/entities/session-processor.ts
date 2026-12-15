import type { CarState, CarStatus, LiveFrame, SessionEvent, SessionFrame, SessionPhase } from '@iracing-engineer/types';
import { SessionFlags } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { RaceState } from './race-state.js';
import type { RaceEventPublisher } from './race-event-publisher.js';
import { withSpan } from '../utils/tracing.utils.js';
import { compoundName } from '../utils/tire-compound.utils.js';
import type { FuelModelEngine } from './fuel-model.js';
import type { TireModelEngine } from './tire-model.js';
import type { GapModelEngine } from './gap-model.js';
import { CarStatusTracker, isTrouble } from './car-status.js';

export interface DriverInfo {
  carIdx: number;
  userName: string;
  carNumber: string;
  teamName: string;
  carClassID: number;
}

function emptyCarState(carIdx: number, info: DriverInfo): CarState {
  return {
    carIdx,
    driverName: info.userName,
    carNumber: info.carNumber,
    teamName: info.teamName,
    carClassId: info.carClassID,
    lapDistPct: 0,
    trackSurface: 0,
    position: 0,
    classPosition: 0,
    lapCompleted: 0,
    lastLapTime: 0,
    bestLapTime: 0,
    estimatedLapTime: 0,
    gapToLeader: 0,
    onPitRoad: false,
    tireCompound: null,
    fastRepairsUsed: 0,
    pitEntryTime: null,
    pitExitTime: null,
    lastPitLap: null,
    lapsSinceLastPit: null,
    estimatedPitDuration: null,
    pitStops: 0,
    driverId: null,
    stintNo: null,
    stintStartedAt: null,
    status: 'racing',
  };
}

/**
 * Field-wide race state from the 15 Hz session stream: positions, gaps, pit
 * entries/exits for every car, flags and phase, the hero snapshot, the pit
 * window signal and the Redis KV snapshot. Hero lap/fuel analysis lives in
 * `StrategyEngine`.
 */
export class SessionProcessor {
  private prevOnPitRoad: Record<number, boolean> = {};
  private prevStatus: Record<number, CarStatus> = {};
  private prevPosition: Record<number, number> = {};
  private prevFlags = 0;
  private prevPitWindowOpen = false;
  private prevDegradationSignal = 'nominal';

  constructor(
    private readonly race: RaceState,
    private readonly events: RaceEventPublisher,
    private readonly fuelModel: FuelModelEngine,
    private readonly tireModel: TireModelEngine,
    private readonly gapModel: GapModelEngine,
    private readonly logger?: NamespacedLogger,
    private readonly carStatus: CarStatusTracker = new CarStatusTracker(),
  ) {}

  seedFieldState(drivers: DriverInfo[]): void {
    for (const d of drivers) {
      const existing = this.race.getSnapshot().field[d.carIdx];
      this.race.updateCarState(d.carIdx, {
        ...(existing ?? emptyCarState(d.carIdx, d)),
        driverName: d.userName,
        carNumber: d.carNumber,
        teamName: d.teamName,
        carClassId: d.carClassID,
      });
    }
  }

  /** Forget per-session transition state (new session). */
  reset(): void {
    this.prevOnPitRoad = {};
    this.prevStatus = {};
    this.carStatus.reset();
    this.prevPosition = {};
    this.prevFlags = 0;
    this.prevPitWindowOpen = false;
    this.prevDegradationSignal = 'nominal';
  }

  evaluatePitWindow(): { pitWindowOpen: boolean } {
    const fuel = this.fuelModel.getSnapshot();
    const tire = this.tireModel.getSnapshot();
    // Pit window: fuel is sufficient to finish AND tyres have aged/degraded. An unknown deficit keeps it closed
    // (`null <= 0` is true in JS).
    const pitWindowOpen =
      fuel.fuelDeficit !== null &&
      fuel.fuelDeficit <= 0 &&
      (tire.degradationSignal !== 'nominal' || tire.lapAge > 5);
    return { pitWindowOpen };
  }

  /**
   * `live` is the fresh live frame (`TelemetryStore.freshLive`), or null when there is none: its values are then unknown.
   * `info` is the last session event; its `tire_compounds` name the compound indexes.
   */
  async onSessionFrame(frame: SessionFrame, live: LiveFrame | null, info: SessionEvent | null = null): Promise<void> {
    return withSpan('hub.session-processor.cycle', { eventCount: 0 }, () =>
      this.process(frame, live, info),
    );
  }

  private async process(frame: SessionFrame, live: LiveFrame | null, info: SessionEvent | null): Promise<void> {
    const cycleStart = Date.now();
    const snapshot = this.race.getSnapshot();
    const session = snapshot.session;
    if (!session) return;

    const sessionId = session.sessionId;
    const sessionTime = live?.sessionTime ?? null;
    const playerCarIdx = session.playerCarIdx;
    const lapCompleted = frame.carIdxLapCompleted;
    const positions = frame.carIdxPosition;
    const onPitRoads = frame.carIdxOnPitRoad;
    const lapDistPcts = live?.carIdxLapDistPct ?? [];
    const trackSurfaces = live?.carIdxTrackSurface ?? [];
    const emit = (
      type: Parameters<RaceEventPublisher['publish']>[0]['type'],
      lapNumber: number | null,
      lapDistPct: number | null,
      payload: Record<string, unknown>,
    ) =>
      this.events.publish(
        { type, sessionId, sessionTime, lapNumber, lapDistPct, payload },
        sessionId,
        cycleStart,
      );

    // Cars that appear in telemetry but not in the session's driver list.
    const numCars = Math.max(lapCompleted.length, positions.length, onPitRoads.length);
    for (let i = 0; i < numCars; i++) {
      if (!snapshot.field[i]) {
        this.race.updateCarState(
          i,
          emptyCarState(i, {
            carIdx: i,
            userName: `Car ${i}`,
            carNumber: String(i),
            teamName: '',
            carClassID: 0,
          }),
        );
      }
    }

    for (let carIdx = 0; carIdx < numCars; carIdx++) {
      const car = this.race.getSnapshot().field[carIdx];
      if (!car) continue;
      const isHero = carIdx === playerCarIdx;
      const newLap = lapCompleted[carIdx] ?? car.lapCompleted;
      const newOnPit = onPitRoads[carIdx] ?? car.onPitRoad;
      const newPos = positions[carIdx] ?? car.position;
      let { pitEntryTime, pitExitTime, lastPitLap, estimatedPitDuration } = car;
      let pitStops = car.pitStops ?? 0;

      const prevPit = this.prevOnPitRoad[carIdx];
      if (prevPit !== undefined && newOnPit && !prevPit) {
        pitEntryTime = sessionTime;
        lastPitLap = newLap;
        pitStops += 1;
        await emit(
          isHero ? 'hero:pit_entry' : 'competitor:pit_entry',
          newLap,
          lapDistPcts[carIdx] ?? null,
          { lapNumber: newLap, carIdx },
        );
      } else if (prevPit !== undefined && !newOnPit && prevPit) {
        pitExitTime = sessionTime;
        estimatedPitDuration =
          pitEntryTime !== null && sessionTime !== null ? sessionTime - pitEntryTime : null;
        if (isHero) this.tireModel.onPitStop(compoundName(frame.carIdxTireCompound[carIdx], info));
        await emit(
          isHero ? 'hero:pit_exit' : 'competitor:pit_exit',
          newLap,
          lapDistPcts[carIdx] ?? null,
          { lapNumber: newLap, carIdx, estimatedPitDuration },
        );
      }
      this.prevOnPitRoad[carIdx] = newOnPit;

      const prevPos = this.prevPosition[carIdx] ?? 0;
      if (prevPos > 0 && newPos > 0 && newPos !== prevPos) {
        await emit(
          isHero ? 'hero:position_change' : 'competitor:position_change',
          newLap,
          lapDistPcts[carIdx] ?? null,
          { carIdx, from: prevPos, to: newPos },
        );
      }
      this.prevPosition[carIdx] = newPos;

      // Track surface and lap position come from the live frame; without a fresh one the status is unknown and stays.
      const surface = trackSurfaces[carIdx];
      const status: CarStatus =
        surface === undefined || surface === null
          ? car.status
          : this.carStatus.update(
              carIdx,
              {
                lapDistPct: lapDistPcts[carIdx] ?? car.lapDistPct,
                trackSurface: surface,
                onPitRoad: newOnPit,
                lastLapTime: frame.carIdxLastLapTime[carIdx] ?? car.lastLapTime,
                bestLapTime: frame.carIdxBestLapTime[carIdx] ?? car.bestLapTime,
                estimatedLapTime: frame.carIdxEstTime[carIdx] ?? car.estimatedLapTime,
              },
              { trackLengthMeters: session.trackLengthMeters, phase: session.sessionPhase },
              frame.ts,
            );
      const prevStatus = this.prevStatus[carIdx] ?? 'racing';
      // Only trouble is news: moving between racing, the pits and out has its own events (pit entry/exit).
      if (status !== prevStatus && (isTrouble(status) || isTrouble(prevStatus))) {
        await emit(
          isHero ? 'hero:status_change' : 'competitor:status_change',
          newLap,
          lapDistPcts[carIdx] ?? null,
          { carIdx, from: prevStatus, to: status },
        );
      }
      this.prevStatus[carIdx] = status;

      this.race.updateCarState(carIdx, {
        lapCompleted: newLap,
        position: newPos,
        classPosition: frame.carIdxClassPosition[carIdx] ?? car.classPosition,
        lapDistPct: lapDistPcts[carIdx] ?? car.lapDistPct,
        onPitRoad: newOnPit,
        gapToLeader: frame.carIdxF2Time[carIdx] ?? car.gapToLeader,
        lastLapTime: frame.carIdxLastLapTime[carIdx] ?? car.lastLapTime,
        bestLapTime: frame.carIdxBestLapTime[carIdx] ?? car.bestLapTime,
        estimatedLapTime: frame.carIdxEstTime[carIdx] ?? car.estimatedLapTime,
        trackSurface: trackSurfaces[carIdx] ?? car.trackSurface,
        tireCompound: compoundName(frame.carIdxTireCompound[carIdx], info),
        fastRepairsUsed: frame.carIdxFastRepairsUsed[carIdx] ?? car.fastRepairsUsed,
        lapsSinceLastPit: lastPitLap !== null ? newLap - lastPitLap : null,
        pitEntryTime,
        pitExitTime,
        lastPitLap,
        estimatedPitDuration,
        pitStops,
        status,
      });
    }

    // Flags (live, 60 Hz) → phase machine.
    const flags = live?.sessionFlags ?? this.prevFlags;
    const prevPhase = session.sessionPhase;
    const newPhase = derivePhase(prevPhase, flags);
    this.race.setSession({
      ...this.race.getSnapshot().session!,
      sessionPhase: newPhase,
      flags,
      lapsRemaining: frame.sessionLapsRemain,
      timeRemaining: frame.sessionTimeRemain,
    });
    const heroLap = playerCarIdx !== null ? (lapCompleted[playerCarIdx] ?? null) : null;
    if (newPhase !== prevPhase) {
      await emit('session:phase_change', heroLap, null, { from: prevPhase, to: newPhase });
    }
    if (flags & SessionFlags.caution && !(this.prevFlags & SessionFlags.caution))
      await emit('session:flag_yellow', heroLap, null, {});
    if (
      flags & SessionFlags.green &&
      !(this.prevFlags & SessionFlags.green) &&
      prevPhase === 'Caution'
    )
      await emit('session:flag_green', heroLap, null, {});
    if (flags & SessionFlags.checkered && !(this.prevFlags & SessionFlags.checkered))
      await emit('session:flag_checkered', heroLap, null, {});
    this.prevFlags = flags;

    // Hero: session-rate values from this frame + the fresh live frame. Unknown is null, never 0.
    const field = this.race.getSnapshot().field;
    if (playerCarIdx !== null && field[playerCarIdx]) {
      this.race.setHeroState({
        ...field[playerCarIdx],
        fuelLevel: frame.fuelLevel,
        fuelUsePerHour: frame.fuelUsePerHour,
        brake: live?.brake ?? null,
        throttle: live?.throttle ?? null,
        latAccel: live?.latAccel ?? null,
        longAccel: live?.longAccel ?? null,
        speed: live?.speed ?? null,
        gear: live?.gear ?? null,
        waterTemp: frame.waterTemp,
        oilTemp: frame.oilTemp,
        incidentCount: frame.incidentCount,
        lapDeltaToBest: frame.lapDeltaToBestLap,
        lapCurrentTime: frame.lapCurrentLapTime,
      });
    }

    // Gaps / battles.
    const current = this.race.getSnapshot();
    const gapResult = this.gapModel.update(current.field, frame.ts);
    this.race.updateSignals({
      activeBattles: this.gapModel
        .getEntries()
        .filter((e) => e.battleStatus === 'battle' || e.battleStatus === 'closing')
        .map((e) => ({ leadCarIdx: e.leadCarIdx, trailCarIdx: e.trailCarIdx })),
      gaps: this.gapModel.getEntries(),
    });
    for (const evt of gapResult.events) {
      await emit(evt.type as never, null, null, evt.payload);
    }

    const { pitWindowOpen } = this.evaluatePitWindow();
    if (pitWindowOpen && !this.prevPitWindowOpen) {
      const fuel = this.fuelModel.getSnapshot();
      const tire = this.tireModel.getSnapshot();
      await emit('hero:pit_window_open', heroLap, null, {
        lapAge: tire.lapAge,
        fuelDeficit: fuel.fuelDeficit,
      });
    }
    this.prevPitWindowOpen = pitWindowOpen;
    this.race.updateSignals({ pitWindowOpen });

    const tireSnap = this.tireModel.getSnapshot();
    if (
      tireSnap.degradationSignal !== this.prevDegradationSignal &&
      (tireSnap.degradationSignal === 'watch' || tireSnap.degradationSignal === 'critical')
    ) {
      await emit('hero:pace_degradation', heroLap, null, {
        signal: tireSnap.degradationSignal,
        trend: tireSnap.paceDegradationTrend,
      });
    }
    this.prevDegradationSignal = tireSnap.degradationSignal;

    await this.events.writeRaceState(sessionId, this.race.getSnapshot());
    this.logger?.debug('Session processor cycle', {
      cycleLatencyMs: Date.now() - cycleStart,
      sessionTime,
    });
  }
}

export function derivePhase(current: SessionPhase, flags: number): SessionPhase {
  switch (current) {
    case 'PreSession':
      if (flags & (SessionFlags.startGo | SessionFlags.startReady)) return 'Formation';
      if (flags & SessionFlags.green) return 'Racing';
      break;
    case 'Formation':
      if (flags & SessionFlags.green) return 'Racing';
      break;
    case 'Racing':
      if (flags & SessionFlags.checkered) return 'PostRace';
      if (flags & (SessionFlags.caution | SessionFlags.cautionWaving)) return 'Caution';
      break;
    case 'Caution':
      if (flags & SessionFlags.checkered) return 'PostRace';
      if (flags & SessionFlags.green) return 'Racing';
      break;
  }
  return current;
}
