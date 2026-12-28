// What a car has done so far: who has driven it and where it started (Docs/Specs/spotter-insights-views.md).

/** `CarIdxClassPosition` may update after the lap counter does, so it is read this long after the line. */
const SETTLE_MS = 5_000;

export interface StartPosition {
  classPosition: number;
  /** The lap completed when it was taken; above 1, the server missed the start. */
  lap: number;
}

/** What the database already knows of a car, for a session that comes back. */
export interface CarHistorySeed {
  driverIds: string[];
  start: StartPosition | null;
}

export interface HistoryInput {
  /** CarIdxLapCompleted. */
  lap: number;
  driverId: string | null;
  /** CarIdxClassPosition; 0 or less means unclassified. */
  classPosition: number | null;
  /** A Race session under green or caution. */
  racing: boolean;
  now: number;
}

export interface History {
  driversSeen: number | null;
  startPosition: StartPosition | null;
  /** Set on the call that took the start position. */
  started: StartPosition | null;
}

interface CarPast {
  drivers: Set<string>;
  lap: number | null;
  /** When to read the position, and the lap it is for. */
  pending: { at: number; lap: number } | null;
  start: StartPosition | null;
}

export class CarHistory {
  private readonly cars = new Map<number, CarPast>();

  private car(carIdx: number): CarPast {
    let c = this.cars.get(carIdx);
    if (!c) {
      c = { drivers: new Set(), lap: null, pending: null, start: null };
      this.cars.set(carIdx, c);
    }
    return c;
  }

  /** The stored record wins over anything seen since the session opened. */
  seed(carIdx: number, seed: CarHistorySeed): void {
    const c = this.car(carIdx);
    for (const id of seed.driverIds) c.drivers.add(id);
    if (seed.start) c.start = seed.start;
  }

  onCar(carIdx: number, input: HistoryInput): History {
    const c = this.car(carIdx);
    if (input.driverId !== null) c.drivers.add(input.driverId);

    let started: StartPosition | null = null;
    if (!c.start && c.pending && input.now >= c.pending.at) {
      if ((input.classPosition ?? 0) > 0) {
        started = c.start = { classPosition: input.classPosition!, lap: c.pending.lap };
      }
      c.pending = null;
    }
    if (!c.start && !c.pending && input.racing && c.lap !== null && input.lap > c.lap) {
      c.pending = { at: input.now + SETTLE_MS, lap: input.lap };
    }
    c.lap = input.lap;

    return { driversSeen: c.drivers.size || null, startPosition: c.start, started };
  }
}
