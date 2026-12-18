import type { ExploreResult } from '@iracing-engineer/types';
import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import { DataExplorer } from './data-explorer';
import { DEFAULT_QUERY, EXAMPLES, encodeQuery, exampleQuery } from './explore-query.utils';

// The location is a signal, so setting it re-renders the page as a navigation does.
const loc = vi.hoisted(() => ({
  query: null as unknown as Signal<Record<string, string>>,
  route: vi.fn(),
}));
const api = vi.hoisted(() => ({
  catalogue: vi.fn(),
  sessions: vi.fn(),
  run: vi.fn(),
  cars: vi.fn(),
}));
const live = vi.hoisted(() => ({
  listener: null as null | ((s: unknown) => void),
  subscribe: vi.fn(),
}));
const metrics = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  clone: vi.fn(),
  evaluateFor: vi.fn(),
  sessions: vi.fn(),
  targets: vi.fn(),
}));

vi.mock('preact-iso', async () => {
  const { signal } = await import('@preact/signals');
  loc.query = signal({});
  return {
    useLocation: () => ({ path: '/data-explorer', query: loc.query.value, route: loc.route }),
  };
});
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
  exploreSignals: { subscribe: live.subscribe },
}));

const SAVED = {
  id: 9,
  name: 'Best',
  slug: 'best',
  description: null,
  builtin: false,
  owned: true,
  definition: {
    source: 'laps',
    field: 'lap_time',
    aggregation: 'min',
    filter: { validForPace: true },
    window: { kind: 'all' },
  },
};

const VALUE: ExploreResult = {
  shape: 'value',
  value: 90,
  samples: 3,
  cut: {},
  carDataLimited: false,
  unresolved: [],
  live: false,
  versions: {},
  sessions: ['902:0'],
  ms: 12,
};

