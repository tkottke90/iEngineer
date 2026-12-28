import type { DashboardDTO, HeroState, RaceState, StrategySnapshot } from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { samples } from '@/dashboard/samples';
import type { LiveSnapshot } from '@/models/live-state.model';
import { countRenders, type RenderCount } from '@/testing/render-count';
import { NotBoundError } from '@/services/api';
import { DriverView, Gaps, HeroRow, Readout } from './driver-view';

const HERO = {
  carIdx: 7,
  carNumber: '7',
  driverName: 'Sample Driver',
  carClassId: 1,
  position: 3,
  classPosition: 2,
  gapToLeader: 20,
  lapCompleted: 20,
  lastLapTime: 102.3,
  bestLapTime: 101.9,
  lapDeltaToBest: -0.31,
  fuelLevel: 42.1,
  throttle: 0.92,
  brake: 0,
  gear: 5,
  speed: 67.1,
  lapsSinceLastPit: 19,
  stintNo: 2,
  stintStartedAt: null,
} as unknown as HeroState;

const RACE = {
  session: null,
  hero: HERO,
  field: {
    7: HERO,
    12: {
      carIdx: 12,
      carNumber: '12',
      driverName: 'Hansen',
      carClassId: 1,
      classPosition: 1,
      gapToLeader: 18.6,
      lastLapTime: 102,
      bestLapTime: 101,
    },
  },
  signals: { activeBattles: [], gaps: [], pitWindowOpen: false },
} as unknown as RaceState;

const STRATEGY = {
  fuel: {
    level: 42.1,
    perLapAverage: 2.31,
    lapsOfFuel: 18.2,
    perLapLast: null,
    tankCapacity: null,
  },
  pit: { recommendation: { canFinishWithoutStop: false } },
} as unknown as StrategySnapshot;

function snapshot<T>(data: T): LiveSnapshot<T> {
  return { data, status: 'ready', error: null, receivedAt: 0 };
}

function ready<T>(data: T): Signal<LiveSnapshot<T>> {
  return signal(snapshot(data));
}

const DASHBOARD: DashboardDTO = { ...samples.live, strategy: STRATEGY };

