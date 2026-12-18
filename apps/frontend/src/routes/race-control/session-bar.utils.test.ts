import {
  SessionFlags as F,
  type SessionState,
  type StrategySnapshot,
  type WeatherState,
} from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import {
  clock,
  formatClock,
  heroFlags,
  mainFlag,
  milestones,
  weatherLine,
} from './session-bar.utils';

function session(over: Partial<SessionState> = {}): SessionState {
  return {
    sessionType: 'Race',
    sessionPhase: 'Racing',
    flags: 0,
    lapsRemaining: null,
    timeRemaining: null,
    weather: { tempCelsius: 24, humidity: 0.5, windSpeedMs: 2, skies: 'Clear' },
    ...over,
  } as SessionState;
}

const strategy = (raceLapsRemaining: number | null) =>
  ({ fuel: { raceLapsRemaining, raceLapsEstimated: true } }) as unknown as StrategySnapshot;

describe('mainFlag', () => {
  it.each([
    [F.red, 'red', 'Red flag'],
    [F.checkered, 'checkered', 'Checkered'],
    [F.caution, 'caution', 'Caution'],
    [F.cautionWaving, 'caution', 'Caution'],
    [F.white, 'white', 'White · last lap'],
    [F.yellow, 'yellow', 'Yellow · local'],
    [F.yellowWaving, 'yellow', 'Yellow · local'],
    [F.green, 'green', 'Green'],
  ])('shows bits %i as %s', (flags, kind, label) => {
    expect(mainFlag(session({ flags }))).toEqual({ kind, label });
  });

  it('puts red over every other flag', () => {
    expect(
      mainFlag(session({ flags: F.red | F.checkered | F.caution | F.white | F.green })).kind,
    ).toBe('red');
  });

  it('puts checkered over a caution', () => {
    expect(mainFlag(session({ flags: F.checkered | F.caution })).kind).toBe('checkered');
  });

  it('puts a caution over the white flag', () => {
    expect(mainFlag(session({ flags: F.caution | F.white })).kind).toBe('caution');
  });

  it('puts the white flag over a local yellow', () => {
    expect(mainFlag(session({ flags: F.white | F.yellow })).kind).toBe('white');
  });

  it('puts a local yellow over green', () => {
    expect(mainFlag(session({ flags: F.yellow | F.green })).kind).toBe('yellow');
  });

  it('is green while racing with no flag bits', () => {
    expect(mainFlag(session({ sessionPhase: 'Racing', flags: 0 }))).toEqual({
      kind: 'green',
      label: 'Green',
    });
  });

  it('is a caution in the Caution phase with no flag bits', () => {
    expect(mainFlag(session({ sessionPhase: 'Caution', flags: 0 }))).toEqual({
      kind: 'caution',
      label: 'Caution',
    });
  });

  it.each([
    ['PreSession', 'Pre-session'],
    ['Formation', 'Formation'],
    ['PostRace', 'Finished'],
  ] as const)('shows the %s phase when no flag is out', (sessionPhase, label) => {
    expect(mainFlag(session({ sessionPhase, flags: 0 }))).toEqual({ kind: 'none', label });
  });

  it('ignores bits that are not a main flag', () => {
    expect(
      mainFlag(session({ sessionPhase: 'Formation', flags: F.servicible | F.startReady })),
    ).toEqual({
      kind: 'none',
      label: 'Formation',
    });
  });
});

describe('milestones', () => {
  it.each([
    [F.oneLapToGreen, ['1 to green']],
    [F.tenToGo, ['10 to go']],
    [F.fiveToGo, ['5 to go']],
    [F.crossed, ['Halfway']],
  ])('tags bits %i', (flags, tags) => {
    expect(milestones(flags)).toEqual(tags);
  });

  it('lists several in order', () => {
    expect(milestones(F.crossed | F.fiveToGo | F.oneLapToGreen)).toEqual([
      '1 to green',
      '5 to go',
      'Halfway',
    ]);
  });

  it('has none without their bits', () => {
    expect(milestones(F.green | F.caution)).toEqual([]);
  });
});

