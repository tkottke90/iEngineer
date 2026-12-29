import type {
  CarState,
  DashboardDTO,
  GapPair,
  HeroState,
  RaceEvent,
  RaceState,
} from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { samples } from '@/dashboard/samples';
import type { LiveSnapshot } from '@/models/live-state.model';
import { NotBoundError } from '@/services/api';
import { SpotterView } from './spotter-view';

const feed = vi.hoisted(() => ({
  log: { sessionId: 's1' as string | null, events: [] as RaceEvent[] },
  connected: true,
}));
// The Pit plan reads the car and track's fuel setting; these tests are about the rest of the view.
vi.mock('@/services/fuel-settings.service', async () => {
  const { signal } = await import('@preact/signals');
  return {
    useFuelSettings: () => ({
      settings: signal(null),
      saving: signal(false),
      error: signal(null),
      reload: async () => {},
      save: async () => true,
    }),
  };
});
// The Pit plan's Laps tab: never fetched by these tests, and never from the network.
vi.mock('@/services/laps.service', () => ({
  fetchSessionLaps: () => new Promise(() => {}),
}));
vi.mock('@/services/race-control.service', async () => {
  const { signal } = await import('@preact/signals');
  return {
    useRaceEvents: () => ({ log: signal({ ...feed.log }), connected: signal(feed.connected) }),
  };
});

function raceEvent(type: string, payload: Record<string, unknown>, sessionTime: number): RaceEvent {
  return {
    type: type as RaceEvent['type'],
    sessionId: 's1',
    sessionTime,
    lapNumber: 21,
    lapDistPct: 0.5,
    payload,
  };
}

function car(over: Partial<CarState>): CarState {
  return {
    carIdx: 0,
    carNumber: '0',
    driverName: 'Driver',
    carClassId: 1,
    position: 1,
    classPosition: 1,
    lapCompleted: 10,
    lapDistPct: 0.5,
    gapToLeader: 0,
    lastLapTime: 100,
    bestLapTime: 99,
    estimatedLapTime: 101,
    onPitRoad: false,
    pitStops: 1,
    status: 'racing',
    paceAvg: null,
    paceLaps: 0,
    driversSeen: null,
    startPosition: null,
    ...over,
  } as CarState;
}

const US = car({
  carIdx: 7,
  carNumber: '7',
  driverName: 'Kottke',
  position: 3,
  classPosition: 2,
  gapToLeader: 20,
});
const FIELD = [
  US,
  car({
    carIdx: 12,
    carNumber: '12',
    driverName: 'Hansen',
    position: 1,
    classPosition: 1,
    gapToLeader: 18.6,
    lapDistPct: 0.52,
  }),
  car({
    carIdx: 22,
    carNumber: '22',
    driverName: 'Stone',
    position: 5,
    classPosition: 3,
    gapToLeader: 30,
    lapDistPct: 0.7,
    status: 'stopped',
  }),
  car({
    carIdx: 31,
    carNumber: '31',
    driverName: 'Kato',
    carClassId: 2,
    position: 2,
    classPosition: 1,
    lapDistPct: 0.45,
    status: 'pit',
    onPitRoad: true,
  }),
  car({
    carIdx: 40,
    carNumber: '40',
    driverName: 'Gone',
    position: 6,
    classPosition: 4,
    status: 'out',
  }),
];

function race(
  cars: CarState[],
  heroIdx: number | null,
  session: unknown = { sessionId: 's' },
  gaps: GapPair[] = [],
): RaceState {
  const field = Object.fromEntries(cars.map((c) => [c.carIdx, c]));
  const hero = heroIdx === null ? null : ({ ...field[heroIdx] } as HeroState);
  return {
    session,
    field,
    hero,
    signals: { activeBattles: [], gaps, pitWindowOpen: false },
  } as unknown as RaceState;
}

function gapPair(leadCarIdx: number, trailCarIdx: number, over: Partial<GapPair> = {}): GapPair {
  return {
    leadCarIdx,
    trailCarIdx,
    gapSeconds: 1.4,
    closingRate: null,
    lapsToContact: null,
    battleStatus: 'open',
    ...over,
  };
}

