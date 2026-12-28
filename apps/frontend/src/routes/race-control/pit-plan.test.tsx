import type {
  CarState,
  HeroState,
  LapRecord,
  RaceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { signal, type ReadonlySignal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FuelSettingsState } from '@/services/fuel-settings.service';
import type { RepairClearState } from '@/services/repair-clear.service';
import { PitPlan } from './pit-plan';
import { pitLossKey } from './pit-plan.utils';

const fuelState = vi.hoisted(() => ({ current: null as unknown as FuelSettingsState }));
vi.mock('@/services/fuel-settings.service', () => ({ useFuelSettings: () => fuelState.current }));

const clearState = vi.hoisted(() => ({ current: null as unknown as RepairClearState }));
vi.mock('@/services/repair-clear.service', () => ({ useRepairClear: () => clearState.current }));

const userState = vi.hoisted(() => ({ current: null as unknown as ReadonlySignal<unknown> }));
vi.mock('@/services/user.service', () => ({ useCurrentUser: () => userState.current }));

function car(over: Partial<CarState>): CarState {
  return {
    carIdx: 0,
    carNumber: '0',
    driverName: 'D',
    carClassId: 1,
    classPosition: 1,
    position: 1,
    gapToLeader: 0,
    lapDistPct: 0.5,
    lastLapTime: 100,
    bestLapTime: 99,
    estimatedLapTime: 101,
    onPitRoad: false,
    status: 'racing',
    ...over,
  } as CarState;
}

const HERO = car({ carIdx: 7, carNumber: '7', classPosition: 3, gapToLeader: 20, lapDistPct: 0.5 });
const RACE = {
  session: { trackName: 'Road Atlanta' },
  field: Object.fromEntries(
    [
      HERO,
      car({ carIdx: 1, carNumber: '1', classPosition: 1, gapToLeader: 0, lapDistPct: 0.6 }),
      car({ carIdx: 2, carNumber: '2', classPosition: 2, gapToLeader: 10, lapDistPct: 0.55 }),
      car({
        carIdx: 9,
        carNumber: '9',
        driverName: 'Ali',
        classPosition: 4,
        gapToLeader: 40,
        lapDistPct: 0.018,
      }),
      car({ carIdx: 31, carNumber: '31', driverName: 'Kato', carClassId: 2, lapDistPct: 0.994 }),
    ].map((c) => [c.carIdx, c]),
  ),
  hero: HERO as HeroState,
} as unknown as RaceState;

const lap = (n: number, lapTime: number, exclusions: LapRecord['exclusions'] = []) =>
  ({ lap: n, lapTime, exclusions }) as LapRecord;

const ASSUMPTIONS = [
  'Fuel per lap 3.10 L — average of the last 5 green-flag lap(s)',
  '19 laps left (from the session)',
  'Safety margin 0.5 lap(s) of fuel',
];

function strategy(
  laps: LapRecord[] = [lap(18, 125, ['in_lap']), lap(19, 125, ['out_lap'])],
  over: {
    rec?: Partial<StrategySnapshot['pit']['recommendation']>;
    service?: Partial<StrategySnapshot['pit']['service']>;
    held?: StrategySnapshot['pit']['heldRepair'];
  } = {},
): StrategySnapshot {
  return {
    computedAt: 1_000_000,
    laps,
    lapStats: { average: 100 },
    fuel: {
      source: 'live',
      perLapSource: 'measured',
      level: null,
      tankCapacity: null,
      perLapLast: null,
      perLapAverage: null,
      lapsOfFuel: 18.2,
      confidence: 'none',
      validLaps: 0,
    },
    pit: {
      recommendation: {
        suggestedAdd: 28.4,
        canFinishWithoutStop: false,
        marginLaps: -10.6,
        needsAdditionalStops: false,
        fuelNeeded: 62.4,
        safetyMarginLaps: 0.5,
        assumptions: ASSUMPTIONS,
        missing: [],
        ...over.rec,
      },
      service: {
        pitSvFuel: 20,
        fuelFill: true,
        fastRepair: false,
        tiresRequested: { lf: true, rf: true, lr: true, rr: true },
        repairLeft: 0,
        optRepairLeft: 0,
        ...over.service,
      },
      lastStop: { lap: 18, durationS: 54.2, fuelAdded: 62 },
      heldRepair: over.held ?? null,
    },
  } as unknown as StrategySnapshot;
}

describe('PitPlan', () => {
  const host = document.createElement('div');
  document.body.append(host);

  let reload: ReturnType<typeof vi.fn>;
  let save: ReturnType<typeof vi.fn>;
  let clear: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    reload = vi.fn().mockResolvedValue(undefined);
    save = vi.fn().mockResolvedValue(true);
    clear = vi.fn().mockResolvedValue(true);
    clearState.current = {
      clearing: signal(false),
      error: signal(null),
      clear,
    } as unknown as RepairClearState;
    userState.current = signal({ id: 7, displayName: 'Jane Doe' });
    fuelState.current = {
      settings: signal(null),
      saving: signal(false),
      error: signal(null),
      reload,
      save,
    } as unknown as FuelSettingsState;
  });

  afterEach(() => {
    act(() => render(null, host));
    localStorage.clear();
  });

  const mount = (race: RaceState | null, s: StrategySnapshot | null) =>
    act(() =>
      render(
        <PitPlan
          race={signal(race)}
          strategy={signal(s)}
          scope={signal({ sessionKey: '77:0', carIdx: 3, isAdmin: false })}
          connection={signal('open')}
        />,
        host,
      ),
    );
  const text = () => host.textContent ?? '';
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;
  /** A button of the Pit now section. */
  const pitNowButton = (label: string) =>
    [...host.querySelectorAll('section[aria-label="Pit now"] button')].find(
      (b) => b.textContent === label,
    ) as HTMLButtonElement;

  it('shows pit in and fuel to add, the finish line, the menu check and the last stop', () => {
    mount(RACE, strategy());
    expect(
      [...host.querySelectorAll('.ht-readout')].slice(0, 2).map((el) => el.textContent),
    ).toEqual(['18', '28.4']);
    expect(text()).toContain("Can't finish without a stop");
    expect(text()).toContain('Menu: 20.0 L · LF RF LR RR · 8.4 L short');
    expect(text()).toContain('Lap 18 · 54.2 s on pit road · +62.0 L');
  });

  it('shows where we would rejoin with the measured loss, and keeps the measurement', () => {
    mount(RACE, strategy());
    // Loss 50 s: P3 → behind P4 (40 s) as well, and half a lap back on track.
    expect(text()).toContain('P4');
    expect(text()).toContain('#9 Ali');
    expect(text()).toContain('Loss 50.0 s · measured lap 18');
    expect(JSON.parse(localStorage.getItem(pitLossKey('Road Atlanta'))!)).toMatchObject({
      measured: 50,
      measuredLap: 18,
    });
  });

  it('asks for the pit loss when nothing is measured or set', () => {
    mount(RACE, strategy([]));
    expect(text()).toContain("Set the pit loss to see where you'd rejoin.");
    expect(host.querySelector('input[aria-label="Pit loss in seconds"]')).not.toBeNull();
  });

  it('takes a pit loss set by hand, and goes back to the measurement', () => {
    mount(RACE, strategy());
    act(() => pitNowButton('edit').click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Pit loss in seconds"]')!;
    act(() => {
      input.value = '42';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() =>
      host.querySelector<HTMLFormElement>('section[aria-label="Pit now"] form')!.requestSubmit(),
    );

    expect(text()).toContain('Loss 42.0 s · set by hand');
    expect(JSON.parse(localStorage.getItem(pitLossKey('Road Atlanta'))!)).toMatchObject({
      manual: 42,
    });

    act(() => pitNowButton('edit').click());
    act(() => pitNowButton('Use measured').click());
    expect(text()).toContain('Loss 50.0 s · measured lap 18');
  });

  it('says there is no plan for a car without telemetry', () => {
    mount(
      { ...RACE, hero: { ...HERO, fuelLevel: null, throttle: null, brake: null } as HeroState },
      null,
    );
    expect(text()).toContain('No pit plan: no telemetry from this car.');
  });

  it('says there is no plan without strategy data', () => {
    mount(RACE, null);
    expect(text()).toContain("No pit plan without our car's fuel data.");
  });

  it('says there is no car to plan for without a player car', () => {
    mount({ ...RACE, hero: null } as RaceState, strategy());
    expect(text()).toContain('No car to plan for.');
  });

  describe('without in-car fuel', () => {
    const NO_MENU = {
      pitSvFuel: null,
      tiresRequested: null,
      fuelFill: null,
      fastRepair: null,
      windshieldTearoff: null,
      repairLeft: null,
      optRepairLeft: null,
    };
    const lean = (fuel: Record<string, unknown>): StrategySnapshot => {
      const s = strategy();
      return {
        ...s,
        sessionKey: 's1',
        fuel: { ...s.fuel, ...fuel },
        pit: { ...s.pit, service: NO_MENU },
      } as StrategySnapshot;
    };
    const ESTIMATED = {
      source: 'estimated',
      perLapSource: 'configured',
      anchor: { kind: 'stop', lap: 172, litres: 75 },
      level: 53.4,
      tankCapacity: 75,
      perLapAverage: 2.4,
      lapsOfFuel: 22.25,
    };
    const fuelForm = () =>
      host.querySelector('form[aria-label="Fuel settings"]') as HTMLFormElement | null;
    const openDrawer = () => act(() => button('Edit').click());
    const fill = (name: string, value: string) => {
      (fuelForm()!.elements.namedItem(name) as HTMLInputElement).value = value;
    };

    it('shows the estimate for our car though the driver sends no car data', () => {
      // What the server sends while the driver has no client: every car-data field of the hero is null.
      const hero = { ...HERO, fuelLevel: null, throttle: null, brake: null } as HeroState;
      mount({ ...RACE, hero }, lean(ESTIMATED));
      expect(text()).not.toContain('No pit plan');
      expect(text()).toContain('Pit in · laps · est.');
    });

    it('labels the numbers an estimate drives and says what it is based on', () => {
      mount(RACE, lean(ESTIMATED));
      expect(text()).toContain('Pit in · laps · est.');
      expect(text()).toContain('Add · litres · est.');
      expect(text()).toContain(
        'Estimated: full tank at the stop on lap 172 · 9 laps × 2.40 L/lap (set)',
      );
    });

    it('hides the pit menu when it is unknown', () => {
      mount(RACE, lean(ESTIMATED));
      expect(text()).not.toContain('Menu:');
    });

    it('reads the car and track setting', () => {
      mount(RACE, lean(ESTIMATED));
      expect(reload).toHaveBeenCalled();
    });

    it('asks for fuel per lap when there is no estimate, with no fields on the panel', () => {
      mount(
        RACE,
        lean({ source: 'none', perLapSource: null, anchor: null, level: null, lapsOfFuel: null }),
      );
      expect(text()).toContain('Set fuel per lap to plan without in-car data');
      expect(fuelForm()).toBeNull();
    });

    it('saves fuel per lap, with an empty fill meaning a full tank', async () => {
      mount(
        RACE,
        lean({ source: 'none', perLapSource: null, anchor: null, level: null, lapsOfFuel: null }),
      );
      openDrawer();
      fill('fuel-per-lap', '2.4');
      await act(async () => fuelForm()!.requestSubmit());
      expect(save).toHaveBeenCalledWith({ fuelPerLap: 2.4, stopFill: null, lapTime: null });
    });

    it('refuses a value that is not litres above 0', async () => {
      mount(
        RACE,
        lean({ source: 'none', perLapSource: null, anchor: null, level: null, lapsOfFuel: null }),
      );
      openDrawer();
      fill('fuel-per-lap', '0');
      await act(async () => fuelForm()!.requestSubmit());
      expect(save).not.toHaveBeenCalled();
      expect(text()).toContain('Enter values above 0, or leave a field empty');
    });

    it('offers the measured fuel per lap', async () => {
      mount(RACE, lean({ ...ESTIMATED, perLapSource: 'measured', perLapAverage: 2.41 }));
      openDrawer();
      act(() => button('Use measured (2.41)').click());
      await act(async () => fuelForm()!.requestSubmit());
      expect(save).toHaveBeenCalledWith({ fuelPerLap: 2.41, stopFill: null, lapTime: null });
    });

    it('fills the drawer with the saved figures, saves a lap time, and clears them', async () => {
      fuelState.current = {
        ...fuelState.current,
        settings: signal({
          carName: 'Dallara P217 LMP2',
          trackName: 'daytona 2011 road',
          fuelPerLap: 2.4,
          stopFill: null,
          lapTime: 101.5,
        }),
      };
      mount(RACE, lean(ESTIMATED));
      openDrawer();
      const value = (name: string) =>
        (fuelForm()!.elements.namedItem(name) as HTMLInputElement).value;
      expect(value('fuel-per-lap')).toBe('2.4');
      expect(value('lap-time')).toBe('1:41.5');
      fill('lap-time', '1:42');
      await act(async () => fuelForm()!.requestSubmit());
      expect(save).toHaveBeenLastCalledWith({ fuelPerLap: 2.4, stopFill: null, lapTime: 102 });

      openDrawer();
      await act(async () => button('Clear').click());
      expect(save).toHaveBeenLastCalledWith({ fuelPerLap: null, stopFill: null, lapTime: null });
    });
  });

  describe('tabs', () => {
    const tab = (label: string) =>
      [...host.querySelectorAll('[role="tab"]')].find(
        (t) => t.textContent === label,
      ) as HTMLButtonElement;
    const selected = () =>
      [...host.querySelectorAll('[role="tab"]')]
        .filter((t) => t.getAttribute('aria-selected') === 'true')
        .map((t) => t.textContent);
    const planPanel = () => host.querySelector('#pit-panel-plan') as HTMLElement;
    const lapsPanel = () => host.querySelector('#pit-panel-laps');

    it('shows the plan by default, with the laps tab beside it', () => {
      mount(RACE, strategy());

      expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
        'Plan',
        'Laps',
      ]);
      expect(selected()).toEqual(['Plan']);
      expect(planPanel().hidden).toBe(false);
      expect(lapsPanel()).toBeNull();
    });

    it('names the plate after the tab: Pit Plan, or Lap Overview', async () => {
      mount(RACE, strategy());
      const heading = () => host.querySelector('h2')!.textContent;
      expect(heading()).toBe('Pit Plan');

      await act(async () => tab('Laps').click());
      expect(heading()).toBe('Lap Overview');
      expect(host.querySelector('section')!.getAttribute('aria-label')).toBe('Pit plan');

      await act(async () => tab('Plan').click());
      expect(heading()).toBe('Pit Plan');
    });

    it('shows the laps on a click, keeps the plan mounted, and remembers the choice', async () => {
      mount(RACE, strategy());

      await act(async () => tab('Laps').click());

      expect(selected()).toEqual(['Laps']);
      expect(planPanel().hidden).toBe(true);
      expect(lapsPanel()).not.toBeNull();
      expect(localStorage.getItem('iengineer.race-control.pit-tab')).toBe('laps');
    });

    it('moves between the tabs with the arrow keys', async () => {
      mount(RACE, strategy());

      await act(async () => {
        tab('Plan').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
        );
      });

      expect(selected()).toEqual(['Laps']);
      expect(document.activeElement).toBe(tab('Laps'));
    });

    it('opens on the tab chosen last time', () => {
      localStorage.setItem('iengineer.race-control.pit-tab', 'laps');

      mount(RACE, strategy());

      expect(selected()).toEqual(['Laps']);
    });

    it('works without storage', async () => {
      const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied');
      });
      const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('denied');
      });
      try {
        mount(RACE, strategy());
        expect(selected()).toEqual(['Plan']);

        await act(async () => tab('Laps').click());
        expect(selected()).toEqual(['Laps']);
      } finally {
        get.mockRestore();
        set.mockRestore();
      }
    });
  });

  describe("the plan's repairs and workings", () => {
    const workings = () => host.querySelector('details') as HTMLDetailsElement | null;

    it('says no repairs are left', () => {
      mount(RACE, strategy());

      expect(text()).toContain('Repairs: none');
    });

    it('says how long the repairs take, required and optional', () => {
      mount(RACE, strategy(undefined, { service: { repairLeft: 200, optRepairLeft: 35 } }));

      expect(text()).toContain('Repairs: 3:20 · +35 s optional');
    });

    describe('with the repair time held while the driver is out of the car', () => {
      // No menu at all: the driver is out of the car, so every part of the pit menu is null.
      const GONE = {
        pitSvFuel: null,
        fuelFill: null,
        fastRepair: null,
        tiresRequested: null,
        repairLeft: null,
        optRepairLeft: null,
      };
      const HELD = {
        leftS: 490,
        optLeftS: 18,
        seenLeftS: 600,
        seenOptLeftS: 18,
        seenAt: 1_000_000 - 130_000,
      };
      const held = () => mount(RACE, strategy(undefined, { service: GONE, held: HELD }));

      it('keeps the held repair time and its Clear when the driver has left the car', () => {
        mount(
          { ...RACE, hero: { ...HERO, fuelLevel: null, throttle: null, brake: null } as HeroState },
          strategy(undefined, { service: GONE, held: HELD }),
        );
        expect(text()).toContain('estimated');
        expect(button('Clear')).toBeTruthy();
      });

      it('shows the estimate and when it was last seen, though the menu is gone', () => {
        held();

        expect(text()).toContain('Repairs: ~8:10 · +18 s optional (estimated, last seen 2:10 ago)');
        expect(text()).not.toContain('Menu:');
      });

      it('hides the repairs line, rather than say none, when the driver is out of the car and nothing is held', () => {
        mount(RACE, strategy(undefined, { service: GONE }));

        expect(text()).not.toContain('Repairs:');
      });

      it('asks before it clears, then clears', async () => {
        held();

        await act(async () => button('Clear').click());
        expect(text()).toContain('Clear about 8:28 of repairs?');
        expect(clear).not.toHaveBeenCalled();

        const confirm = [...host.querySelectorAll('[role="group"] button')].find(
          (b) => b.textContent === 'Clear',
        ) as HTMLButtonElement;
        await act(async () => confirm.click());
        expect(clear).toHaveBeenCalledTimes(1);
        expect(clear).toHaveBeenCalledWith({ sessionKey: '77:0', carIdx: 3 });
        expect(text()).not.toContain('Clear about');
      });

      it('lets it go when the question is cancelled', async () => {
        held();

        await act(async () => button('Clear').click());
        await act(async () => button('Cancel').click());

        expect(clear).not.toHaveBeenCalled();
        expect(text()).not.toContain('Clear about');
      });

      it('shows why a clear was refused', async () => {
        clearState.current = {
          clearing: signal(false),
          error: signal('The game is reporting the repair time again'),
          clear,
        } as unknown as RepairClearState;
        held();

        expect(host.querySelector('[role="alert"]')?.textContent).toBe(
          'The game is reporting the repair time again',
        );
      });

      it('offers no clear without a signed-in user, or while the game reports the time', () => {
        userState.current = signal(null);
        held();
        expect(button('Clear')).toBeUndefined();

        act(() => render(null, host));
        userState.current = signal({ id: 7, displayName: 'Jane Doe' });
        mount(RACE, strategy(undefined, { service: { repairLeft: 200, optRepairLeft: 35 } }));
        expect(button('Clear')).toBeUndefined();
      });
    });

    it('lists the assumptions, closed while nothing is missing', () => {
      mount(RACE, strategy());

      expect(workings()!.open).toBe(false);
      expect([...workings()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(
        ASSUMPTIONS,
      );
    });

    it('opens on its own with what is missing', () => {
      mount(RACE, strategy(undefined, { rec: { assumptions: [], missing: ['fuel level'] } }));

      expect(workings()!.open).toBe(true);
      expect(workings()!.textContent).toContain('Missing: fuel level');
    });

    it("keeps the user's choice as the strategy updates", async () => {
      const s = signal<StrategySnapshot | null>(strategy());
      act(() =>
        render(
          <PitPlan
            race={signal(RACE)}
            strategy={s}
            scope={signal({ sessionKey: '77:0', carIdx: 3, isAdmin: false })}
            connection={signal('open')}
          />,
          host,
        ),
      );

      await act(async () => {
        workings()!.open = true;
        workings()!.dispatchEvent(new Event('toggle'));
      });
      await act(async () => {
        s.value = strategy();
      });

      expect(workings()!.open).toBe(true);
    });

    it('leaves the workings out when there is nothing to say', () => {
      mount(RACE, strategy(undefined, { rec: { assumptions: [], missing: [] } }));

      expect(workings()).toBeNull();
    });
  });

  describe('fuel detail', () => {
    const withFuel = (fuel: Record<string, unknown>): StrategySnapshot => {
      const s = strategy();
      return { ...s, fuel: { ...s.fuel, ...fuel } } as StrategySnapshot;
    };
    const fuelSection = () =>
      host.querySelector('section[aria-label="Figures"]')!.textContent ?? '';

    it('gives the level against the tank, the average and the last lap, and how far to trust them', () => {
      mount(
        RACE,
        withFuel({
          level: 31.4,
          tankCapacity: 104,
          perLapAverage: 3.1,
          perLapLast: 3.22,
          confidence: 'high',
          validLaps: 12,
        }),
      );

      expect(fuelSection()).toContain('31.4 of 104 L · 3.10/lap · last 3.22');
      expect(fuelSection()).toContain('Confidence high · 12 green-flag laps');
    });

    it('says when fuel per lap is set by hand', () => {
      mount(RACE, withFuel({ perLapSource: 'configured', perLapAverage: 2.4 }));

      expect(fuelSection()).toContain('Fuel per lap set for this car and track');
    });

    it('leaves the figures out when none is known', () => {
      mount(RACE, strategy());

      expect(fuelSection()).not.toContain('/lap');
      expect(fuelSection()).toContain('Confidence: none yet');
    });
  });
});
