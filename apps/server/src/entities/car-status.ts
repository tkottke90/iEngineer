import type { CarStatus, SessionPhase } from '@iracing-engineer/types';

/** How much history `stopped` and `slow` look at. */
const WINDOW_MS = 3_000;
/** Less progress than this across a full window is stopped. */
const STOPPED_METRES = 5;
/** Below this share of its normal speed across a full window, a car is slow. */
const SLOW_FRACTION = 0.5;
/** A car leaving pit road is still at the limiter for a few seconds; it is not slow then. */
const PIT_EXIT_GRACE_MS = 10_000;
/** A jump back of more than this share of a lap is a reset (to the pits, a tow), not driving. */
const RESET_DROP = 0.1;

/** iRacing's TrkLoc values the rules use. */
const NOT_IN_WORLD = -1;
const OFF_TRACK = 0;
const IN_PIT_STALL = 1;
const APPROACHING_PITS = 2;
/**
 * A car in its stall counts as towed only if the sample before was this recent: after a longer gap it could have driven
 * in unseen.
 */
const ARRIVAL_GAP_MS = 2_000;

export const TROUBLE_STATUSES: ReadonlySet<CarStatus> = new Set([
  'off_track',
  'stopped',
  'slow',
  'towing',
]);

export function isTrouble(status: CarStatus): boolean {
  return TROUBLE_STATUSES.has(status);
}

export interface CarStatusInput {
  lapDistPct: number;
  trackSurface: number;
  onPitRoad: boolean;
  lastLapTime: number;
  bestLapTime: number;
  estimatedLapTime: number;
}

export interface CarStatusSession {
  trackLengthMeters: number;
  phase: SessionPhase;
  sessionType: string;
}

interface Sample {
  ts: number;
  /** Laps driven since the window started, from lap-position deltas, so a start/finish crossing is continuous. */
  progress: number;
}

interface CarHistory {
  samples: Sample[];
  lastPct: number | null;
  /** Whether the car was on pit road the last time it was in the world; null before it ever was. */
  lastInWorldOnPit: boolean | null;
  /** Being towed: out of the world from the track, or put in the stall without driving there, until it leaves the stall. */
  towing: boolean;
  leftPitAt: number | null;
  /** The sample before this one, for a car that arrives in its stall without driving there. */
  prevSurface: number | null;
  prevOnPit: boolean;
  prevTs: number | null;
}

/** The lap time a car's normal speed is measured against: last lap, else best, else iRacing's estimate. */
function referenceLapTime(car: CarStatusInput): number | null {
  if (car.lastLapTime > 0) return car.lastLapTime;
  if (car.bestLapTime > 0) return car.bestLapTime;
  if (car.estimatedLapTime > 0) return car.estimatedLapTime;
  return null;
}

/**
 * Each car's status from the session frames: racing, in the pits, out of the world, or in trouble (off track, stopped,
 * slow, being towed). Rules and thresholds: `Docs/Specs/race-control-spotter-view.md` §1a; a tow:
 * `Docs/Specs/inferred-tow-detection.md`.
 */
export class CarStatusTracker {
  private readonly cars = new Map<number, CarHistory>();

