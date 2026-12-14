import type { CarState, DashboardDTO, HeroState, RaceState } from '@iracing-engineer/types';
import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { samples } from '@/dashboard/samples';
import type { LiveSnapshot } from '@/models/live-state.model';
import { SpotterView } from './spotter-view';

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
    ...over,
  } as CarState;
}

const US = car({ carIdx: 7, carNumber: '7', driverName: 'Kottke', position: 3, classPosition: 2, gapToLeader: 20 });
const FIELD = [
  US,
  car({ carIdx: 12, carNumber: '12', driverName: 'Hansen', position: 1, classPosition: 1, gapToLeader: 18.6, lapDistPct: 0.52 }),
  car({ carIdx: 22, carNumber: '22', driverName: 'Stone', position: 5, classPosition: 3, gapToLeader: 30, lapDistPct: 0.7, status: 'stopped' }),
  car({ carIdx: 31, carNumber: '31', driverName: 'Kato', carClassId: 2, position: 2, classPosition: 1, lapDistPct: 0.45, status: 'pit', onPitRoad: true }),
  car({ carIdx: 40, carNumber: '40', driverName: 'Gone', position: 6, classPosition: 4, status: 'out' }),
];

function race(cars: CarState[], heroIdx: number | null, session: unknown = { sessionId: 's' }): RaceState {
  const field = Object.fromEntries(cars.map((c) => [c.carIdx, c]));
  const hero = heroIdx === null ? null : ({ ...field[heroIdx] } as HeroState);
  return { session, field, hero, signals: { activeBattles: [], pitWindowOpen: false } } as unknown as RaceState;
}

function ready<T>(data: T): LiveSnapshot<T> {
  return { data, status: 'ready', error: null, receivedAt: 0 };
}

const DASHBOARD = ready<DashboardDTO>(samples.live);

describe('SpotterView', () => {
  const host = document.createElement('div');

  afterEach(() => render(null, host));

  const mount = (r: LiveSnapshot<RaceState>, d = DASHBOARD) => render(<SpotterView race={r} dashboard={d} />, host);
  const section = (label: string) => host.querySelector(`section[aria-label="${label}"]`);

  it('draws a dot for each car in the world, by kind', () => {
    mount(ready(race(FIELD, 7)));
    const kinds = [...host.querySelectorAll('[data-kind]')].map((d) => d.getAttribute('data-kind')).sort();
    expect(kinds).toEqual(['class', 'pit', 'trouble', 'us']);
    expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('4 cars on track, 1 in trouble');
  });

  it('lists the cars in trouble only when there are some', () => {
    mount(ready(race(FIELD, 7)));
    expect(section('Trouble')?.textContent).toBe('#22 Stone · STOPPED');

    mount(ready(race([US], 7)));
    expect(section('Trouble')).toBeNull();
  });

  it('highlights our row around us and in the standings', () => {
    mount(ready(race(FIELD, 7)));
    expect(section('Around us')?.querySelector('[data-us]')?.textContent).toContain('#7');
    expect(section('Standings')?.querySelector('[data-us]')?.textContent).toContain('Kottke');
  });

  it('marks trouble rows in the standings', () => {
    mount(ready(race(FIELD, 7)));
    expect(section('Standings')?.querySelector('[data-trouble]')?.textContent).toContain('STOPPED');
  });

  it('offers the class toggle in a multiclass field and lists our class by default', () => {
    mount(ready(race(FIELD, 7)));
    const toggle = section('Standings')?.querySelector('[role="group"]');
    expect([...(toggle?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual(['Class', 'All']);
    expect(section('Standings')?.textContent).not.toContain('Kato');
  });

  it('shows no toggle and every car in a single-class field', () => {
    mount(ready(race(FIELD.filter((c) => c.carClassId === 1), 7)));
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

  it('dims the lists when the telemetry is stale', () => {
    const stale = ready<DashboardDTO>({ ...samples.live, telemetry: { ...samples.live.telemetry, stale: true } });
    mount(ready(race(FIELD, 7)), stale);
    expect(host.querySelector('[data-dim]')).not.toBeNull();
  });
});