describe('heroFlags', () => {
  it.each([
    [F.blue, 'blue', 'Blue flag'],
    [F.black, 'black', 'Black flag'],
    [F.furled, 'black', 'Black flag (warning)'],
    [F.repair, 'meatball', 'Meatball · repair'],
    [F.disqualify, 'dq', 'Disqualified'],
  ])('shows bits %i as a %s chip', (flags, kind, label) => {
    expect(heroFlags(flags)).toEqual([{ kind, label }]);
  });

  it('shows several at once', () => {
    expect(heroFlags(F.blue | F.repair).map((f) => f.label)).toEqual([
      'Blue flag',
      'Meatball · repair',
    ]);
  });

  it('shows none without their bits', () => {
    expect(heroFlags(F.green | F.servicible)).toEqual([]);
  });
});

describe('formatClock', () => {
  it.each([
    [0, '0:00'],
    [59.9, '0:59'],
    [1720, '28:40'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3725.4, '1:02:05'],
  ])('shows %f s as %s', (seconds, text) => {
    expect(formatClock(seconds)).toBe(text);
  });
});

describe('clock', () => {
  it('counts the laps to go', () => {
    expect(clock(session({ lapsRemaining: 18 }), null)).toEqual({
      value: '18',
      unit: 'laps to go',
      extra: null,
    });
  });

  it('says one lap in the singular', () => {
    expect(clock(session({ lapsRemaining: 1 }), null)?.unit).toBe('lap to go');
  });

  it('adds the time left when a lap race also has a time limit', () => {
    expect(clock(session({ lapsRemaining: 18, timeRemaining: 2470 }), null)).toEqual({
      value: '18',
      unit: 'laps to go',
      extra: '41:10 left',
    });
  });

  it('shows the time left and the estimated laps in a timed race', () => {
    expect(clock(session({ timeRemaining: 1720 }), strategy(14))).toEqual({
      value: '28:40',
      unit: 'left',
      extra: '~14 laps',
    });
  });

  it('shows the time left alone before the laps can be estimated', () => {
    expect(clock(session({ timeRemaining: 1720 }), strategy(null))).toEqual({
      value: '28:40',
      unit: 'left',
      extra: null,
    });
    expect(clock(session({ timeRemaining: 1720 }), null)).toEqual({
      value: '28:40',
      unit: 'left',
      extra: null,
    });
  });

  it('is null once the race is over', () => {
    expect(clock(session({ sessionPhase: 'PostRace', lapsRemaining: 0 }), null)).toBeNull();
  });

  it('shows a dash when neither is known', () => {
    expect(clock(session(), strategy(14))).toEqual({ value: '—', unit: '', extra: null });
  });
});

describe('weatherLine', () => {
  const weather = (over: Partial<WeatherState>) =>
    ({
      tempCelsius: 24.4,
      humidity: 0.503,
      windSpeedMs: 2.04,
      skies: 'Clear',
      ...over,
    }) as WeatherState;

  it('lists temperature, humidity, wind and skies', () => {
    expect(weatherLine(weather({}))).toBe('Air 24°C · 50% · wind 2.0 m/s · Clear');
  });

  it('shows wind as a whole number from 10 m/s', () => {
    expect(weatherLine(weather({ windSpeedMs: 12.6 }))).toBe(
      'Air 24°C · 50% · wind 13 m/s · Clear',
    );
  });

  it('leaves out the parts that are not known', () => {
    expect(weatherLine(weather({ tempCelsius: Number.NaN, skies: '' }))).toBe('50% · wind 2.0 m/s');
    expect(
      weatherLine(
        weather({
          humidity: null as unknown as number,
          windSpeedMs: undefined as unknown as number,
        }),
      ),
    ).toBe('Air 24°C · Clear');
  });

  it('is null when nothing is known', () => {
    expect(
      weatherLine({
        tempCelsius: Number.NaN,
        humidity: Number.NaN,
        windSpeedMs: Number.NaN,
        skies: '',
      } as WeatherState),
    ).toBeNull();
    expect(weatherLine(undefined)).toBeNull();
  });
});
