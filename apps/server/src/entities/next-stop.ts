import type { Figure, NextStop, StopMark, StopMarkKind } from '@iracing-engineer/types';

/**
 * The next stop from our car's stints, the stop marks and the fuel figures (Docs/Specs/pit-plan-next-stop.md). Pure:
 * the same answer from stints seen live and stints read back from PostgreSQL.
 */

export interface StintRow {
  stintNo: number;
  startLap: number | null;
  /** The lap the car entered pit road on, for a stint closed by `pit_entry`. */
  endLap: number | null;
  closedReason: string | null;
}

export interface NextStopInput {
  stints: StintRow[];
  /** Seconds on pit road of each stop, by its lap. */
  stopDurations: ReadonlyMap<number, number>;
  marks: ReadonlyMap<number, StopMark>;
  currentLap: number | null;
  tankCapacity: number | null;
  /** Litres a stop leaves; null means a full tank. */
  stopFill: number | null;
  fuelPerLap: Figure;
  lapTime: Figure;
  /** An in-car fuel level (live, or counted down from a reading) and the lap of that reading. */
  reading: { level: number; lap: number } | null;
  raceLapsRemaining: number | null;
  sessionTime: number | null;
}

export interface NextStopResult {
  nextStop: NextStop;
  /** What the fuel estimate counts down from, when the stints place a fill. */
  fuelAnchor: { lap: number; litres: number } | null;
}

const FULL_STINTS_WANTED = 3;
const MEDIAN_OVER = 6;
/** A stint under this share of the expected one was cut short and says nothing about the next. */
const SHORT_STINT = 0.75;
/** A stop under this share of the median of the others took no service worth the name. */
const SHORT_STOP = 0.5;
const SHORT_STOP_OTHERS = 3;
const STOPS_AHEAD = 3;

interface Stop {
  lap: number;
  durationS: number | null;
  mark: StopMarkKind;
  auto: boolean;
  litres: number | null;
  /** Where the stint ending here was counted from; null when that is not known. */
  from: number | null;
}

interface Segment {
  from: number;
  known: boolean;
}

export function nextStop(input: NextStopInput): NextStopResult {
  const { currentLap, tankCapacity, fuelPerLap, lapTime } = input;
  const perLap = fuelPerLap.seen ?? fuelPerLap.yours;
  const fill =
    tankCapacity === null ? null : Math.min(tankCapacity, input.stopFill ?? tankCapacity);

  const { stops, lengths, running } = walk(input);
  const fueled = stops.filter((s) => s.mark !== 'none');
  const lastFueled = fueled.at(-1) ?? null;
  const last = stops.at(-1) ?? null;

  const capacity = tankCapacity !== null && perLap ? Math.floor(tankCapacity / perLap) : null;
  const reference = capacity ?? (lengths.length ? Math.max(...lengths) : null);
  const full = lengths
    .filter((n) => reference === null || n >= SHORT_STINT * reference)
    .slice(-MEDIAN_OVER);
  const seen = full.length ? Math.round(median(full)) : null;

  let stintLaps: number | null = null;
  let stintSource: NextStop['stintSource'] = null;
  if (seen !== null && full.length >= FULL_STINTS_WANTED) [stintLaps, stintSource] = [seen, 'seen'];
  else if (capacity !== null && capacity > 0)
    [stintLaps, stintSource] = [capacity, fuelPerLap.seen !== null ? 'measured' : 'yours'];
  else if (seen !== null) [stintLaps, stintSource] = [seen, 'seen'];

  // Where the running stint is counted from.
  const entered = [...input.marks.values()].find((m) => m.mark === 'entered')?.lap ?? null;
  let fromLap: number | null = running?.known ? running.from : null;
  let needsLastStop = false;
  if (fromLap === null) {
    const floor = lastFueled?.lap ?? 0;
    if (entered !== null && entered >= floor && (currentLap === null || entered <= currentLap))
      fromLap = entered;
    else if (currentLap !== null && stintLaps !== null && currentLap - floor <= stintLaps)
      fromLap = floor;
    else needsLastStop = currentLap !== null;
  }

  // What the last fill left in the tank, when it can be told.
  let anchorLitres = fill;
  let splashUnknown = false;
  let pitFromSplash: number | null = null;
  if (lastFueled && lastFueled.mark === 'splash' && lastFueled.lap === fromLap) {
    if (perLap && fill !== null && tankCapacity !== null) {
      const used = lastFueled.from === null ? null : (lastFueled.lap - lastFueled.from) * perLap;
      const arrival = used === null ? 0 : Math.max(0, fill - used);
      anchorLitres = Math.min(tankCapacity, arrival + (lastFueled.litres ?? 0));
      pitFromSplash = lastFueled.lap + Math.floor(anchorLitres / perLap);
    } else {
      splashUnknown = true;
      anchorLitres = null;
    }
  }

  let pitLap: number | null = null;
  let basis: NextStop['basis'] = null;
  if (input.reading && perLap && currentLap !== null && input.reading.lap >= (fromLap ?? 0)) {
    pitLap = currentLap + Math.floor(input.reading.level / perLap);
    basis = 'fuel';
    needsLastStop = false;
  } else if (pitFromSplash !== null) {
    pitLap = pitFromSplash;
    basis = 'stint';
  } else if (fromLap !== null && stintLaps !== null && !splashUnknown) {
    pitLap = fromLap + stintLaps;
    basis = 'stint';
  }

  const lapsToGo = pitLap === null || currentLap === null ? null : Math.max(0, pitLap - currentLap);
  const finish =
    currentLap === null || input.raceLapsRemaining === null
      ? null
      : currentLap + input.raceLapsRemaining;
  const noMoreStops = finish !== null && pitLap !== null && pitLap >= finish;

  const ahead: NextStop['ahead'] = [];
  let moreAfter: number | null = null;
  if (pitLap !== null && currentLap !== null && !noMoreStops) {
    const pace = lapTime.seen ?? lapTime.yours;
    const first = Math.max(pitLap, currentLap);
    for (let k = 0; k < STOPS_AHEAD; k++) {
      if (k > 0 && !stintLaps) break;
      const lap = first + k * (stintLaps ?? 0);
      if (finish !== null && lap >= finish) break;
      const inS = pace === null ? null : (lap - currentLap) * pace;
      ahead.push({
        lap,
        inS,
        raceTimeS: inS === null || input.sessionTime === null ? null : input.sessionTime + inS,
      });
    }
    if (finish !== null && stintLaps) {
      const total = Math.ceil((finish - first) / stintLaps);
      moreAfter = Math.max(0, total - ahead.length);
    }
  }

  const yours =
    tankCapacity !== null && fuelPerLap.yours ? Math.floor(tankCapacity / fuelPerLap.yours) : null;

  return {
    nextStop: {
      stintLaps,
      stintSource,
      fullStints: full.length,
      fromLap,
      currentLap,
      pitLap,
      lapsToGo,
      basis,
      needsLastStop,
      splashUnknown,
      ahead,
      moreAfter,
      noMoreStops,
      lastStop: last
        ? {
            lap: last.lap,
            durationS: last.durationS,
            mark: last.mark,
            auto: last.auto,
            litres: last.litres,
          }
        : null,
      figures: { fuelPerLap, lapTime, stintLaps: { yours, seen } },
    },
    fuelAnchor:
      fromLap !== null &&
      anchorLitres !== null &&
      (lastFueled?.lap === fromLap || entered === fromLap)
        ? { lap: fromLap, litres: anchorLitres }
        : null,
  };
}

