import type { CarState, GapPair, RaceState } from '@iracing-engineer/types';
import { formatLapTime } from './driver-view.utils';

// Gaining and losing on us: Docs/Specs/race-control-battles.md §2.

export interface HeroGap {
  car: CarState;
  pair: GapPair;
}

/** The gap model's pairs with the car ahead and behind us in class; null when there is none. */
export function heroGaps(race: RaceState): { ahead: HeroGap | null; behind: HeroGap | null } {
  const hero = race.hero;
  if (!hero) return { ahead: null, behind: null };
  const gaps = race.signals?.gaps ?? [];
  const field = race.field ?? {};

  const withCar = (pair: GapPair | undefined, carIdx: (p: GapPair) => number): HeroGap | null => {
    const car = pair ? field[carIdx(pair)] : undefined;
    return pair && car ? { car, pair } : null;
  };

  return {
    ahead: withCar(
      gaps.find((p) => p.trailCarIdx === hero.carIdx),
      (p) => p.leadCarIdx,
    ),
    behind: withCar(
      gaps.find((p) => p.leadCarIdx === hero.carIdx),
      (p) => p.trailCarIdx,
    ),
  };
}

export type Side = 'ahead' | 'behind';
export type TrendTone = 'good' | 'bad' | 'muted';

export const TREND_CLASS: Record<TrendTone, string> = {
  good: 'text-brand-500',
  bad: 'text-danger-500',
  muted: 'text-text-muted',
};

/** A rate this small reads as noise, not a trend. */
const STEADY_RATE = 0.05;

/** At least two digits before the decimal point, for the Ahead / Behind plate. `s/lap` values are not padded. */
function pad(value: number, decimals = 0): string {
  return value.toFixed(decimals).padStart(decimals ? decimals + 3 : 2, '0');
}

function contact(laps: number | null, padded: boolean): string {
  if (laps === null) return '';
  const count = (n: number) => (padded ? pad(n) : String(n));
  if (laps < 1) return ` · <${count(1)} lap`;
  const whole = Math.round(laps);
  return ` · ~${count(whole)} lap${whole === 1 ? '' : 's'}`;
}

/** "+01.4s", or "+01 Lap" once the two cars are a whole lap or more apart on track. */
export function gapLabel(side: Side, hero: CarState, car: CarState, gapSeconds: number): string {
  const sign = side === 'ahead' ? '+' : '−';
  const laps = Math.floor(
    Math.abs(car.lapCompleted + car.lapDistPct - (hero.lapCompleted + hero.lapDistPct)),
  );
  if (laps >= 1) return `${sign}${pad(laps)} Lap${laps === 1 ? '' : 's'}`;
  return `${sign}${pad(gapSeconds, 1)}s`;
}

/** A difference this small between two averages is no difference. */
const SAME_PACE = 0.05;

/** "L05 01:41.2 · 0.4 s/lap faster than us": the car's recent average against ours. */
export function pace(side: Side, hero: CarState, car: CarState): { text: string; tone: TrendTone } {
  if (car.paceAvg === null) return { text: 'L05 —', tone: 'muted' };
  // Padded to "01:41.2".
  const average = `L${pad(car.paceLaps)} ${formatLapTime(car.paceAvg).padStart(7, '0')}`;
  if (hero.paceAvg === null) return { text: average, tone: 'muted' };

  const slower = car.paceAvg - hero.paceAvg;
  if (Math.abs(slower) <= SAME_PACE) return { text: `${average} · same as us`, tone: 'muted' };
  const text = `${average} · ${Math.abs(slower).toFixed(1)} s/lap ${slower < 0 ? 'faster' : 'slower'} than us`;
  if (side === 'behind' && slower < 0) return { text, tone: 'bad' };
  if (side === 'ahead' && slower > 0) return { text, tone: 'good' };
  return { text, tone: 'muted' };
}

/** "Catching 0.2 s/lap · ~7 laps", toned for our side of the pair. */
export function trend(
  side: Side,
  pair: GapPair,
  { padded = false } = {},
): { text: string; tone: TrendTone } {
  const rate = pair.closingRate;
  const rateText = rate === null ? '' : `${Math.abs(rate).toFixed(1)} s/lap`;

  let text: string;
  let tone: TrendTone = 'muted';
  if (rate === null) {
    text = 'Measuring…';
  } else if (rate > STEADY_RATE) {
    text = `${side === 'ahead' ? 'Catching' : 'Catching us'} ${rateText}${contact(pair.lapsToContact, padded)}`;
    tone = side === 'ahead' ? 'good' : 'bad';
  } else if (rate < -STEADY_RATE) {
    text = `${side === 'ahead' ? 'Dropping' : 'Pulling away'} ${rateText}`;
  } else {
    text = 'Steady';
  }

  if (pair.battleStatus === 'battle') {
    return { text: `Battle · ${text}`, tone: side === 'ahead' ? 'good' : 'bad' };
  }
  return { text, tone };
}
