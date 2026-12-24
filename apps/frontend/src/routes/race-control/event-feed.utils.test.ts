import type { CarState, HeroState, RaceEvent, RaceState } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  chipOf,
  DEFAULT_CHIPS,
  describeEvent,
  formatEventTime,
  visibleEvents,
  type EventChip,
} from './spotter-view.utils';

function car(over: Partial<CarState>): CarState {
  return {
    carIdx: 0,
    carNumber: '0',
    driverName: 'Driver',
    carClassId: 1,
    status: 'racing',
    ...over,
  } as CarState;
}

const RACE = {
  session: { sessionId: 's1' },
  field: {
    7: car({ carIdx: 7, carNumber: '7', driverName: 'Kottke' }),
    22: car({ carIdx: 22, carNumber: '22', driverName: 'Stone' }),
    88: car({ carIdx: 88, carNumber: '88', driverName: 'Ruiz' }),
    31: car({ carIdx: 31, carNumber: '31', driverName: 'Kato', carClassId: 2 }),
  },
  hero: { ...car({ carIdx: 7, carNumber: '7', driverName: 'Kottke' }) } as HeroState,
  signals: { activeBattles: [], pitWindowOpen: false },
} as unknown as RaceState;

function event(
  type: string,
  payload: Record<string, unknown> = {},
  over: Partial<RaceEvent> = {},
): RaceEvent {
  return {
    type: type as RaceEvent['type'],
    sessionId: 's1',
    sessionTime: 2292,
    lapNumber: 21,
    lapDistPct: 0.5,
    payload,
    ...over,
  };
}

const describe1 = (type: string, payload: Record<string, unknown> = {}) =>
  describeEvent(event(type, payload), RACE);

describe('describeEvent', () => {
  it('says a car went into trouble, in red', () => {
    expect(
      describe1('competitor:status_change', { carIdx: 22, from: 'racing', to: 'stopped' }),
    ).toEqual({
      text: '#22 Stone stopped',
      tone: 'trouble',
    });
    expect(describe1('competitor:status_change', { carIdx: 22, to: 'off_track' }).text).toBe(
      '#22 Stone went off track',
    );
    expect(describe1('competitor:status_change', { carIdx: 22, to: 'slow' }).text).toBe(
      '#22 Stone is slow',
    );
    expect(describe1('competitor:status_change', { carIdx: 22, to: 'towing' }).text).toBe(
      '#22 Stone is being towed',
    );
  });

  it('says a car came out of trouble, plainly', () => {
    expect(
      describe1('competitor:status_change', { carIdx: 22, from: 'stopped', to: 'racing' }),
    ).toEqual({
      text: '#22 Stone is moving again',
      tone: 'neutral',
    });
    expect(
      describe1('competitor:status_change', { carIdx: 22, from: 'slow', to: 'pit' }).text,
    ).toBe('#22 Stone is in the pits');
    expect(
      describe1('competitor:status_change', { carIdx: 22, from: 'towing', to: 'out' }).text,
    ).toBe('#22 Stone is out');
  });

  it('calls our car Us and an unknown car by its index', () => {
    expect(describe1('hero:status_change', { carIdx: 7, to: 'off_track' }).text).toBe(
      'Us went off track',
    );
    expect(describe1('competitor:pit_entry', { carIdx: 14 }).text).toBe('Car 14 pits');
  });

  it('describes pit stops in amber', () => {
    expect(describe1('competitor:pit_entry', { carIdx: 22 })).toEqual({
      text: '#22 Stone pits',
      tone: 'pit',
    });
    expect(describe1('hero:pit_exit', { carIdx: 7 })).toEqual({
      text: 'Us leaves the pits',
      tone: 'pit',
    });
  });

  it('describes position changes up and down, ours in lime', () => {
    expect(describe1('competitor:position_change', { carIdx: 88, from: 4, to: 3 })).toEqual({
      text: '#88 Ruiz up to P3',
      tone: 'neutral',
    });
    expect(describe1('hero:position_change', { carIdx: 7, from: 3, to: 5 })).toEqual({
      text: 'Us down to P5',
      tone: 'us',
    });
  });

  it('describes battles', () => {
    const ids = { leadCarIdx: 7, trailCarIdx: 88 };
    expect(describe1('gap:closing', { ...ids, gapSeconds: 1.24, lapsToContact: 3.2 }).text).toBe(
      '#88 Ruiz closing on Us · 1.2s, ~3 laps',
    );
    expect(describe1('gap:closing', { ...ids, gapSeconds: 1.24, lapsToContact: null }).text).toBe(
      '#88 Ruiz closing on Us · 1.2s',
    );
    expect(describe1('gap:battle', { ...ids, gapSeconds: 0.4 }).text).toBe(
      '#88 Ruiz and Us battling · 0.4s',
    );
    expect(describe1('gap:resolved', ids).text).toBe('#88 Ruiz and Us: battle over');
    expect(describe1('gap:pulling_away', { ...ids, gapDelta: 0.2 }).text).toBe(
      'Us pulling away from #88 Ruiz',
    );
  });

  it('describes flags, the safety car and the session phase', () => {
    expect(describe1('session:flag_yellow')).toEqual({ text: 'Yellow flag', tone: 'pit' });
    expect(describe1('session:flag_green').text).toBe('Green flag');
    expect(describe1('session:flag_checkered').text).toBe('Checkered flag');
    expect(describe1('session:safety_car_deployed')).toEqual({
      text: 'Safety car out',
      tone: 'pit',
    });
    expect(describe1('session:safety_car_cleared').text).toBe('Safety car in');
    expect(describe1('session:phase_change', { from: 'Formation', to: 'Racing' }).text).toBe(
      'Session: Racing',
    );
  });

  it("describes our car's own signals in lime", () => {
    expect(describe1('hero:incident')).toEqual({ text: 'Incident', tone: 'trouble' });
    expect(describe1('hero:fuel_critical')).toEqual({ text: 'Fuel critical', tone: 'us' });
    expect(describe1('hero:lap_complete')).toEqual({ text: 'Lap 21 complete', tone: 'us' });
  });
});