  update(carIdx: number, car: CarStatusInput, session: CarStatusSession, ts: number): CarStatus {
    const h = this.history(carIdx);
    const racingPhase = session.phase === 'Racing' || session.phase === 'Caution';
    // Practice and qualifying also run as Racing, but slow laps are normal there and leaving for the garage is no tow.
    const race = session.sessionType === 'Race';
    const prev = { surface: h.prevSurface, onPit: h.prevOnPit, ts: h.prevTs };
    h.prevSurface = car.trackSurface;
    h.prevOnPit = car.onPitRoad;
    h.prevTs = ts;

    if (car.trackSurface === NOT_IN_WORLD) {
      this.clearWindow(h);
      // Leaving the stall into the lobby is the end of a tow, not a tow.
      if (prev.surface === IN_PIT_STALL) h.towing = false;
      // A car that drops out of the world from the track mid-race is being towed; from pit road, or before it ever
      // raced, it has simply left (garage, disconnected).
      if (!h.towing && race && racingPhase && h.lastInWorldOnPit === false) h.towing = true;
      return h.towing ? 'towing' : 'out';
    }

    // A tow puts the car in its stall at once, from the track: it never passes the approach to the pits (surface 2) or
    // pit road, which a car that drives in always does. It stays towed until it leaves the stall.
    if (car.trackSurface !== IN_PIT_STALL) h.towing = false;
    else if (
      !h.towing &&
      race &&
      racingPhase &&
      h.lastInWorldOnPit === false &&
      prev.surface !== null &&
      prev.surface !== IN_PIT_STALL &&
      prev.surface !== APPROACHING_PITS &&
      !prev.onPit &&
      prev.ts !== null &&
      ts - prev.ts <= ARRIVAL_GAP_MS
    )
      h.towing = true;
    if (h.towing) {
      h.lastInWorldOnPit = true;
      this.clearWindow(h);
      return 'towing';
    }
    if (car.onPitRoad) {
      h.lastInWorldOnPit = true;
      this.clearWindow(h);
      return 'pit';
    }
    if (h.lastInWorldOnPit === true) h.leftPitAt = ts;
    h.lastInWorldOnPit = false;

    this.record(h, car.lapDistPct, ts);

    if (car.trackSurface === OFF_TRACK) return 'off_track';

    const window = this.fullWindow(h, ts);
    if (!window || session.trackLengthMeters <= 0) return 'racing';

    const metres = window.laps * session.trackLengthMeters;
    if (racingPhase && metres < STOPPED_METRES) return 'stopped';

    const lapTime = referenceLapTime(car);
    const inGrace = h.leftPitAt !== null && ts - h.leftPitAt < PIT_EXIT_GRACE_MS;
    if (race && session.phase === 'Racing' && lapTime !== null && !inGrace) {
      const speed = metres / (window.spanMs / 1000);
      const normal = session.trackLengthMeters / lapTime;
      if (speed < SLOW_FRACTION * normal) return 'slow';
    }

    return 'racing';
  }

  reset(): void {
    this.cars.clear();
  }

  private history(carIdx: number): CarHistory {
    let h = this.cars.get(carIdx);
    if (!h) {
      h = {
        samples: [],
        lastPct: null,
        lastInWorldOnPit: null,
        towing: false,
        leftPitAt: null,
        prevSurface: null,
        prevOnPit: false,
        prevTs: null,
      };
      this.cars.set(carIdx, h);
    }
    return h;
  }

  private clearWindow(h: CarHistory): void {
    h.samples = [];
    h.lastPct = null;
  }

  private record(h: CarHistory, pct: number, ts: number): void {
    if (h.lastPct === null || h.samples.length === 0) {
      h.samples = [{ ts, progress: 0 }];
      h.lastPct = pct;
      return;
    }

    let delta = pct - h.lastPct;
    // Crossing start/finish wraps the lap position.
    if (delta < -0.5) delta += 1;
    else if (delta > 0.5) delta -= 1;
    h.lastPct = pct;

    if (delta < -RESET_DROP) {
      h.samples = [{ ts, progress: 0 }];
      return;
    }

    const last = h.samples[h.samples.length - 1];
    h.samples.push({ ts, progress: last.progress + delta });

    // Keep one sample at or before the window's start, so a full window can span the whole 3 s.
    while (h.samples.length > 2 && h.samples[1].ts <= ts - WINDOW_MS) h.samples.shift();
  }

  private fullWindow(h: CarHistory, ts: number): { laps: number; spanMs: number } | null {
    const first = h.samples[0];
    const last = h.samples[h.samples.length - 1];
    if (!first || ts - first.ts < WINDOW_MS) return null;
    return { laps: last.progress - first.progress, spanMs: last.ts - first.ts };
  }
}
