import type { FuelModel, ConfidenceLevel } from '@iracing-engineer/types';
import { getCarClassDefaults } from '../utils/car-class-defaults.utils.js';

interface FuelModelOptions {
  windowSize?: number;
  mode?: 'live' | 'observer';
  carClassId?: number;
}

interface SessionContext {
  lapsRemaining: number | null;
  timeRemaining: number | null;
}

export class FuelModelEngine {
  private windowSize: number;
  private mode: 'live' | 'observer';
  private carClassId?: number;

  private lapBurns: number[] = [];
  private lapTimes: number[] = [];
  private referenceLapTimeOverride: number | null = null;
  private lapCount = 0;
  private fuelAtLapStart: number | null = null;
  private currentFuel: number | null = null;
  private sessionCtx: SessionContext = { lapsRemaining: null, timeRemaining: null };

  constructor(opts: FuelModelOptions = {}) {
    this.windowSize = opts.windowSize ?? 5;
    this.mode = opts.mode ?? 'live';
    this.carClassId = opts.carClassId;
  }

  setSessionContext(ctx: SessionContext): void {
    this.sessionCtx = ctx;
  }

  onLapCompletion(
    fuelAtStart: number,
    fuelAtEnd: number,
    lapTime: number,
    isOutlap: boolean,
    isInlap: boolean,
  ): void {
    this.currentFuel = fuelAtEnd;
    if (!isOutlap && !isInlap) {
      const burn = fuelAtStart - fuelAtEnd;
      if (burn > 0) {
        this.lapBurns.push(burn);
        if (this.lapBurns.length > this.windowSize) {
          this.lapBurns.shift();
        }
        this.lapCount++;
      }
      if (lapTime > 0) {
        this.lapTimes.push(lapTime);
        if (this.lapTimes.length > this.windowSize) this.lapTimes.shift();
      }
    }
    this.fuelAtLapStart = fuelAtEnd;
  }

  /** Latest fuel level between lap boundaries (keeps the snapshot current). */
  setCurrentFuel(level: number): void {
    this.currentFuel = level;
  }

  /**
   * Override the lap time used for time-based estimates. By default the engine
   * uses the rolling average of valid lap times it has been given.
   */
  setReferenceLapTime(seconds: number | null): void {
    this.referenceLapTimeOverride = seconds !== null && seconds > 0 ? seconds : null;
  }

  /** Rolling reference lap time in seconds, or null before any valid lap. */
  referenceLapTime(): number | null {
    if (this.referenceLapTimeOverride !== null) return this.referenceLapTimeOverride;
    if (this.lapTimes.length === 0) return null;
    return this.lapTimes.reduce((a, b) => a + b, 0) / this.lapTimes.length;
  }

  /** Forget everything — call on a new session. */
  reset(): void {
    this.lapBurns = [];
    this.lapTimes = [];
    this.referenceLapTimeOverride = null;
    this.lapCount = 0;
    this.fuelAtLapStart = null;
    this.currentFuel = null;
    this.sessionCtx = { lapsRemaining: null, timeRemaining: null };
  }

  onPitExit(currentFuelLevel: number): void {
    this.fuelAtLapStart = currentFuelLevel;
    this.currentFuel = currentFuelLevel;
  }

  getSnapshot(): FuelModel {
    if (this.mode === 'observer') {
      return this._observerSnapshot();
    }
    return this._liveSnapshot();
  }

  /** Mean burn of the valid laps in the window, or null before the first one. */
  private _avgBurnRate(): number | null {
    if (this.lapBurns.length === 0) return null;
    return this.lapBurns.reduce((s, v) => s + v, 0) / this.lapBurns.length;
  }

  private _confidenceLevel(): ConfidenceLevel {
    if (this.lapCount >= 5) return 'high';
    if (this.lapCount >= 3) return 'medium';
    return 'low';
  }

