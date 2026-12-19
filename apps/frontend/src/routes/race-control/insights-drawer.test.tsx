import type { ExploreResult, LiveScope, RaceState } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InsightsModel } from '@/models/insights.model';
import type { ExploreApi } from '@/services/explore.service';
import type { MetricSummary } from '@/services/metrics.service';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import { InsightsDrawer } from './insights-drawer';

const live = vi.hoisted(() => ({
  listener: null as null | ((s: unknown) => void),
  subscribe: vi.fn(),
}));
vi.mock('@/services/explore-live.service', () => ({
  exploreSignals: { subscribe: live.subscribe },
}));

const SCOPE: LiveScope = { sessionKey: '902:0', carIdx: 7, isAdmin: false };
const RACE = signal({
  field: { 7: { carIdx: 7, carNumber: '23', teamName: 'Apex' } },
} as unknown as RaceState);
const base = { cut: {}, carDataLimited: false, unresolved: [], sessions: ['902:0'], ms: 3 };
const LINES: ExploreResult = {
  ...base,
  live: true,
  versions: { '902:0': { car_samples: 1 } },
  shape: 'series',
  series: [
    {
      groups: [],
      carIdx: 7,
      pick: ['player'],
      points: [
        { x: 1, y: 0.4 },
        { x: 1.1, y: 0.5 },
      ],
    },
  ],
};
const VALUE: ExploreResult = {
  ...base,
  live: true,
  versions: { '902:0': { laps: 1 } },
  shape: 'value',
  value: 2.31,
  samples: 4,
};
const FUEL: MetricSummary = {
  id: 12,
  name: 'Fuel per lap',
  slug: 'fuel',
  description: null,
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

describe('InsightsDrawer', () => {
  const host = document.createElement('div');
  let run: ReturnType<typeof vi.fn>;
  let list: ReturnType<typeof vi.fn<() => Promise<MetricSummary[]>>>;
  let model: InsightsModel;
  const onClose = vi.fn();

  const flush = async () => {
    for (let i = 0; i < 4; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const mount = async (scope: LiveScope | null = SCOPE) => {
    act(() =>
      render(
        <InsightsDrawer open onClose={onClose} scope={scope} race={RACE} model={model} />,
        host,
      ),
    );
    await flush();
  };
  const tab = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (b) => b.textContent === label,
    )!;
  const box = (label: string) =>
    [...host.querySelectorAll('label')]
      .find((l) => l.textContent?.trim() === label)
      ?.querySelector('input') as HTMLInputElement;

  beforeEach(() => {
    document.body.appendChild(host);
    run = vi.fn().mockResolvedValue(LINES);
    list = vi.fn<() => Promise<MetricSummary[]>>().mockResolvedValue([FUEL]);
    const api = {
      catalogue: vi.fn().mockResolvedValue(CATALOGUE),
      sessions: vi.fn().mockResolvedValue(SESSIONS),
      run,
      cars: vi.fn().mockResolvedValue([]),
    } as unknown as ExploreApi;
    model = new InsightsModel(api, { list }, null);
    onClose.mockReset();
    live.subscribe.mockReset().mockImplementation((listener: (s: unknown) => void) => {
      live.listener = listener;
      return () => (live.listener = null);
    });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('names the followed car and runs the open tab around it', async () => {
    await mount();
    expect(host.textContent).toContain('Following #23 Apex');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatchObject({
      field: 'gap_ahead',
      sessions: ['902:0'],
      relativeTo: 7,
    });
    expect(host.querySelector('[aria-label="Legend"]')?.textContent).toBe(
      'Followed car · gap ahead',
    );
    expect(host.textContent).toContain('Live');
  });

  it('runs another tab when chosen', async () => {
    await mount();
    await act(async () => tab('Battle').click());
    await flush();
    expect(run.mock.calls.at(-1)![0]).toMatchObject({ field: 'position', relativeTo: 7 });
    expect(tab('Battle').getAttribute('aria-selected')).toBe('true');
  });

  it('pins a saved metric from the + menu and shows its value as a number', async () => {
    run.mockResolvedValue(VALUE);
    await mount();
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Pin tabs"]')!.click());
    expect([...host.querySelectorAll('legend')].map((l) => l.textContent)).toEqual([
      'Live race',
      'My metrics',
    ]);
    act(() => box('Fuel per lap').click());
    await act(async () => tab('Fuel per lap').click());
    await flush();

    expect(run.mock.calls.at(-1)![0]).toMatchObject({
      field: 'fuel_used',
      filter: { cars: ['player'] },
      relativeTo: 7,
    });
    expect(host.querySelector('.ht-readout')?.textContent).toContain('2.31');
  });

  it('keeps the last pinned tab', async () => {
    model.pinned.value = ['preset:Driver pace'];
    model.open.value = 'preset:Driver pace';
    await mount();
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Pin tabs"]')!.click());
    expect(box('Driver pace').disabled).toBe(true);
  });

  it('says when there is no live session, and runs nothing', async () => {
    await mount(null);
    expect(host.textContent).toContain('No live session');
    expect(run).not.toHaveBeenCalled();
  });

  it("shows a run's error", async () => {
    run.mockRejectedValue(new TypeError('fetch failed'));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });

  it('keeps the chart and says so when a refresh fails', async () => {
    await mount();
    run.mockRejectedValueOnce(new TypeError('fetch failed'));
    await act(async () =>
      live.listener!({ kind: 'changed', sessionKey: '902:0', versions: { car_samples: 2 } }),
    );
    await flush();
    expect(host.textContent).toContain("Couldn't refresh");
    expect(host.querySelector('[aria-label="Legend"]')).not.toBeNull();
  });

  it('closes on Escape and on its close button', async () => {
    await mount();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    act(() =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Close insights"]')!.click(),
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('opens the same query in the Data Explorer', async () => {
    await mount();
    const href = host.querySelector('a')!.getAttribute('href')!;
    const q = JSON.parse(decodeURIComponent(new URLSearchParams(href.split('?')[1]).get('q')!));
    expect(href.startsWith('/data-explorer?q=')).toBe(true);
    expect(href.endsWith('&view=lines')).toBe(true);
    expect(q).toMatchObject({ field: 'gap_ahead', relativeTo: 7 });
  });
});
