import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExposedMetric } from '@/services/metrics.service';
import { MetricFields } from './metric-fields';

const FUEL: ExposedMetric = {
  slug: 'fuel_lap',
  name: 'Fuel per lap',
  series: false,
  playerOnly: false,
};
const TRACE: ExposedMetric = { slug: 'trace', name: 'Speed trace', series: true, playerOnly: true };
const DATA = {
  metrics: {
    fuel_lap: {
      player: { status: 'ok', value: 2.314 },
      session: { status: 'no_data', value: null },
    },
    trace: { player: { status: 'ok', points: [{ x: 1, y: 2 }] } },
  },
};

describe('MetricFields', () => {
  let host: HTMLDivElement;
  let onInsert: ReturnType<typeof vi.fn<(text: string) => void>>;
  let list: ReturnType<typeof vi.fn<(path: string) => Promise<ExposedMetric[]>>>;
  const expanded = signal<ReadonlySet<string>>(new Set());

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    onInsert = vi.fn<(text: string) => void>();
    list = vi.fn<(path: string) => Promise<ExposedMetric[]>>().mockResolvedValue([FUEL, TRACE]);
    expanded.value = new Set();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const mount = async (query = '') => {
    await act(async () => {
      render(
        <MetricFields
          path="abc/board"
          data={DATA}
          query={query}
          expanded={expanded}
          onInsert={onInsert}
          list={list}
        />,
        host,
      );
    });
  };
  const open = (path: string) =>
    act(() =>
      (host.querySelector(`button[aria-label="Open ${path}"]`) as HTMLButtonElement).click(),
    );
  const row = (path: string) =>
    host.querySelector(`button[title="${path}"]`) as HTMLButtonElement | null;

  it("lists the overlay owner's metrics, closed", async () => {
    await mount();
    expect(list).toHaveBeenCalledWith('abc/board');
    expect(
      [...host.querySelectorAll('[aria-label="Metric fields"] > li')].map((li) =>
        li.getAttribute('aria-expanded'),
      ),
    ).toEqual(['false', 'false']);
  });

  it('shows every alias with its value now when opened', async () => {
    await mount();
    open('metrics.fuel_lap');
    expect(row('metrics.fuel_lap.player')?.textContent).toBe('player2.314');
    expect(row('metrics.fuel_lap.session')?.textContent).toBe('sessionno_data');
    expect(row('metrics.fuel_lap.teammates')).toBeNull();
  });

  it('offers a telemetry metric only the player, the driver and the session', async () => {
    await mount();
    open('metrics.trace');
    expect(
      [...host.querySelectorAll('[role="group"] button')].map((b) => b.getAttribute('title')),
    ).toEqual(['metrics.trace.player', 'metrics.trace.current', 'metrics.trace.session']);
  });

  it('inserts the alias like any field', async () => {
    await mount();
    open('metrics.trace');
    act(() => row('metrics.trace.player')!.click());
    expect(onInsert).toHaveBeenCalledWith('{{ metrics.trace.player.points }}');
  });

  it('follows the search', async () => {
    await mount('fuel_lap.ses');
    expect(row('metrics.fuel_lap.session')).not.toBeNull();
    expect(row('metrics.fuel_lap.player')).toBeNull();
    expect(row('metrics.trace.player')).toBeNull();
  });

  it('shows nothing when the owner has no metrics', async () => {
    list.mockResolvedValue([]);
    await mount();
    expect(host.textContent).toBe('');
  });
});