/**
 * The stints in order: every stop, the lengths of the full stints, and the running one. A stop that took no fuel does
 * not end a stint. A stint is full when both its ends were seen, and no splash cut it or the one before it.
 */
function walk({ stints, stopDurations, marks }: NextStopInput) {
  const sorted = [...stints].sort((a, b) => a.stintNo - b.stintNo);
  const durations = [...stopDurations.entries()];
  const stops: Stop[] = [];
  const lengths: number[] = [];
  let segment: Segment | null = null;
  let afterSplash = false;
  let previous: StintRow | null = null;

  for (const stint of sorted) {
    if (!segment && stint.startLap !== null) {
      const followsStop =
        previous?.closedReason === 'pit_entry' && previous.stintNo === stint.stintNo - 1;
      // A stint after a stop is counted from the stop's lap, the one it shows as.
      segment = followsStop
        ? { from: previous!.endLap ?? stint.startLap, known: true }
        : { from: stint.startLap, known: stint.startLap <= 1 };
    }
    previous = stint;

    if (stint.closedReason === 'closed_on_recovery') {
      segment = null;
      continue;
    }
    if (stint.closedReason !== 'pit_entry' || stint.endLap === null) continue;

    const lap = stint.endLap;
    const durationS = stopDurations.get(lap) ?? null;
    const marked = marks.get(lap);
    let mark: StopMarkKind = 'fill';
    let auto = false;
    if (marked && marked.mark !== 'entered') mark = marked.mark;
    else if (durationS !== null) {
      const others = durations.filter(([l]) => l !== lap).map(([, d]) => d);
      if (others.length >= SHORT_STOP_OTHERS && durationS < SHORT_STOP * median(others)) {
        mark = 'none';
        auto = true;
      }
    }

    const from = segment?.known ? segment.from : null;
    stops.push({ lap, durationS, mark, auto, litres: marked?.litres ?? null, from });
    if (mark === 'none') continue;
    if (from !== null && mark !== 'splash' && !afterSplash) lengths.push(lap - from);
    afterSplash = mark === 'splash';
    segment = null;
  }

  const lastFueled = stops.filter((s) => s.mark !== 'none').at(-1);
  // Between the pit entry and the exit there is no stint yet: count from the stop.
  let running: Segment | null = segment;
  if (!running && previous?.closedReason === 'pit_entry' && lastFueled)
    running = { from: lastFueled.lap, known: true };
  return { stops, lengths, running };
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
