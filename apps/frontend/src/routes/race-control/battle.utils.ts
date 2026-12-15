import type { CarState, GapPair, RaceState } from '@iracing-engineer/types';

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

function contact(laps: number | null): string {
  if (laps === null) return '';
  if (laps < 1) return ' · <1 lap';
  const whole = Math.round(laps);
  return ` · ~${whole} lap${whole === 1 ? '' : 's'}`;
}

/** "Catching 0.2 s/lap · ~7 laps", toned for our side of the pair. */
export function trend(side: Side, pair: GapPair): { text: string; tone: TrendTone } {
  const rate = pair.closingRate;
  const rateText = rate === null ? '' : `${Math.abs(rate).toFixed(1)} s/lap`;

  let text: string;
  let tone: TrendTone = 'muted';
  if (rate === null) {
    text = 'Measuring…';
  } else if (rate > STEADY_RATE) {
    text = `${side === 'ahead' ? 'Catching' : 'Catching us'} ${rateText}${contact(pair.lapsToContact)}`;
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