describe('DriverView', () => {
  const host = document.createElement('div');

  afterEach(() => act(() => render(null, host)));

  function readouts() {
    return Object.fromEntries(
      [...host.querySelectorAll('.ht-readout')].map((el) => [
        el.closest('section')!.getAttribute('aria-label'),
        el.textContent,
      ]),
    );
  }

  it('shows position, delta, fuel and pit-in as the four large readouts', () => {
    render(<DriverView race={ready(RACE)} dashboard={ready(DASHBOARD)} />, host);
    expect(readouts()).toEqual({ Position: 'P3', Delta: '−0.31', Fuel: '42.1', 'Pit in': '18' });
  });

  it('shows the car ahead in class with its gap, and the inputs', () => {
    render(<DriverView race={ready(RACE)} dashboard={ready(DASHBOARD)} />, host);
    const text = host.textContent ?? '';
    expect(text).toContain('#12');
    expect(text).toContain('1.4');
    expect(host.querySelector('[aria-label="Throttle"]')?.getAttribute('aria-valuenow')).toBe('92');
    expect(text).toContain('242');
  });

  describe('gap trends', () => {
    const gapsPlate = () => host.querySelector('section[aria-label="Gaps"]');
    const trendLine = () => gapsPlate()?.querySelector('[data-tone]');
    const withGaps = (gaps: unknown[]) =>
      ({ ...RACE, signals: { ...RACE.signals, gaps } }) as unknown as RaceState;

    it('shows under the car ahead that we are catching it, in lime', () => {
      const pair = {
        leadCarIdx: 12,
        trailCarIdx: 7,
        gapSeconds: 1.4,
        closingRate: 0.2,
        lapsToContact: 7,
        battleStatus: 'closing',
      };
      render(<DriverView race={ready(withGaps([pair]))} dashboard={ready(DASHBOARD)} />, host);
      expect(trendLine()?.textContent).toBe('Catching 0.2 s/lap · ~7 laps');
      expect(trendLine()?.getAttribute('data-tone')).toBe('good');
    });

    it("says measuring when no pair matches the row's car", () => {
      const other = {
        leadCarIdx: 31,
        trailCarIdx: 7,
        gapSeconds: 0.3,
        closingRate: 0.4,
        lapsToContact: 1,
        battleStatus: 'battle',
      };
      render(<DriverView race={ready(withGaps([other]))} dashboard={ready(DASHBOARD)} />, host);
      expect(trendLine()?.textContent).toBe('Measuring…');
      expect(trendLine()?.getAttribute('data-tone')).toBe('muted');
    });
  });

  it('shows unknown values as a dash, never 0', () => {
    const hero = { ...HERO, position: 0, lapDeltaToBest: null, fuelLevel: null };
    render(
      <DriverView
        race={ready({ ...RACE, hero })}
        dashboard={ready({ ...DASHBOARD, strategy: null })}
      />,
      host,
    );
    expect(readouts()).toEqual({ Position: '—', Delta: '—', Fuel: '—', 'Pit in': '—' });
  });

  it("says a car other than the player's has no telemetry, in place of its fuel and inputs", () => {
    const hero = { ...HERO, fuelLevel: null, throttle: null, brake: null, speed: null, gear: null };
    render(
      <DriverView
        race={ready({ ...RACE, hero })}
        dashboard={ready({ ...DASHBOARD, strategy: null })}
      />,
      host,
    );

    expect(host.textContent).toContain('No telemetry from this car');
    expect(host.querySelector('[aria-label="Throttle"]')).toBeNull();
    expect(host.querySelector('[aria-label="Stint progress"]')).toBeNull();
    expect(readouts().Position).toBe('P3');
  });

  it("shows the server's fuel estimate for our car though its driver sends no car data", () => {
    const hero = { ...HERO, fuelLevel: null, throttle: null, brake: null, speed: null, gear: null };
    const strategy = {
      ...DASHBOARD.strategy!,
      fuel: { ...DASHBOARD.strategy!.fuel, source: 'estimated' as const, level: 53.4 },
    };
    render(
      <DriverView race={ready({ ...RACE, hero })} dashboard={ready({ ...DASHBOARD, strategy })} />,
      host,
    );

    expect(readouts().Fuel).toBe('53.4');
    const fuel = host.querySelector('section[aria-label="Fuel"]')!.textContent;
    expect(fuel).toContain('L est.');
    expect(fuel).not.toContain('No telemetry from this car');
    expect(host.querySelector('[aria-label="Stint progress"]')).not.toBeNull();
    // Nothing estimates the inputs.
    expect(host.querySelector('[aria-label="Throttle"]')).toBeNull();
  });

  it('shows the inputs of a car with telemetry', () => {
    render(<DriverView race={ready(RACE)} dashboard={ready(DASHBOARD)} />, host);

    expect(host.textContent).not.toContain('No telemetry from this car');
    expect(host.querySelector('[aria-label="Throttle"]')).not.toBeNull();
  });

  it('says there is no car when the race has no player car', () => {
    render(<DriverView race={ready({ ...RACE, hero: null })} dashboard={ready(DASHBOARD)} />, host);
    expect(host.textContent).toContain('No car to show.');
    expect(host.querySelector('.ht-readout')).toBeNull();
  });

  it('tells a user not bound to the live session, and shows none of its data', () => {
    const refused = {
      data: RACE,
      status: 'error' as const,
      error: new NotBoundError(),
      receivedAt: 0,
    };
    render(<DriverView race={signal(refused)} dashboard={ready(DASHBOARD)} />, host);
    expect(host.textContent).toContain('No live session for you.');
    expect(host.querySelector('.ht-readout')).toBeNull();
  });

  it('dims the readouts when the telemetry is stale', () => {
    const stale = { ...DASHBOARD, telemetry: { ...DASHBOARD.telemetry, stale: true } };
    render(<DriverView race={ready(RACE)} dashboard={ready(stale)} />, host);
    const tones = [...host.querySelectorAll('.ht-readout')].map((el) =>
      el.getAttribute('data-tone'),
    );
    expect(tones).toEqual(['dim', 'dim', 'dim', 'dim']);
  });

  it('dims the readouts when a feed is in error', () => {
    render(
      <DriverView
        race={signal({ ...snapshot(RACE), status: 'error' as const, error: new Error('offline') })}
        dashboard={ready(DASHBOARD)}
      />,
      host,
    );
    expect(host.querySelector('.ht-readout')?.getAttribute('data-tone')).toBe('dim');
  });

  it('labels an estimated fuel level and the pit-in it drives', () => {
    const estimated = {
      ...STRATEGY,
      fuel: {
        ...STRATEGY.fuel,
        source: 'estimated',
        level: 30.2,
        perLapAverage: 2.4,
        lapsOfFuel: 12.6,
      },
    } as unknown as StrategySnapshot;
    render(
      <DriverView race={ready(RACE)} dashboard={ready({ ...DASHBOARD, strategy: estimated })} />,
      host,
    );
    const sub = (label: string) =>
      host.querySelector(`section[aria-label="${label}"] p:last-child`)?.textContent;
    expect(sub('Fuel')).toBe('L est. · 2.40/lap');
    expect(sub('Pit in')).toBe('laps · est.');
  });

  it('shows the last lap beside the average, and how full the tank is', () => {
    const full = {
      ...STRATEGY,
      fuel: { ...STRATEGY.fuel, perLapLast: 2.45, tankCapacity: 60 },
    } as unknown as StrategySnapshot;
    render(
      <DriverView race={ready(RACE)} dashboard={ready({ ...DASHBOARD, strategy: full })} />,
      host,
    );
    const plate = host.querySelector('section[aria-label="Fuel"]')!;
    expect(plate.querySelector('p:last-child')?.textContent).toBe('L · 2.31/lap · last 2.45');
    const meter = plate.querySelector('[role="meter"]')!;
    expect(meter.getAttribute('aria-valuenow')).toBe('70');
    expect(meter.getAttribute('aria-label')).toBe('Fuel 42.1 of 60 L');
  });

  it('has no tank gauge without a capacity', () => {
    render(<DriverView race={ready(RACE)} dashboard={ready(DASHBOARD)} />, host);
    expect(host.querySelector('section[aria-label="Fuel"] [role="meter"]')).toBeNull();
  });

  it('leaves a measured fuel level unlabelled', () => {
    render(<DriverView race={ready(RACE)} dashboard={ready(DASHBOARD)} />, host);
    expect(host.querySelector('section[aria-label="Fuel"] p:last-child')?.textContent).toBe(
      'L · 2.31/lap',
    );
  });

  describe('on a push', () => {
    let renders: RenderCount;
    let race: Signal<LiveSnapshot<RaceState>>;
    let dashboard: Signal<LiveSnapshot<DashboardDTO>>;

    beforeEach(() => {
      race = ready(RACE);
      dashboard = ready(DASHBOARD);
      act(() => render(<DriverView race={race} dashboard={dashboard} />, host));
      renders = countRenders();
    });

    afterEach(() => renders.restore());

    const push = (next: RaceState, strategy: StrategySnapshot = STRATEGY) =>
      act(() => {
        race.value = snapshot(next);
        dashboard.value = snapshot({ ...DASHBOARD, strategy });
      });
    const positionText = () =>
      host.querySelector('section[aria-label="Position"] .ht-readout')!.firstChild;

    it('updates only the fuel text when only the fuel changes', () => {
      const before = positionText();
      push(RACE, { ...STRATEGY, fuel: { ...STRATEGY.fuel, level: 40.3 } });
      expect(readouts()).toEqual({ Position: 'P3', Delta: '−0.31', Fuel: '40.3', 'Pit in': '18' });
      expect(positionText()).toBe(before);
      expect(renders.of(Readout)).toBe(0);
      expect(renders.of(HeroRow)).toBe(0);
    });

    it('renders neither the view nor a readout for a push that changes no number', () => {
      push({ ...RACE });
      expect(renders.of(DriverView)).toBe(0);
      expect(renders.of(Readout)).toBe(0);
    });

    it('re-renders the gaps, and not the readouts, when a gap changes', () => {
      const field = { ...RACE.field, 12: { ...RACE.field[12], gapToLeader: 19.1 } };
      push({ ...RACE, field });
      expect(renders.of(Gaps)).toBe(1);
      expect(renders.of(HeroRow)).toBe(0);
    });
  });
});
