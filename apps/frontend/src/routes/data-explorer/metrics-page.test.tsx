import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetricSummary } from '@/services/metrics.service';
import { MetricsPage, valueText } from './metrics-page';

const loc = vi.hoisted(() => ({ route: vi.fn() }));
const metrics = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  clone: vi.fn(),
  evaluateMine: vi.fn(),
  defaultSession: vi.fn(),
}));

vi.mock('preact-iso', () => ({ useLocation: () => ({ path: '/data-explorer/metrics', query: {}, route: loc.route }) }));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ subHeader, children }: { subHeader?: ComponentChildren; children?: ComponentChildren }) => (
    <div>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/metrics.service', () => ({ metricsApi: metrics }));

const metric = (id: number, over: Partial<MetricSummary> = {}): MetricSummary => ({
  id,
  name: `Metric ${id}`,
  slug: `m${id}`,
  description: null,
  builtin: false,
  owned: true,
  definition: { source: 'laps', field: 'lap_time', aggregation: 'min', filter: {}, window: { kind: 'all' } },
  ...over,
});
const BEST = metric(1, { name: 'Best lap', slug: 'best_lap', builtin: true, owned: false });
const FUEL = metric(9, {
  name: 'Fuel per lap',
  slug: 'fuel_lap',
  description: 'Average fuel',
  definition: { source: 'laps', field: 'fuel_used', aggregation: 'avg', filter: {}, window: { kind: 'all' } },
});

describe('valueText', () => {
  it('gives a lap time with no unit and other values with theirs', () => {
    expect(valueText(BEST, { status: 'ok', value: 89.871, partial: false, points: null })).toBe('1:29.871');
    expect(valueText(FUEL, { status: 'ok', value: 2.31, partial: false, points: null })).toBe('2.31 L');
  });

  it('stars an open-stint value', () => {
    expect(valueText(BEST, { status: 'ok', value: 90, partial: true, points: null })).toBe('1:30.000*');
  });

  it("gives a series' size and last point", () => {
    expect(valueText(BEST, { status: 'ok', value: null, partial: false, points: [{ x: 1, y: 91 }, { x: 2, y: 90.4 }] })).toBe(
      '2 points · last 1:30.400',
    );
  });

  it('says no data, never 0', () => {
    expect(valueText(BEST, { status: 'no_data', value: null, partial: false, points: null })).toBe('No data');
  });
});

describe('MetricsPage', () => {
  const host = document.createElement('div');
  const flush = async () => {
    for (let i = 0; i < 4; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const mount = async () => {
    act(() => render(<MetricsPage />, host));
    await flush();
  };
  const section = (label: string) => host.querySelector(`section[aria-label="${label}"]`)!;
  const row = (name: string) => host.querySelector(`tr[aria-label="${name}"]`)!;
  const button = (scope: Element, text: string) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;

  beforeEach(() => {
    document.body.appendChild(host);
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    for (const fn of Object.values(metrics)) fn.mockReset();
    loc.route.mockReset();
    metrics.list.mockResolvedValue([BEST, FUEL]);
    metrics.defaultSession.mockResolvedValue({ sessionKey: '902:0', trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' });
    metrics.evaluateMine.mockResolvedValue({ status: 'ok', value: 90, partial: false, points: null });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it("lists the caller's metrics, then the built-ins", async () => {
    await mount();
    expect(section('My metrics').textContent).toContain('My metrics · 1 of 25');
    expect(section('My metrics').textContent).toContain('Fuel per lap');
    expect(section('My metrics').textContent).toContain('Average fuel');
    expect(section('Built-in metrics').textContent).toContain('Best lap');
    expect(row('Fuel per lap').textContent).toContain('metrics.fuel_lap.<alias>');
  });

  it('names the session the values are for', async () => {
    await mount();
    expect(host.textContent).toContain('Values: Spa · 17 Dec, your car');
  });

  it('shows each value, and no data as such', async () => {
    metrics.evaluateMine.mockImplementation(async (id: number) =>
      id === 1 ? { status: 'ok', value: 89.871, partial: false, points: null } : { status: 'no_data', value: null, partial: false, points: null },
    );
    await mount();
    expect(row('Best lap').textContent).toContain('1:29.871');
    expect(row('Fuel per lap').textContent).toContain('No data');
  });

  it('offers editing, renaming and deleting for the caller and copying for a built-in', async () => {
    await mount();
    expect(row('Fuel per lap').querySelector('a')?.getAttribute('href')).toBe('/data-explorer?metric=9');
    expect(button(row('Fuel per lap'), 'Rename')).toBeDefined();
    expect(button(row('Best lap'), 'Copy to mine')).toBeDefined();
    expect(button(row('Best lap'), 'Rename')).toBeUndefined();
  });

  it('copies a built-in, then opens the copy', async () => {
    metrics.clone.mockResolvedValue(metric(10));
    await mount();
    await act(async () => button(row('Best lap'), 'Copy to mine').click());
    await flush();
    expect(metrics.clone).toHaveBeenCalledWith(1);
    expect(loc.route).toHaveBeenCalledWith('/data-explorer?metric=10');
  });

  it('renames a metric', async () => {
    metrics.update.mockResolvedValue({ ...FUEL, name: 'Fuel' });
    await mount();
    act(() => button(row('Fuel per lap'), 'Rename').click());
    const name = host.querySelector<HTMLInputElement>('dialog input[name="name"]')!;
    expect(name.value).toBe('Fuel per lap');
    act(() => {
      name.value = 'Fuel';
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLFormElement>('dialog form')!.requestSubmit());
    await flush();
    expect(metrics.update).toHaveBeenCalledWith(9, { name: 'Fuel', slug: 'fuel_lap', description: 'Average fuel', definition: FUEL.definition });
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(row('Fuel')).not.toBeNull();
  });

  it('keeps the rename open with the refusal', async () => {
    metrics.update.mockRejectedValue(Object.assign(new Error('x'), {}));
    await mount();
    act(() => button(row('Fuel per lap'), 'Rename').click());
    await act(async () => host.querySelector<HTMLFormElement>('dialog form')!.requestSubmit());
    await flush();
    expect(host.querySelector('dialog [role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });

  it('deletes a metric once confirmed', async () => {
    metrics.remove.mockResolvedValue(undefined);
    await mount();
    act(() => button(row('Fuel per lap'), 'Delete').click());
    expect(host.querySelector('dialog[open]')?.textContent).toContain('metrics.fuel_lap');
    await act(async () => button(host.querySelector('dialog')!, 'Delete').click());
    await flush();
    expect(metrics.remove).toHaveBeenCalledWith(9);
    expect(host.querySelector('tr[aria-label="Fuel per lap"]')).toBeNull();
  });

  it('points to Explore when the caller has no metrics', async () => {
    metrics.list.mockResolvedValue([BEST]);
    await mount();
    expect(section('My metrics').textContent).toContain('No metrics yet');
  });
});
