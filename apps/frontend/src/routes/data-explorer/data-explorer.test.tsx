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
const loc = vi.hoisted(() => ({ query: null as unknown as Signal<Record<string, string>>, route: vi.fn() }));
const api = vi.hoisted(() => ({ catalogue: vi.fn(), sessions: vi.fn(), run: vi.fn() }));

vi.mock('preact-iso', async () => {
  const { signal } = await import('@preact/signals');
  loc.query = signal({});
  return { useLocation: () => ({ path: '/data-explorer', query: loc.query.value, route: loc.route }) };
});
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ subHeader, children }: { subHeader?: ComponentChildren; children?: ComponentChildren }) => (
    <div>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/explore.service', () => ({ exploreApi: api }));

const VALUE: ExploreResult = {
  shape: 'value',
  value: 90,
  samples: 3,
  cut: {},
  carDataLimited: false,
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
    [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement;
  const q = (query: unknown) => `/data-explorer?q=${encodeURIComponent(JSON.stringify(query))}`;

  beforeEach(() => {
    document.body.appendChild(host);
    loc.query.value = {};
    loc.route.mockReset();
    api.catalogue.mockReset().mockResolvedValue(CATALOGUE);
    api.sessions.mockReset().mockResolvedValue(SESSIONS);
    api.run.mockReset().mockResolvedValue(VALUE);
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
});
