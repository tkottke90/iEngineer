import type { Figure, NextStop, StrategySnapshot } from '@iracing-engineer/types';
import { formatLapTime, UNKNOWN } from './driver-view.utils';
import { formatClock } from './session-bar.utils';

/** Seconds as "h:mm". */
export function hoursMinutes(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

export interface FigureRow {
  label: string;
  yours: string;
  seen: string;
  inUse: 'yours' | 'seen' | null;
  /** Entered and measured are more than 10 % apart. */
  differs: boolean;
}

/** Everything the Plan tab shows of the next stop, as text, so it re-renders only when something reads differently. */
export interface NextStopView {
  head: 'countdown' | 'due' | 'finish' | 'unknown-stop' | 'nothing';
  label: string;
  value: string;
  unit: string;
  detail: string;
  /** Percent of the stint run; null without a countdown. */
  progress: number | null;
  progressFrom: string;
  progressOf: string;
  source: string;
  warning: string;
  /** The last stop was typed in, so it can be changed. */
  enteredLap: number | null;
  ahead: Array<{ name: string; lap: string; in: string; at: string }>;
  more: string;
  lastStop: {
    lap: number;
    text: string;
    mark: 'splash' | 'none' | 'fill';
    auto: boolean;
  } | null;
  figures: FigureRow[];
}

const DIFFERS = 0.1;

function figureRow(
  label: string,
  { yours, seen }: Figure,
  inUse: FigureRow['inUse'],
  format: (v: number) => string,
): FigureRow {
  return {
    label,
    yours: yours === null ? UNKNOWN : format(yours),
    seen: seen === null ? UNKNOWN : format(seen),
    inUse,
    differs: yours !== null && seen !== null && Math.abs(seen - yours) > DIFFERS * yours,
  };
}

const measuredElseEntered = ({ yours, seen }: Figure): FigureRow['inUse'] =>
  seen !== null ? 'seen' : yours !== null ? 'yours' : null;

function figures(next: NextStop): FigureRow[] {
  const { fuelPerLap, lapTime, stintLaps } = next.figures;
  return [
    figureRow('Fuel / lap', fuelPerLap, measuredElseEntered(fuelPerLap), (v) => v.toFixed(2)),
    figureRow('Lap time', lapTime, measuredElseEntered(lapTime), formatLapTime),
    figureRow(
      'Stint',
      stintLaps,
      next.stintSource === 'seen' ? 'seen' : next.stintSource === 'yours' ? 'yours' : null,
      String,
    ),
  ];
}

function sourceLine(next: NextStop): string {
  if (next.basis === 'fuel') return 'From the fuel in the car';
  if (next.stintSource === 'seen')
    return `From our last ${next.fullStints} stint${next.fullStints === 1 ? '' : 's'}`;
  if (next.stintSource === 'measured') return 'From tank and measured fuel per lap';
  return next.stintSource === 'yours' ? 'From your figures' : '';
}

export function nextStopView(strategy: StrategySnapshot | null): NextStopView | null {
  const next = strategy?.pit.nextStop;
  if (!strategy || !next) return null;

  const view: NextStopView = {
    head: 'nothing',
    label: 'Pit in',
    value: UNKNOWN,
    unit: '',
    detail: '',
    progress: null,
    progressFrom: '',
    progressOf: '',
    source: sourceLine(next),
    warning: '',
    enteredLap: null,
    ahead: [],
    more: '',
    lastStop: null,
    figures: figures(next),
  };

  const stop = next.lastStop;
  if (stop) {
    const measured = strategy.pit.lastStop;
    const added =
      measured && measured.lap === stop.lap && measured.fuelAdded !== null
        ? ` · +${measured.fuelAdded.toFixed(1)} L`
        : '';
    const time = stop.durationS === null ? '' : ` · ${stop.durationS.toFixed(1)} s on pit road`;
    const mark =
      stop.mark === 'splash'
        ? ` · splash +${stop.litres?.toFixed(1)} L`
        : stop.mark === 'none'
          ? ` · no fuel${stop.auto ? ' (short stop)' : ''}`
          : '';
    view.lastStop = {
      lap: stop.lap,
      text: `Lap ${stop.lap}${time}${added}${mark}`,
      mark: stop.mark,
      auto: stop.auto,
    };
  }
  // A counted-from lap with no stop behind it, part-way through, was typed in.
  if (!stop && next.fromLap !== null && next.fromLap > 1) view.enteredLap = next.fromLap;

  if (next.noMoreStops) {
    return { ...view, head: 'finish', value: 'FINISH', detail: 'No more stops' };
  }
  if (next.needsLastStop && next.basis !== 'fuel') {
    return {
      ...view,
      head: 'unknown-stop',
      label: 'Stint length',
      value: next.stintLaps === null ? UNKNOWN : String(next.stintLaps),
      unit: next.stintLaps === null ? '' : 'laps',
      warning: 'Next stop unknown: no stop seen yet',
    };
  }
  if (next.pitLap === null || next.lapsToGo === null) {
    return {
      ...view,
      warning: next.splashUnknown
        ? 'Set fuel per lap to count from the splash'
        : next.stintLaps === null
          ? 'Nothing to go on yet: enter your figures'
          : 'Waiting for our lap count',
    };
  }

  const inS = next.ahead[0]?.inS ?? null;
  const due = next.lapsToGo === 0;
  view.head = due ? 'due' : 'countdown';
  view.value = due ? 'NOW' : String(next.lapsToGo);
  view.unit = due ? 'due' : next.lapsToGo === 1 ? 'lap' : 'laps';
  view.detail = `lap ~${next.pitLap}${inS === null || due ? '' : ` · about ${formatClock(inS)}`}`;
  if (next.fromLap !== null && next.currentLap !== null && next.pitLap > next.fromLap) {
    const run = Math.max(0, next.currentLap - next.fromLap);
    const length = next.pitLap - next.fromLap;
    view.progress = Math.min(100, Math.round((run / length) * 100));
    view.progressFrom = next.fromLap <= 1 ? 'from the start' : `stopped lap ${next.fromLap}`;
    view.progressOf = `${run} of ${length} laps`;
  }
  view.ahead = next.ahead.map((s, i) => ({
    name: i === 0 ? 'Next' : `+${i}`,
    lap: `~${s.lap}`,
    in: s.inS === null ? UNKNOWN : hoursMinutes(s.inS),
    at: s.raceTimeS === null ? UNKNOWN : hoursMinutes(s.raceTimeS),
  }));
  view.more = next.moreAfter ? `About ${next.moreAfter} more to the finish` : '';
  return view;
}
