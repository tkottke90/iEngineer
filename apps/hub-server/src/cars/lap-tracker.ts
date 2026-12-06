import type { CarLapRecord, CarPitStopRecord, LapExclusion } from '@iracing-engineer/types';

export interface CarInput {
  /** CarIdxLapCompleted. */
  lap: number;
  /** CarIdxLastLapTime; 0 or less means none. */
  lastLapTime: number | null;
  onPitRoad: boolean;
  now: number;
}

interface Held {
  lap: number;
  lapTime: number | null;
  exclusions: LapExclusion[];
  completedAt: number;
}

interface CarLaps {
  lap: number;
  onPit: boolean;
  exitLap: number | null;
  held: Held[];
  entry: { at: number; lap: number; driverId: string | null } | null;
}

export interface LapOutput {
  laps: CarLapRecord[];
  pitStops: CarPitStopRecord[];
  /** The car entered pit road in this call (held laps have been flushed). */
  pitEntered: boolean;
  pitExited: boolean;
}

/**
 * Laps and pit stops for any car from the CarIdx* arrays. The first lap after
 * a pit exit is held until the swap window has closed, so its driver is never
 * rewritten after it is stored. Only what the arrays carry is filled; fuel and
 * service columns stay null. State is always advanced; `emit` only decides
 * whether the records are returned (the player's car is covered elsewhere
 * while the player is in it).
 */
export class CarLapTracker {
  private readonly cars = new Map<number, CarLaps>();

  constructor(
    private readonly sessionKey: string,
    private readonly windowLaps = 1,
  ) {}

  lapOf(carIdx: number): number | null {
    return this.cars.get(carIdx)?.lap ?? null;
  }

  onCar(carIdx: number, input: CarInput, emit: boolean, driver: () => string | null): LapOutput {
    const out: LapOutput = { laps: [], pitStops: [], pitEntered: false, pitExited: false };
    const c = this.cars.get(carIdx);
    if (!c) {
      this.cars.set(carIdx, {
        lap: input.lap,
        onPit: input.onPitRoad,
        exitLap: null,
        held: [],
        entry: null,
      });
      return out;
    }

    if (input.lap < c.lap) {
      // Counter went backwards (session change): start over, drop what was held.
      c.held = [];
      c.exitLap = null;
      c.entry = null;
    } else if (input.lap > c.lap) {
      const exclusions: LapExclusion[] = [];
      if (input.onPitRoad) exclusions.push('in_lap');
      if (c.exitLap !== null && input.lap === c.exitLap + 1) exclusions.push('out_lap');
      const lapTime =
        input.lastLapTime !== null && input.lastLapTime > 0 ? input.lastLapTime : null;
      const held: Held = { lap: input.lap, lapTime, exclusions, completedAt: input.now };
      if (c.exitLap !== null && input.lap - c.exitLap <= this.windowLaps) c.held.push(held);
      else {
        this.flush(carIdx, c, input.lap, emit, driver, out);
        if (emit) out.laps.push(this.toRecord(carIdx, held, driver()));
      }
    }

    if (input.onPitRoad && !c.onPit) {
      // Pit entry: the swap window is moot, flush what is held under the current occupant.
      this.flush(carIdx, c, Infinity, emit, driver, out);
      c.entry = { at: input.now, lap: input.lap, driverId: driver() };
      out.pitEntered = true;
    } else if (!input.onPitRoad && c.onPit) {
      c.exitLap = input.lap;
      out.pitExited = true;
      if (c.entry && emit) {
        out.pitStops.push({
          sessionKey: this.sessionKey,
          carIdx,
          driverId: c.entry.driverId,
          lap: c.entry.lap,
          enteredAt: c.entry.at,
          exitedAt: input.now,
          durationS: (input.now - c.entry.at) / 1000,
          fuelBefore: null,
          fuelAfter: null,
          fuelAdded: null,
          serviced: null,
          repairLeftAtEntry: null,
          optRepairLeftAtEntry: null,
        });
      }
      c.entry = null;
    }
    c.lap = input.lap;
    c.onPit = input.onPitRoad;
    return out;
  }

  /** Release held laps (session end). */
  flushAll(
    emit: (carIdx: number) => boolean,
    driver: (carIdx: number) => string | null,
  ): CarLapRecord[] {
    const out: LapOutput = { laps: [], pitStops: [], pitEntered: false, pitExited: false };
    for (const [carIdx, c] of this.cars) {
      this.flush(carIdx, c, Infinity, emit(carIdx), () => driver(carIdx), out);
    }
    return out.laps;
  }

  private flush(
    carIdx: number,
    c: CarLaps,
    currentLap: number,
    emit: boolean,
    driver: () => string | null,
    out: LapOutput,
  ): void {
    if (!c.held.length) return;
    const keep: Held[] = [];
    for (const h of c.held) {
      const open = c.exitLap !== null && currentLap - c.exitLap <= this.windowLaps;
      if (open) keep.push(h);
      else if (emit) out.laps.push(this.toRecord(carIdx, h, driver()));
    }
    c.held = keep;
  }

  private toRecord(carIdx: number, h: Held, driverId: string | null): CarLapRecord {
    return {
      sessionKey: this.sessionKey,
      carIdx,
      driverId,
      lap: h.lap,
      lapTime: h.lapTime,
      fuelStart: null,
      fuelEnd: null,
      fuelUsed: null,
      validForFuel: false,
      validForPace: h.lapTime !== null && h.exclusions.length === 0,
      exclusions: h.exclusions,
      completedAt: h.completedAt,
    };
  }
}
