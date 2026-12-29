import type {
  CarState,
  CarStatus,
  LiveFrame,
  SessionEvent,
  SessionFrame,
  SessionPhase,
} from '@iracing-engineer/types';
import { SessionFlags } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { RaceState } from './race-state.js';
import type { RaceEventPublisher } from './race-event-publisher.js';
import { withSpan } from '../utils/tracing.utils.js';
import { compoundName } from '../utils/tire-compound.utils.js';
import type { GapModelEngine } from './gap-model.js';
import type { CarAnalysis, EmitEvent } from './car-analysis.js';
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
    paceAvg: null,
    paceLaps: 0,
    driversSeen: null,
    startPosition: null,
  };
}

/** The session's analysed cars (Docs/Specs/per-car-analysis.md §2): a car with analysis is a hero. */
export interface AnalysedCars {
  /** The analysed cars' indexes. */
  analysed(): number[];
  /** A car's analysis, or null for a car without one. */
  get(carIdx: number): Pick<CarAnalysis, 'onPitExit' | 'heroState' | 'evaluateSignals'> | null;
}

/**
 * Field-wide race state from the 15 Hz session stream: positions, gaps, pit
 * entries/exits for every car, flags and phase, and the Redis KV snapshot. Each
 * analysed car's hero snapshot and signals come from its `CarAnalysis`.
 */
export class SessionProcessor {
  private prevOnPitRoad: Record<number, boolean> = {};
  private prevStatus: Record<number, CarStatus> = {};
  private prevPosition: Record<number, number> = {};
  private prevFlags = 0;
  private prevBlue: Record<number, boolean> = {};

  constructor(
    private readonly race: RaceState,
    private readonly events: RaceEventPublisher,
    private readonly cars: AnalysedCars,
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
    this.prevBlue = {};
  }

  /**
   * `live` is the fresh live frame (`TelemetryStore.freshLive`), or null when there is none: its values are then unknown.
   * `info` is the last session event; its `tire_compounds` name the compound indexes.
   */
  async onSessionFrame(
    frame: SessionFrame,
    live: LiveFrame | null,
    info: SessionEvent | null = null,
  ): Promise<void> {
    return withSpan('hub.session-processor.cycle', { eventCount: 0 }, () =>
      this.process(frame, live, info),
    );
  }

  private async process(
    frame: SessionFrame,
    live: LiveFrame | null,
    info: SessionEvent | null,
  ): Promise<void> {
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
    const emit: EmitEvent = (type, lapNumber, lapDistPct, payload, carIdx) =>
      this.events.publish(
        {
          type,
          sessionId,
          sessionTime,
          lapNumber,
          lapDistPct,
          payload,
          carIdx: carIdx ?? (typeof payload.carIdx === 'number' ? payload.carIdx : null),
        },
        sessionId,
        cycleStart,
      );

    // Cars that appear in telemetry but not in the session's driver list. The arrays have a slot for every possible car,
    // so only one in the world or with a position is real; the pace car and spectators are never listed.
    const notCars = new Set(
      (info?.drivers ?? []).filter((d) => d.is_pace_car || d.is_spectator).map((d) => d.car_idx),
    );
    const numCars = Math.max(lapCompleted.length, positions.length, onPitRoads.length);
    for (let i = 0; i < numCars; i++) {
      const real = (trackSurfaces[i] ?? -1) >= 0 || (positions[i] ?? 0) > 0;
      if (!snapshot.field[i] && real && !notCars.has(i)) {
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
      const analysis = this.cars.get(carIdx);
      const isHero = analysis !== null;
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
        analysis?.onPitExit(compoundName(frame.carIdxTireCompound[carIdx], info));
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
              {
                trackLengthMeters: session.trackLengthMeters,
                phase: session.sessionPhase,
                sessionType: session.sessionType,
              },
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

    // SessionState and flags (live, 60 Hz) → phase.
    const flags = live?.sessionFlags ?? this.prevFlags;
    const prevPhase = session.sessionPhase;
    const newPhase = derivePhase(prevPhase, live?.sessionState, flags);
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
    // A full-course caution is the safety car.
    const caution = Boolean(flags & SessionFlags.caution);
    const wasCaution = Boolean(this.prevFlags & SessionFlags.caution);
    if (caution && !wasCaution) {
      await emit('session:flag_yellow', heroLap, null, {});
      await emit('session:safety_car_deployed', heroLap, null, {});
    } else if (!caution && wasCaution) {
      await emit('session:safety_car_cleared', heroLap, null, {});
    }
    // Not the green bit: it can show after the caution bits have cleared, or not at all.
    if (prevPhase === 'Caution' && newPhase === 'Racing')
      await emit('session:flag_green', heroLap, null, {});
    if (flags & SessionFlags.checkered && !(this.prevFlags & SessionFlags.checkered))
      await emit('session:flag_checkered', heroLap, null, {});
    this.prevFlags = flags;

    // Heroes: each analysed car's field entry plus its own car data.
    const field = this.race.getSnapshot().field;
    const analysed = this.cars.analysed();
    for (const carIdx of analysed) {
      const analysis = this.cars.get(carIdx);
      if (analysis && field[carIdx])
        this.race.setCarState(carIdx, analysis.heroState(field[carIdx]));
    }

    // Blue flags, for each analysed car. A client that does not send per-car flags raises none.
    for (const carIdx of analysed) {
      const carFlags = frame.carIdxSessionFlags?.[carIdx];
      if (carFlags === undefined) continue;
      const blue = Boolean(carFlags & SessionFlags.blue);
      if (blue !== (this.prevBlue[carIdx] ?? false)) {
        await emit(
          blue ? 'hero:blue_flag' : 'hero:blue_flag_cleared',
          lapCompleted[carIdx] ?? null,
          lapDistPcts[carIdx] ?? null,
          { carIdx },
        );
      }
      this.prevBlue[carIdx] = blue;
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

    for (const carIdx of analysed) {
      const analysis = this.cars.get(carIdx);
      if (!analysis) continue;
      const pitWindowOpen = await analysis.evaluateSignals(emit, lapCompleted[carIdx] ?? null);
      this.race.setCarPitWindow(carIdx, pitWindowOpen);
    }

    await this.events.writeRaceState(sessionId, this.race.getSnapshot());
    this.logger?.debug('Session processor cycle', {
      cycleLatencyMs: Date.now() - cycleStart,
      sessionTime,
    });
  }
}

/**
 * The phase from irsdk_SessionState, so a server that joins mid-session is right at once: the start and green bits are
 * not held while cars race (Docs/Specs/session-phase-from-state.md). An unknown state keeps the current phase.
 */
export function derivePhase(
  current: SessionPhase,
  sessionState: number | null | undefined,
  flags: number,
): SessionPhase {
  switch (sessionState) {
    case 1: // get in car
    case 2: // warmup
      return 'PreSession';
    case 3: // parade laps
      return 'Formation';
    case 4: // racing
      return flags & (SessionFlags.caution | SessionFlags.cautionWaving) ? 'Caution' : 'Racing';
    case 5: // checkered
    case 6: // cooldown
      return 'PostRace';
    default:
      return current;
  }
}
