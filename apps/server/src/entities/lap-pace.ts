// Each car's recent pace: Docs/Specs/ahead-behind-pace.md.

/** `CarIdxLastLapTime` may update after the lap counter does, so a lap's time is read this long after the line. */
const SETTLE_MS = 5_000;
const WINDOW_LAPS = 5;

export interface PaceInput {
  /** CarIdxLapCompleted. */
  lap: number;
  /** CarIdxLastLapTime; 0 or less means none. */
  lastLapTime: number | null;
  onPitRoad: boolean;
  caution: boolean;
  now: number;
}

export interface Pace {
  /** Seconds, over the car's last clean laps; null before the first. */
  paceAvg: number | null;
  paceLaps: number;
}

interface CarPace {
  lap: number;
  /** The lap in progress touched pit road or a caution, or was not seen from its start. */
  dirty: boolean;
  /** When to read the finished lap's time; null when there is none to read. */
  readAt: number | null;
  times: number[];
}

export class LapPace {
  private readonly cars = new Map<number, CarPace>();

  onCar(carIdx: number, input: PaceInput): Pace {
    const unclean = input.onPitRoad || input.caution;
    let c = this.cars.get(carIdx);
    // First sight, or the counter went backwards: start over.
    if (!c || input.lap < c.lap) {
      c = { lap: input.lap, dirty: true, readAt: null, times: [] };
      this.cars.set(carIdx, c);
    }

    if (c.readAt !== null && input.now >= c.readAt) {
      if (input.lastLapTime !== null && input.lastLapTime > 0) {
        c.times.push(input.lastLapTime);
        if (c.times.length > WINDOW_LAPS) c.times.shift();
      }
      c.readAt = null;
    }

    if (input.lap > c.lap) {
      // More than one lap at once: neither the time nor the lap now starting can be vouched for.
      const skipped = input.lap - c.lap > 1;
      if (!skipped && !c.dirty && !input.onPitRoad) c.readAt = input.now + SETTLE_MS;
      c.lap = input.lap;
      c.dirty = skipped || unclean;
    } else {
      c.dirty ||= unclean;
    }

    const paceLaps = c.times.length;
    return {
      paceAvg: paceLaps ? c.times.reduce((a, b) => a + b, 0) / paceLaps : null,
      paceLaps,
    };
  }
}
