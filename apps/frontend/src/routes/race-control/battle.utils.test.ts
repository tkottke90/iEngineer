import type { CarState, GapPair, HeroState, RaceState } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { gapLabel, heroGaps, pace, trend } from './battle.utils';

function car(carIdx: number): CarState {
  return {
    carIdx,
    carNumber: String(carIdx),
    driverName: `Driver ${carIdx}`,
    carClassId: 1,
  } as CarState;
}

function pair(over: Partial<GapPair>): GapPair {
  return {
    leadCarIdx: 0,
    trailCarIdx: 1,
    gapSeconds: 1.4,
    closingRate: null,
    lapsToContact: null,
    battleStatus: 'open',
    ...over,
  };
}

function race(gaps: GapPair[], heroIdx: number | null = 2): RaceState {
  const field = Object.fromEntries([0, 1, 2, 3, 4].map((i) => [i, car(i)]));
  const hero = heroIdx === null ? null : ({ ...field[heroIdx] } as HeroState);
  return {
    session: null,
    field,
    hero,
    signals: { activeBattles: [], gaps, pitWindowOpen: false },
  } as unknown as RaceState;
}

describe('heroGaps', () => {
  const ahead = pair({ leadCarIdx: 1, trailCarIdx: 2, gapSeconds: 1.4 });
  const behind = pair({ leadCarIdx: 2, trailCarIdx: 3, gapSeconds: 0.6 });

  it('takes the car ahead from the pair we trail', () => {
    expect(heroGaps(race([ahead, behind])).ahead).toEqual({ car: car(1), pair: ahead });
  });

  it('takes the car behind from the pair we lead', () => {
    expect(heroGaps(race([ahead, behind])).behind).toEqual({ car: car(3), pair: behind });
  });

  it('has nobody ahead when we lead the class', () => {
    expect(heroGaps(race([behind]))).toEqual({
      ahead: null,
      behind: { car: car(3), pair: behind },
    });
  });

  it('has nobody behind when we are last in the class', () => {
    expect(heroGaps(race([ahead]))).toEqual({ ahead: { car: car(1), pair: ahead }, behind: null });
  });

  it('has nobody on either side without a player car', () => {
    expect(heroGaps(race([ahead, behind], null))).toEqual({ ahead: null, behind: null });
  });

  it('ignores pairs we are not in', () => {
    const others = pair({ leadCarIdx: 0, trailCarIdx: 4 });
    expect(heroGaps(race([others]))).toEqual({ ahead: null, behind: null });
  });

  it('has nobody on either side when the signals carry no gaps', () => {
    const r = race([]);
    r.signals = { activeBattles: [], pitWindowOpen: false } as unknown as RaceState['signals'];
    expect(heroGaps(r)).toEqual({ ahead: null, behind: null });
  });

  it('has nobody on a side whose car is not in the field', () => {
    const r = race([pair({ leadCarIdx: 9, trailCarIdx: 2 })]);
    expect(heroGaps(r).ahead).toBeNull();
  });
});