describe('DataExplorer', () => {
  const host = document.createElement('div');
  const mount = () => act(() => render(<DataExplorer />, host));
  /** Lets the loads, the effects they start and the runs those start all settle. */
  const flush = async () => {
    for (let i = 0; i < 4; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(text),
    ) as HTMLButtonElement;
  const q = (query: unknown) => `/data-explorer?q=${encodeURIComponent(JSON.stringify(query))}`;

  beforeEach(() => {
    document.body.appendChild(host);
    loc.query.value = {};
    loc.route.mockReset();
    api.catalogue.mockReset().mockResolvedValue(CATALOGUE);
    api.sessions.mockReset().mockResolvedValue(SESSIONS);
    api.run.mockReset().mockResolvedValue(VALUE);
    api.cars.mockReset().mockResolvedValue([]);
    live.subscribe.mockReset().mockImplementation((listener: (s: unknown) => void) => {
      live.listener = listener;
      return () => (live.listener = null);
    });
    for (const fn of Object.values(metrics)) fn.mockReset();
    metrics.list.mockResolvedValue([]);
    metrics.get.mockResolvedValue(SAVED);
    metrics.create.mockResolvedValue(SAVED);
    metrics.update.mockResolvedValue(SAVED);
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('runs the default query over the newest session when the URL has none', async () => {
    mount();
    await flush();
    expect(api.run).toHaveBeenCalledWith(DEFAULT_QUERY);
  });

  it("runs the URL's query at once", async () => {
    const query = { ...DEFAULT_QUERY, groupBy: ['driver'] };
    loc.query.value = { q: JSON.stringify(query) };
    mount();
    await flush();
    expect(api.run).toHaveBeenCalledWith(query);
  });

  it('pushes the edited query on Run, so Back returns to the previous one', async () => {
    mount();
    await flush();
    await act(async () => {
      button('axis').click();
    });
    const axis = host.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
    act(() => {
      axis.value = 'lap';
      axis.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(api.run).toHaveBeenCalledTimes(1);

    act(() => button('Run').click());
    expect(loc.route).toHaveBeenCalledWith(q({ ...DEFAULT_QUERY, axis: 'lap' }));
  });

  it('runs again when Run is pressed on the query the URL already holds', async () => {
    loc.query.value = { q: encodeQuery(DEFAULT_QUERY) };
    mount();
    await flush();
    act(() => button('Run').click());
    await flush();
    expect(api.run).toHaveBeenCalledTimes(2);
    expect(loc.route).not.toHaveBeenCalled();
  });

  it('runs the query a back-navigated URL holds', async () => {
    mount();
    await flush();
    const previous = { ...DEFAULT_QUERY, aggregation: 'min' };
    act(() => {
      loc.query.value = { q: JSON.stringify(previous) };
    });
    await flush();
    expect(api.run).toHaveBeenLastCalledWith(previous);
  });

  it('pushes a chosen example', async () => {
    mount();
    await flush();
    const examples = host.querySelector<HTMLSelectElement>('select[aria-label="Examples"]')!;
    act(() => {
      examples.value = EXAMPLES[4].name;
      examples.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(loc.route).toHaveBeenCalledWith(q(exampleQuery(EXAMPLES[4], [], CATALOGUE)));
  });

  it('shows Running… while a query runs', async () => {
    api.run.mockReturnValue(new Promise(() => {}));
    mount();
    await flush();
    expect(button('Running…').disabled).toBe(true);
  });

  it('shows the run time of the last result', async () => {
    mount();
    await flush();
    expect(host.textContent).toContain('12 ms');
  });

  it('says sessions appear once you have raced when there are none', async () => {
    api.sessions.mockResolvedValue([]);
    mount();
    await flush();
    expect(host.textContent).toContain('No sessions yet');
    expect(api.run).not.toHaveBeenCalled();
  });

  it("shows the server's message under the bar when a query fails", async () => {
    api.run.mockRejectedValue(new ApiError(400, 'x', 'invalid', 'The query is not valid'));
    mount();
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('The query is not valid');
  });

  it('keeps the chosen view in the URL without a new history entry', async () => {
    const query = { ...DEFAULT_QUERY, groupBy: ['driver'] };
    loc.query.value = { q: JSON.stringify(query) };
    api.run.mockResolvedValue({ ...VALUE, shape: 'rows', rows: [] });
    mount();
    await flush();
    act(() => button('show').click());
    act(() => [...host.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')][1].click());
    expect(loc.route).toHaveBeenCalledWith(`${q(query)}&view=bars`, true);
  });

  describe('metrics', () => {
    const typeIn = (name: string, value: string) =>
      act(() => {
        const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });

    it('links Explore, Metrics and Reference', async () => {
      mount();
      await flush();
      const links = [...host.querySelectorAll('nav[aria-label="Data Explorer"] a')];
      expect(
        links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]),
      ).toEqual([
        ['Explore', '/data-explorer', 'page'],
        ['Metrics', '/data-explorer/metrics', null],
        ['Reference', '/data-explorer/reference', null],
      ]);
    });

    it('cannot save a grouped query, and says why', async () => {
      loc.query.value = { q: JSON.stringify({ ...DEFAULT_QUERY, groupBy: ['driver'] }) };
      mount();
      await flush();
      expect(button('Save as metric').disabled).toBe(true);
      expect(button('Save as metric').title).toBe("Grouped queries can't be saved yet");
    });

    it('saves the query as a metric, then edits it', async () => {
      mount();
      await flush();
      act(() => button('Save as metric').click());
      typeIn('name', 'Best');
      await act(async () => host.querySelector('form')!.requestSubmit());
      await flush();

      expect(metrics.create).toHaveBeenCalledWith({
        name: 'Best',
        slug: 'best',
        description: null,
        definition: {
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          filter: { validForPace: true },
          window: { kind: 'all' },
        },
      });
      expect(loc.route).toHaveBeenCalledWith(`${q(DEFAULT_QUERY)}&metric=9`, true);
    });

    it('opens a metric and runs its query when the URL has none', async () => {
      loc.query.value = { metric: '9' };
      mount();
      await flush();
      expect(metrics.get).toHaveBeenCalledWith(9);
      expect(api.run).toHaveBeenCalledWith({ ...SAVED.definition, sessions: [], groupBy: [] });
      expect(host.textContent).toContain('EditingBest');
    });

    it('updates the open metric with the draft', async () => {
      loc.query.value = { metric: '9' };
      mount();
      await flush();
      await act(async () => button('Update metric').click());
      await flush();
      expect(metrics.update).toHaveBeenCalledWith(
        9,
        expect.objectContaining({ name: 'Best', slug: 'best' }),
      );
      expect(host.textContent).toContain('Saved');
    });

    it('saves an open metric as a new one', async () => {
      loc.query.value = { metric: '9' };
      mount();
      await flush();
      act(() => button('Save as new').click());
      expect(host.querySelector('dialog[open]')?.getAttribute('aria-label')).toBe('Save as metric');
    });

    it('closes the metric, keeping the query', async () => {
      loc.query.value = { metric: '9', q: encodeQuery(DEFAULT_QUERY) };
      mount();
      await flush();
      act(() =>
        host.querySelector<HTMLButtonElement>('button[aria-label="Close the metric"]')!.click(),
      );
      expect(loc.route).toHaveBeenCalledWith(q(DEFAULT_QUERY));
    });
  });

  describe('live charts', () => {
    const LIVE: ExploreResult = { ...VALUE, live: true, versions: { '902:0': { laps: 3 } } };

    it('shows a live result as live and fetches it again when its laps move on', async () => {
      api.run.mockResolvedValue(LIVE);
      mount();
      await flush();

      expect(host.textContent).toContain('Live');
      expect(live.subscribe).toHaveBeenCalledTimes(1);
      await act(async () =>
        live.listener!({ kind: 'changed', sessionKey: '902:0', versions: { laps: 4 } }),
      );
      await flush();

      expect(api.run).toHaveBeenCalledTimes(2);
    });

    it('says when the last fetch of a live result failed, and keeps it shown', async () => {
      api.run.mockResolvedValueOnce(LIVE).mockRejectedValueOnce(new TypeError('fetch failed'));
      mount();
      await flush();

      await act(async () =>
        live.listener!({ kind: 'changed', sessionKey: '902:0', versions: { laps: 4 } }),
      );
      await flush();

      expect(host.textContent).toContain("Couldn't refresh");
    });

    it('listens to no signal for a result that is not live', async () => {
      mount();
      await flush();
      expect(live.subscribe).not.toHaveBeenCalled();
    });

    it('puts hollow flags in the URL without running again', async () => {
      const query = { ...DEFAULT_QUERY, sessions: ['902:0'], axis: 'lap', groupBy: ['car'] };
      loc.query.value = { q: encodeQuery(query as never), view: 'lines' };
      api.run.mockResolvedValue({ ...VALUE, shape: 'series', series: [] });
      mount();
      await flush();

      act(() => button('show').click());
      act(() =>
        [...host.querySelectorAll('button')].find((b) => b.textContent === 'hollow')!.click(),
      );

      expect(loc.route).toHaveBeenCalledWith(`${q(query)}&view=lines&flags=hollow`, true);
    });

    it('groups the Examples menu, the hub charts under Live race', async () => {
      mount();
      await flush();
      const groups = [...host.querySelectorAll('select[aria-label="Examples"] optgroup')].map((g) =>
        g.getAttribute('label'),
      );
      expect(groups).toEqual(['Comparisons', 'Live race']);
    });

    it("loads the session's cars for the car picker", async () => {
      mount();
      await flush();
      expect(api.cars).toHaveBeenCalledWith('902:0');
    });
  });
});