  // Unknown is null, never 0 (Docs/Specs/unknown-is-null.md): each figure is null unless everything it is derived
  // from is known.
  private _liveSnapshot(): FuelModel {
    const burnRatePerLap = this._avgBurnRate();
    const fuelRemaining = this.currentFuel;
    const { lapsRemaining, timeRemaining } = this.sessionCtx;
    const refLap = this.referenceLapTime();
    const isTimeBased = lapsRemaining === null;

    // Laps left in the race: counted in a lap-based race, estimated from the rolling lap time in a timed one.
    const raceLapsLeft =
      lapsRemaining !== null
        ? lapsRemaining
        : timeRemaining !== null && refLap !== null
          ? timeRemaining / refLap
          : null;

    const fuelToFinish =
      burnRatePerLap !== null && raceLapsLeft !== null ? burnRatePerLap * raceLapsLeft : null;
    const fuelDeficit =
      fuelToFinish !== null && fuelRemaining !== null ? fuelToFinish - fuelRemaining : null;
    const lapsOnLoad =
      burnRatePerLap !== null && fuelRemaining !== null ? fuelRemaining / burnRatePerLap : null;
    const lapsRemainingCalc = isTimeBased ? null : lapsOnLoad;
    const timeRemainingCalc =
      isTimeBased && lapsOnLoad !== null && refLap !== null ? lapsOnLoad * refLap : null;

    const summary = this._buildSummary(
      isTimeBased,
      lapsRemainingCalc,
      fuelDeficit,
      burnRatePerLap,
      fuelRemaining,
      refLap,
    );

    return {
      burnRatePerLap,
      burnRateConfidence: this.lapBurns.length / this.windowSize,
      fuelRemaining,
      lapsRemaining: lapsRemainingCalc,
      fuelToFinish,
      fuelDeficit,
      confidenceLevel: this._confidenceLevel(),
      dataSource: 'live',
      lapsSinceCalibration: 0,
      summary,
      timeRemaining: timeRemainingCalc,
    };
  }

  private _buildSummary(
    isTimeBased: boolean,
    lapsRemaining: number | null,
    fuelDeficit: number | null,
    burnRatePerLap: number | null,
    fuelRemaining: number | null,
    refLapTime: number | null,
  ): string {
    if (burnRatePerLap === null) {
      return 'Fuel status unknown — no lap data yet';
    }
    if (fuelRemaining === null) {
      return 'Fuel status unknown — no fuel reading';
    }
    if (fuelDeficit === null) {
      return 'Fuel status unknown — race length unknown';
    }

    const lapBuffer = Math.floor(-fuelDeficit / burnRatePerLap);

    if (isTimeBased) {
      // A known deficit in a timed race implies a reference lap time.
      const minuteBuffer = Math.round(((-fuelDeficit / burnRatePerLap) * (refLapTime ?? 0)) / 60);
      if (fuelDeficit > 0) {
        return `Fuel critical — short by ${Math.abs(minuteBuffer)}-minute buffer`;
      } else if (fuelDeficit === 0) {
        return `Fuel tight — 0-minute buffer`;
      } else {
        return `Fuel is good — ${minuteBuffer}-minute buffer`;
      }
    }

    // Lap-based race
    const lapsStr = lapsRemaining !== null ? Math.floor(lapsRemaining) : 0;
    if (fuelDeficit > 0) {
      // Short on fuel: critical
      return `Fuel critical — ${lapsStr} laps remaining on current load. ${Math.abs(lapBuffer)}-lap buffer needed`;
    } else if (fuelDeficit === 0 || lapBuffer === 0) {
      // Exactly enough: tight
      return `Fuel tight — ${lapsStr} laps remaining on current load. 0-lap buffer`;
    } else {
      // Surplus: good
      return `Fuel is good — ${lapsStr} laps remaining on current load. ${lapBuffer}-lap buffer`;
    }
  }

  private _observerSnapshot(): FuelModel {
    const defaults = this.carClassId
      ? getCarClassDefaults(this.carClassId)
      : { tankCapacityLiters: 60, defaultBurnRatePerLap: 3.0 };
    const lapCompleted = this.lapCount;
    const estimated = defaults.tankCapacityLiters - lapCompleted * defaults.defaultBurnRatePerLap;
    return {
      burnRatePerLap: defaults.defaultBurnRatePerLap,
      burnRateConfidence: 0.3,
      fuelRemaining: Math.max(0, estimated),
      lapsRemaining:
        defaults.defaultBurnRatePerLap > 0
          ? Math.floor(estimated / defaults.defaultBurnRatePerLap)
          : null,
      fuelToFinish: null,
      fuelDeficit: null,
      confidenceLevel: 'low',
      dataSource: 'estimated',
      lapsSinceCalibration: 0,
      summary: `Estimated fuel: ~${Math.max(0, estimated).toFixed(1)}L (observer mode)`,
      timeRemaining: null,
    };
  }
}