describe('trend', () => {
  it('is lime catching the car ahead, with the laps to contact', () => {
    expect(trend('ahead', pair({ closingRate: 0.2, lapsToContact: 7 }))).toEqual({
      text: 'Catching 0.2 s/lap · ~7 laps',
      tone: 'good',
    });
  });

  it('is muted dropping back from the car ahead', () => {
    expect(trend('ahead', pair({ closingRate: -0.3 }))).toEqual({
      text: 'Dropping 0.3 s/lap',
      tone: 'muted',
    });
  });

  it('is red when the car behind is catching us', () => {
    expect(trend('behind', pair({ closingRate: 0.3, lapsToContact: 2 }))).toEqual({
      text: 'Catching us 0.3 s/lap · ~2 laps',
      tone: 'bad',
    });
  });

  it('is muted pulling away from the car behind', () => {
    expect(trend('behind', pair({ closingRate: -0.2 }))).toEqual({
      text: 'Pulling away 0.2 s/lap',
      tone: 'muted',
    });
  });

  it('is steady within 0.05 s/lap either way', () => {
    expect(trend('ahead', pair({ closingRate: 0.04 }))).toEqual({ text: 'Steady', tone: 'muted' });
    expect(trend('behind', pair({ closingRate: -0.04 }))).toEqual({
      text: 'Steady',
      tone: 'muted',
    });
  });

  it('is steady at exactly ±0.05 s/lap', () => {
    expect(trend('ahead', pair({ closingRate: 0.05 })).text).toBe('Steady');
    expect(trend('ahead', pair({ closingRate: -0.05 })).text).toBe('Steady');
  });

  it('is measuring while the rate is unknown', () => {
    expect(trend('ahead', pair({ closingRate: null }))).toEqual({
      text: 'Measuring…',
      tone: 'muted',
    });
  });

  it('rounds the rate to one decimal', () => {
    expect(trend('ahead', pair({ closingRate: 0.26 })).text).toBe('Catching 0.3 s/lap');
  });

  it('leaves out the laps to contact when they are unknown', () => {
    expect(trend('behind', pair({ closingRate: 0.3, lapsToContact: null })).text).toBe(
      'Catching us 0.3 s/lap',
    );
  });

  it('rounds the laps to contact', () => {
    expect(trend('ahead', pair({ closingRate: 0.2, lapsToContact: 6.6 })).text).toBe(
      'Catching 0.2 s/lap · ~7 laps',
    );
  });

  it('says one lap in the singular', () => {
    expect(trend('ahead', pair({ closingRate: 0.2, lapsToContact: 1.2 })).text).toBe(
      'Catching 0.2 s/lap · ~1 lap',
    );
  });

  it('says under a lap below one', () => {
    expect(trend('behind', pair({ closingRate: 0.5, lapsToContact: 0.4 })).text).toBe(
      'Catching us 0.5 s/lap · <1 lap',
    );
  });

  it('marks a battle with the car ahead in lime whatever the rate', () => {
    expect(trend('ahead', pair({ battleStatus: 'battle', closingRate: -0.2 }))).toEqual({
      text: 'Battle · Dropping 0.2 s/lap',
      tone: 'good',
    });
  });

  it('marks a battle with the car behind in red whatever the rate', () => {
    expect(trend('behind', pair({ battleStatus: 'battle', closingRate: 0.01 }))).toEqual({
      text: 'Battle · Steady',
      tone: 'bad',
    });
  });
});

const on = (o: Partial<CarState>): CarState =>
  ({ lapCompleted: 10, lapDistPct: 0.5, ...o }) as CarState;

describe('gapLabel', () => {
  it('shows padded seconds under a lap', () => {
    expect(gapLabel('ahead', on({}), on({ lapCompleted: 11, lapDistPct: 0.4 }), 1.4)).toBe(
      '+01.4s',
    );
    expect(gapLabel('behind', on({}), on({}), 99.96)).toBe('−100.0s');
  });

  it('shows whole laps from one lap apart', () => {
    expect(gapLabel('ahead', on({}), on({ lapCompleted: 11 }), 101)).toBe('+01 Lap');
    expect(gapLabel('behind', on({}), on({ lapCompleted: 8, lapDistPct: 0.4 }), 220)).toBe(
      '−02 Laps',
    );
  });
});

describe('pace', () => {
  const us = on({ paceAvg: 101.6, paceLaps: 5 });
  const them = (paceAvg: number | null, paceLaps = 5) => on({ paceAvg, paceLaps });

  it('warns of a faster car behind', () => {
    expect(pace('behind', us, them(101.2))).toEqual({
      text: 'L05 01:41.2 · 0.4 s/lap faster than us',
      tone: 'bad',
    });
  });

  it('marks a slower car ahead as our gain', () => {
    expect(pace('ahead', us, them(102, 3))).toEqual({
      text: 'L03 01:42.0 · 0.4 s/lap slower than us',
      tone: 'good',
    });
  });

  it('is muted when the difference is no threat or gain, or none', () => {
    expect(pace('ahead', us, them(101.2)).tone).toBe('muted');
    expect(pace('behind', us, them(102)).tone).toBe('muted');
    expect(pace('behind', us, them(101.6)).text).toBe('L05 01:41.6 · same as us');
  });

  it('drops the comparison without our pace, and says so without theirs', () => {
    expect(pace('ahead', them(null, 0), them(101.2)).text).toBe('L05 01:41.2');
    expect(pace('ahead', us, them(null, 0)).text).toBe('L05 —');
  });
});

describe('trend on the plate', () => {
  it('pads the laps to contact but not the rate', () => {
    const closing = pair({ closingRate: 0.2, lapsToContact: 7 });
    expect(trend('ahead', closing, { padded: true }).text).toBe('Catching 0.2 s/lap · ~07 laps');
    const near = pair({ closingRate: 2, lapsToContact: 0.5 });
    expect(trend('ahead', near, { padded: true }).text).toBe('Catching 2.0 s/lap · <01 lap');
  });
});
