import type { CarState, RaceState } from '@iracing-engineer/types';
import { gapLabel, type Side, type TrendTone } from './battle.utils';
import { formatLapTime } from './driver-view.utils';
import { progress, referenceLapTime, standings } from './spotter-view.utils';

// The Insights drawer's Class table (Docs/Specs/spotter-insights-views.md).

const UNKNOWN = '—';
/** A difference this small between two averages is no difference. */
const SAME_PACE = 0.05;

export interface ClassRow {
  carIdx: number;
  position: string;
  carNumber: string;
  team: string;
  isUs: boolean;
  drivers: string;
  best: string;
  average: string;
  /** Places gained since the start; "" outside a race. */
  places: string;
  distance: string;
  trend: string;
  tone: TrendTone;
}

export const isRace = (race: RaceState) => race.session?.sessionType === 'Race';

/** Our laps still to run, or null when neither the lap count nor the clock says. */
function lapsLeft(race: RaceState): number | null {
  const { lapsRemaining, timeRemaining } = race.session;
  if (lapsRemaining !== null) return lapsRemaining;
  const pace = race.hero?.paceAvg;
  return timeRemaining !== null && pace ? timeRemaining / pace : null;
}

/** A car whose lap position says where it is now. */
const placed = (car: CarState) => car.status !== 'out' && car.lapCompleted >= 0;

function places(car: CarState): string {
  const start = car.startPosition;
  if (!start || car.classPosition <= 0) return UNKNOWN;
  const gained = start.classPosition - car.classPosition;
  const text = gained > 0 ? `+${gained}` : gained < 0 ? `−${-gained}` : '0';
  return start.lap > 1 ? `${text} since L${start.lap}` : text;
}

function trendOf(
  side: Side,
  hero: CarState,
  car: CarState,
  left: number | null,
): { trend: string; tone: TrendTone } {
  if (car.paceAvg === null || hero.paceAvg === null) return { trend: UNKNOWN, tone: 'muted' };
  const slower = car.paceAvg - hero.paceAvg;
  if (Math.abs(slower) <= SAME_PACE) return { trend: 'Same pace', tone: 'muted' };

  const rate = `${Math.abs(slower).toFixed(1)} s/lap`;
  // The gap shrinks when the car in front is the slower one.
  const closing = side === 'ahead' ? slower > 0 : slower < 0;
  if (!closing) {
    return {
      trend: `${side === 'ahead' ? 'Dropping back' : 'Pulling away'} ${rate}`,
      tone: 'muted',
    };
  }

  const tone = side === 'ahead' ? 'good' : 'bad';
  const what = side === 'ahead' ? `Catching ${rate}` : 'They catch us';
  const lapTime = referenceLapTime(hero);
  if (lapTime === null) return { trend: what, tone };
  const laps = (Math.abs(progress(car) - progress(hero)) * lapTime) / Math.abs(slower);
  if (left !== null && laps > left) return { trend: 'Not before the finish', tone: 'muted' };
  const whole = Math.round(laps);
  const count = laps < 1 ? '<1 lap' : `~${whole} lap${whole === 1 ? '' : 's'}`;
  return { trend: `${what} · ${count}`, tone };
}

/** The followed car's class in race order. */
export function classRows(race: RaceState): ClassRow[] {
  const hero = race.hero;
  if (!hero) return [];
  const racing = isRace(race);
  const left = racing ? lapsLeft(race) : null;
  const lapTime = referenceLapTime(hero);

  return standings(race, 'class').map(({ car, isUs, position }) => {
    let distance = UNKNOWN;
    let trend: { trend: string; tone: TrendTone } = { trend: UNKNOWN, tone: 'muted' };
    if (!isUs && placed(car) && placed(hero)) {
      const side: Side = progress(car) > progress(hero) ? 'ahead' : 'behind';
      const laps = Math.abs(progress(car) - progress(hero));
      if (laps >= 1 || lapTime !== null) {
        distance = gapLabel(side, hero, car, laps * (lapTime ?? 0));
      }
      trend = trendOf(side, hero, car, left);
    }
    return {
      carIdx: car.carIdx,
      position: position > 0 ? `P${position}` : UNKNOWN,
      carNumber: car.carNumber,
      team: car.teamName || car.driverName,
      isUs,
      drivers: car.driversSeen === null ? UNKNOWN : String(car.driversSeen),
      best: formatLapTime(car.bestLapTime),
      average: formatLapTime(car.paceAvg),
      places: racing ? places(car) : '',
      distance,
      ...trend,
    };
  });
}