describe('formatEventTime', () => {
  it('gives the lap and the session time', () => {
    expect(formatEventTime(event('session:flag_yellow'))).toBe('L21 · 38:12');
    expect(formatEventTime(event('session:flag_yellow', {}, { sessionTime: 3723 }))).toBe(
      'L21 · 1:02:03',
    );
  });

  it('dashes an unknown lap or time', () => {
    expect(
      formatEventTime(event('session:flag_yellow', {}, { lapNumber: null, sessionTime: null })),
    ).toBe('— · —');
  });
});

describe('a repair time cleared by hand', () => {
  it('names who cleared it and what was left', () => {
    expect(
      describe1('hero:repair_cleared', {
        userId: 7,
        name: 'Jordan Hayes',
        clearedS: 490,
        optClearedS: 18,
        seenAt: 1000,
      }),
    ).toEqual({ text: 'Jordan Hayes cleared the repair time (about 8:28 left)', tone: 'us' });
  });

  it('still reads without a name', () => {
    expect(describe1('hero:repair_cleared', { clearedS: 45, optClearedS: 0 }).text).toBe(
      'Someone cleared the repair time (about 45 s left)',
    );
  });
});

describe('chipOf', () => {
  const cases: Array<[string, EventChip | null]> = [
    ['competitor:status_change', 'trouble'],
    ['session:flag_yellow', 'trouble'],
    ['session:safety_car_deployed', 'trouble'],
    ['session:phase_change', 'trouble'],
    ['hero:incident', 'trouble'],
    ['hero:pit_entry', 'pits'],
    ['competitor:pit_exit', 'pits'],
    ['competitor:position_change', 'positions'],
    ['gap:battle', 'battles'],
    ['hero:fuel_critical', 'ours'],
    ['hero:blue_flag', 'ours'],
    ['hero:repair_cleared', 'trouble'],
    ['hero:lap_complete', 'laps'],
    ['source:upgraded', null],
  ];
  it.each(cases)('puts %s under %s', (type, chip) => expect(chipOf(type)).toBe(chip));

  it('turns on trouble, pits, positions and battles by default', () => {
    expect([...DEFAULT_CHIPS].sort()).toEqual(['battles', 'pits', 'positions', 'trouble']);
  });
});

describe('visibleEvents', () => {
  const events = [
    event('competitor:position_change', { carIdx: 31, from: 3, to: 2 }),
    event('competitor:status_change', { carIdx: 31, from: 'racing', to: 'stopped' }),
    event('competitor:pit_entry', { carIdx: 88 }),
    event('gap:battle', { leadCarIdx: 31, trailCarIdx: 44 }),
    event('session:flag_yellow'),
    event('hero:fuel_critical'),
    event('source:upgraded'),
  ];
  const types = (list: RaceEvent[]) =>
    list.map((e) => `${e.type}:${String(e.payload.carIdx ?? e.payload.leadCarIdx ?? '')}`);

  it("hides other classes' competitor events in Class scope, keeping trouble, flags and our class", () => {
    expect(
      types(visibleEvents(events, { chips: DEFAULT_CHIPS, scope: 'class', race: RACE })),
    ).toEqual(['competitor:status_change:31', 'competitor:pit_entry:88', 'session:flag_yellow:']);
  });

  it('shows every class in All scope', () => {
    expect(visibleEvents(events, { chips: DEFAULT_CHIPS, scope: 'all', race: RACE })).toHaveLength(
      5,
    );
  });

  it("shows our car's signals only with their chip on", () => {
    const chips = new Set<EventChip>([...DEFAULT_CHIPS, 'ours']);
    expect(types(visibleEvents(events, { chips, scope: 'all', race: RACE }))).toContain(
      'hero:fuel_critical:',
    );
  });

  it('never shows source:upgraded', () => {
    const all = new Set<EventChip>(['trouble', 'pits', 'positions', 'battles', 'ours', 'laps']);
    expect(types(visibleEvents(events, { chips: all, scope: 'all', race: RACE }))).not.toContain(
      'source:upgraded:',
    );
  });

  it('treats Class as All without a player car', () => {
    const noHero = { ...RACE, hero: null } as RaceState;
    expect(
      visibleEvents(events, { chips: DEFAULT_CHIPS, scope: 'class', race: noHero }),
    ).toHaveLength(5);
  });
});