// Hansen (12) leads our class, we (7) are second, Stone (22) third.
const CATCHING_HANSEN = gapPair(12, 7, { gapSeconds: 1.4, closingRate: 0.2, lapsToContact: 7 });
const STONE_CATCHING_US = gapPair(7, 22, { gapSeconds: 0.6, closingRate: 0.3, lapsToContact: 2 });

function ready<T>(data: T): LiveSnapshot<T> {
  return { data, status: 'ready', error: null, receivedAt: 0 };
}

const DASHBOARD = ready<DashboardDTO>(samples.live);

describe('SpotterView', () => {
  const host = document.createElement('div');

  afterEach(() => {
    act(() => render(null, host));
    live = null;
    feed.log.events = [];
    feed.connected = true;
    localStorage.clear();
  });

  // One pair of signals per test, as in the app: a second mount is a push.
  let live: {
    race: Signal<LiveSnapshot<RaceState>>;
    dashboard: Signal<LiveSnapshot<DashboardDTO>>;
  } | null = null;
  const mount = (r: LiveSnapshot<RaceState>, d = DASHBOARD) =>
    act(() => {
      if (live) {
        live.race.value = r;
        live.dashboard.value = d;
        return;
      }
      live = { race: signal(r), dashboard: signal(d) };
      render(
        <SpotterView
          race={live.race}
          dashboard={live.dashboard}
          scope={signal(null)}
          connection={signal('open')}
        />,
        host,
      );
    });
  const section = (label: string) => host.querySelector(`section[aria-label="${label}"]`);

  it('draws a dot for each car in the world, by kind', () => {
    mount(ready(race(FIELD, 7)));
    const kinds = [...host.querySelectorAll('[data-kind]')]
      .map((d) => d.getAttribute('data-kind'))
      .sort();
    expect(kinds).toEqual(['class', 'pit', 'trouble', 'us']);
    expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      '4 cars on track, 1 in trouble',
    );
  });

  it('highlights our row around us and in the standings', () => {
    mount(ready(race(FIELD, 7)));
    expect(section('Around us')?.querySelector('[data-us]')?.textContent).toContain('#7');
    expect(section('Standings')?.querySelector('[data-us]')?.textContent).toContain('Kottke');
  });

  it('marks trouble rows in the standings', () => {
    mount(ready(race(FIELD, 7)));
    expect(section('Standings')?.querySelector('[data-trouble]')?.textContent).toContain('STP');
  });

  it('offers the class toggle in a multiclass field and lists our class by default', () => {
    mount(ready(race(FIELD, 7)));
    const toggle = section('Standings')?.querySelector('[role="group"]');
    expect([...(toggle?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Class',
      'All',
    ]);
    expect(section('Standings')?.textContent).not.toContain('Kato');
  });

  it('shows no toggle and every car in a single-class field', () => {
    mount(
      ready(
        race(
          FIELD.filter((c) => c.carClassId === 1),
          7,
        ),
      ),
    );
    expect(section('Standings')?.querySelector('[role="group"]')).toBeNull();
  });

  it('says there is no car to follow without a player car, and still lists the standings', () => {
    mount(ready(race(FIELD, null)));
    expect(section('Around us')?.textContent).toContain('No car to follow.');
    expect(section('Standings')?.textContent).toContain('Kato');
  });

  it('shows an unknown position as a dash', () => {
    mount(ready(race([US, car({ carIdx: 9, carNumber: '9', position: 0, classPosition: 0 })], 7)));
    expect(section('Standings')?.textContent).toContain('—');
  });

  it('says it is connecting before the first race state, and when there is no session', () => {
    mount({ data: null, status: 'loading', error: null, receivedAt: null });
    expect(host.textContent).toContain('Connecting to the server');

    mount(ready(race(FIELD, 7, null)));
    expect(host.textContent).toContain('No session');
  });

  it('tells a user not bound to the live session, and shows none of its data', () => {
    mount({ data: race(FIELD, 7), status: 'error', error: new NotBoundError(), receivedAt: 0 });
    expect(host.textContent).toContain('No live session for you.');
    expect(section('Standings')).toBeFalsy();
  });

  describe('ahead / behind', () => {
    const side = (name: string) =>
      section('Ahead / Behind')?.querySelector(`[data-side="${name}"]`);

    it('spans columns 1–2 from lg', () => {
      mount(ready(race(FIELD, 7)));
      expect(section('Ahead / Behind')?.classList).toContain('lg:col-span-2');
    });

    it('shows the car ahead with its gap and that we are catching it, in lime', () => {
      mount(ready(race(FIELD, 7, undefined, [CATCHING_HANSEN, STONE_CATCHING_US])));
      expect(side('ahead')?.textContent).toBe(
        'Ahead▲#12Hansen+01.4sL05 —Catching 0.2 s/lap · ~07 laps',
      );
      expect(side('ahead')?.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('good');
    });

    it('shows the car behind with its gap and that it is catching us, in red', () => {
      mount(ready(race(FIELD, 7, undefined, [CATCHING_HANSEN, STONE_CATCHING_US])));
      expect(side('behind')?.textContent).toBe(
        'Behind▼#22Stone−00.6sL05 —Catching us 0.3 s/lap · ~02 laps',
      );
      expect(side('behind')?.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('bad');
    });

    it('shows a car a lap away in laps, with its pace against ours', () => {
      const field = FIELD.map((c) => {
        if (c.carIdx === US.carIdx) return { ...c, paceAvg: 101.6, paceLaps: 5 };
        if (c.carIdx !== CATCHING_HANSEN.leadCarIdx) return c;
        return { ...c, lapCompleted: c.lapCompleted + 2, paceAvg: 102, paceLaps: 3 };
      });
      mount(ready(race(field, 7, undefined, [CATCHING_HANSEN])));
      expect(side('ahead')?.textContent).toMatch(
        /\+0[12] LapsL03 01:42\.0 · 0\.4 s\/lap slower than us/,
      );
    });

    it('says we lead the class when there is no pair ahead', () => {
      mount(ready(race(FIELD, 7, undefined, [STONE_CATCHING_US])));
      expect(section('Ahead / Behind')?.textContent).toContain('Leading the class');
    });

    it('says we are last in class when there is no pair behind', () => {
      mount(ready(race(FIELD, 7, undefined, [CATCHING_HANSEN])));
      expect(section('Ahead / Behind')?.textContent).toContain('Last in class');
    });

    it('is hidden without a player car', () => {
      mount(ready(race(FIELD, null, undefined, [CATCHING_HANSEN])));
      expect(section('Ahead / Behind')).toBeNull();
    });

    it('is hidden while our car has no class position', () => {
      mount(ready(race([{ ...US, classPosition: 0 }, ...FIELD.slice(1)], 7)));
      expect(section('Ahead / Behind')).toBeNull();
    });
  });

  describe('event feed', () => {
    const lines = () =>
      [...(section('Events')?.querySelectorAll('li') ?? [])].map((li) => li.textContent);

    it('sits under the lists, with the Pit plan after the track', () => {
      mount(ready(race(FIELD, 7)));
      const order = [...host.querySelectorAll('section[aria-label]')].map((el) =>
        el.getAttribute('aria-label'),
      );
      expect(order).toEqual([
        'Session',
        'Track',
        'Ahead / Behind',
        'Pit plan',
        'Around us',
        'Standings',
        'Events',
      ]);
    });

    it('spans the session bar across all three columns from lg', () => {
      mount(ready(race(FIELD, 7)));
      expect(section('Session')?.classList).toContain('lg:col-span-3');
    });

    it('places the Pit plan in the third column, full height under the session bar, from lg', () => {
      mount(ready(race(FIELD, 7)));
      const plan = section('Pit plan')!;
      expect([...plan.classList]).toEqual(
        expect.arrayContaining(['lg:col-start-3', 'lg:row-span-4', 'lg:row-start-2']),
      );
    });

    it('lists the events newest first with their lap and time', () => {
      feed.log.events = [
        raceEvent('competitor:status_change', { carIdx: 22, from: 'racing', to: 'stopped' }, 2292),
        raceEvent('competitor:pit_entry', { carIdx: 12 }, 2278),
      ];
      mount(ready(race(FIELD, 7)));
      expect(lines()).toEqual(['L21 · 38:12#22 Stone stopped', 'L21 · 37:58#12 Hansen pits']);
    });

    it("hides another class's events in Class scope and shows them in All", () => {
      feed.log.events = [raceEvent('competitor:pit_entry', { carIdx: 31 }, 100)];
      mount(ready(race(FIELD, 7)));
      expect(lines()).toEqual([]);

      const all = [...(section('Standings')?.querySelectorAll('button') ?? [])].find(
        (b) => b.textContent === 'All',
      )!;
      act(() => all.click());
      expect(lines()).toEqual(['L21 · 1:40#31 Kato pits']);
    });

    it("hides a chip's events when it is turned off, and remembers the choice", () => {
      feed.log.events = [raceEvent('competitor:pit_entry', { carIdx: 12 }, 100)];
      mount(ready(race(FIELD, 7)));
      const pits = [...(section('Events')?.querySelectorAll('button') ?? [])].find(
        (b) => b.textContent === 'Pits',
      )!;

      act(() => pits.click());

      expect(lines()).toEqual([]);
      expect(
        JSON.parse(localStorage.getItem('iengineer.race-control.event-filters')!),
      ).not.toContain('pits');
    });

    it('says when there is nothing to show', () => {
      mount(ready(race(FIELD, 7)));
      expect(section('Events')?.textContent).toContain('No events yet');
    });

    it('notes when the socket is not open', () => {
      feed.connected = false;
      mount(ready(race(FIELD, 7)));
      expect(section('Events')?.textContent).toContain(
        'Live events need the connection to the server.',
      );
    });
  });

  it('dims the lists when the telemetry is stale', () => {
    const stale = ready<DashboardDTO>({
      ...samples.live,
      telemetry: { ...samples.live.telemetry, stale: true },
    });
    mount(ready(race(FIELD, 7)), stale);
    expect(host.querySelector('[data-dim]')).not.toBeNull();
  });

  describe('standings scroll', () => {
    /** Every scroll position set on the Standings list. */
    const scrolls = () => {
      const set = vi.fn();
      const spy = vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (
        this: Element,
        v: number,
      ) {
        if (this.closest('section[aria-label="Standings"]')) set(v);
      });
      return { set, restore: () => spy.mockRestore() };
    };

    it('brings our row into view when it first shows', () => {
      const { set, restore } = scrolls();
      mount(ready(race(FIELD, 7)));
      restore();
      expect(set).toHaveBeenCalledOnce();
    });

    it('brings our row into view again when the scope changes', () => {
      mount(ready(race(FIELD, 7)));
      const { set, restore } = scrolls();
      const all = [...host.querySelectorAll('[aria-label="Standings scope"] button')].find(
        (b) => b.textContent === 'All',
      );
      act(() => (all as HTMLButtonElement).click());
      restore();
      expect(set).toHaveBeenCalledOnce();
    });

    it('centres our row again once the fonts are ready', async () => {
      let fontsLoaded!: () => void;
      const fonts = new Promise<void>((r) => (fontsLoaded = r));
      Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: fonts } });
      const { set, restore } = scrolls();
      mount(ready(race(FIELD, 7)));
      await act(async () => {
        fontsLoaded();
        await fonts;
      });
      restore();
      delete (document as { fonts?: unknown }).fonts;
      expect(set).toHaveBeenCalledTimes(2);
    });

    it('leaves the scroll position alone on a push', () => {
      mount(ready(race(FIELD, 7)));
      const { set, restore } = scrolls();
      mount(
        ready(
          race(
            FIELD.map((c) => ({ ...c, gapToLeader: c.gapToLeader + 0.5 })),
            7,
          ),
        ),
      );
      restore();
      expect(set).not.toHaveBeenCalled();
    });
  });
});
