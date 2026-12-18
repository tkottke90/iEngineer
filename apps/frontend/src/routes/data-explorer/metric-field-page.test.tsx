import type { ExploreResult } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import { MetricFieldPage } from './metric-field-page';

const loc = vi.hoisted(() => ({ route: vi.fn(), query: {} as Record<string, string>, id: '12' }));
const api = vi.hoisted(() => ({
  catalogue: vi.fn(),
  sessions: vi.fn(),
  run: vi.fn(),
  cars: vi.fn(),
}));
const metrics = vi.hoisted(() => ({ get: vi.fn(), sessions: vi.fn(), targets: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({
    path: `/data-explorer/metrics/${loc.id}`,
    query: loc.query,
    route: loc.route,
  }),
  useRoute: () => ({ params: { id: loc.id } }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <div>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/explore.service', () => ({ exploreApi: api }));
vi.mock('@/services/metrics.service', () => ({ metricsApi: metrics }));
vi.mock('@/services/explore-live.service', () => ({
  exploreSignals: { subscribe: () => () => {} },
}));

const FUEL = {
  id: 12,
  name: 'Fuel per lap',
  slug: 'fuel_lap',
  description: 'Average fuel',
  builtin: false,
  owned: true,
  definition: {
    source: 'laps',
    field: 'fuel_used',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
  },
};
const PACE = {
  ...FUEL,
  id: 13,
  name: 'Pace',
  definition: {
    source: 'laps',
    field: 'lap_time',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
    shape: 'series',
    groupBy: 'lap',
  },
};
const TARGETS = {
  cars: [
    { carIdx: 0, carNumber: '10', teamName: null, carClassId: 1, carClassName: 'GT3' },
    { carIdx: 2, carNumber: '7', teamName: 'Apex', carClassId: 1, carClassName: 'GT3' },
  ],
  drivers: [{ driverId: 'ann', driverName: 'Ann', carIdxs: [2] }],
  yourCar: 2,
};
const base = {
  cut: {},
  carDataLimited: false,
  unresolved: [],
  live: true,
  versions: { '902:0': { laps: 1 } },
  sessions: ['902:0'],
  ms: 3,
};
const car = (id: number, label: string) => ({ dimension: 'car' as const, id: String(id), label });
const ROWS: ExploreResult = {
  ...base,
  shape: 'rows',
  rows: [
    { groups: [car(0, '#10')], value: 2.4, samples: 5 },
    { groups: [car(2, '#7 Apex')], value: 2.1, samples: 5 },
  ],
};
const SERIES: ExploreResult = {
  ...base,
  shape: 'series',
  series: [
    {
      groups: [car(0, '#10')],
      carIdx: 0,
      points: [
        { x: 1, y: 91 },
        { x: 2, y: 90 },
      ],
    },
    {
      groups: [car(2, '#7 Apex')],
      carIdx: 2,
      points: [
        { x: 1, y: 92 },
        { x: 2, y: 89 },
      ],
    },
  ],
};

describe('MetricFieldPage', () => {
  const host = document.createElement('div');
  const flush = async () => {
    for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const mount = async () => {
    act(() => render(<MetricFieldPage />, host));
    await flush();
  };
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
  const rows = () => [...host.querySelectorAll('table[aria-label="Field"] tbody tr')];

  beforeEach(() => {
    document.body.appendChild(host);
    loc.query = {};
    loc.id = '12';
    loc.route.mockReset();
    api.catalogue.mockReset().mockResolvedValue(CATALOGUE);
    api.sessions.mockReset().mockResolvedValue(SESSIONS);
    api.cars.mockReset().mockResolvedValue([]);
    api.run.mockReset().mockResolvedValue(ROWS);
    metrics.get.mockReset().mockResolvedValue(FUEL);
    metrics.sessions.mockReset().mockResolvedValue({ sessions: SESSIONS, live: '902:0' });
    metrics.targets.mockReset().mockResolvedValue(TARGETS);
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('ranks a value metric across the field with the followed car lit', async () => {
    await mount();
    expect(host.textContent).toContain('Fuel per lap');
    expect(host.textContent).toContain('metrics.fuel_lap.<alias>');
    expect(rows().map((r) => r.textContent)).toEqual(['1#7 Apexfollowed2.1 L5', '2#102.4 L5']);
    expect(rows()[0].getAttribute('aria-current')).toBe('true');
    expect(host.textContent).toContain('Live');
  });

  it("links the metric's field to its reference entry", async () => {
    await mount();
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Fuel used')!;
    expect(link.getAttribute('href')).toBe('/data-explorer/reference#field-laps-fuel_used');
  });

  it('flips the order from the value header', async () => {
    await mount();
    act(() =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Order highest first"]')!.click(),
    );
    expect(rows()[0].textContent).toContain('#10');
  });

  it('runs by driver and keeps it in the URL', async () => {
    await mount();
    await act(async () => button('By driver').click());
    await flush();
    expect(api.run.mock.calls.at(-1)![0]).toMatchObject({ groupBy: ['driver'] });
    expect(loc.route).toHaveBeenLastCalledWith(
      '/data-explorer/metrics/12?session=902%3A0&by=driver',
      true,
    );
  });

  it("opens the URL's car, its class picker hidden with one class", async () => {
    loc.query = { session: '902:0', car: '0' };
    await mount();
    expect(rows()[1].getAttribute('aria-current')).toBe('true');
    expect(host.querySelector('select[aria-label="Class"]')).toBeNull();
  });

  it("draws a series' lines with the followed one marked, and its table of latest laps", async () => {
    loc.id = '13';
    metrics.get.mockResolvedValue(PACE);
    api.run.mockResolvedValue(SERIES);
    await mount();
    expect(
      [...host.querySelectorAll('[aria-label="Legend"] li')].map((l) => l.textContent),
    ).toEqual(['#10', '#7 Apex (followed)']);

    await act(async () => button('Table').click());
    expect(rows().map((r) => r.textContent)).toEqual([
      '1#7 Apexfollowed21:29.000',
      '2#1021:30.000',
    ]);
    expect(loc.route).toHaveBeenLastCalledWith(
      '/data-explorer/metrics/13?session=902%3A0&view=table',
      true,
    );
  });

  it('says a metric that is gone is not found', async () => {
    metrics.get.mockRejectedValue(new ApiError(404, 'x'));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'That metric no longer exists',
    );
  });

  it("says a linked session isn't the caller's and shows their newest", async () => {
    loc.query = { session: 'gone:0' };
    await mount();
    expect(host.textContent).toContain('Session not found');
    expect(api.run.mock.calls[0][0].sessions).toEqual(['902:0']);
  });

  it("shows a run's error", async () => {
    api.run.mockRejectedValue(new TypeError('fetch failed'));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });

  it('opens the same query in the Data Explorer', async () => {
    await mount();
    const href = [...host.querySelectorAll('a')]
      .find((a) => a.textContent?.includes('Open in Data Explorer'))!
      .getAttribute('href')!;
    expect(JSON.parse(decodeURIComponent(href.split('q=')[1]))).toMatchObject({
      field: 'fuel_used',
      groupBy: ['car'],
    });
  });
});
