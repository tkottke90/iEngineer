import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExposedMetric } from '@/services/metrics.service';
import { MetricsPanel } from './metrics-panel';

const BEST: ExposedMetric = {
  slug: 'best_lap',
  name: 'Best lap',
  series: false,
  playerOnly: false,
};
const TRACE: ExposedMetric = { slug: 'trace', name: 'Speed trace', series: true, playerOnly: true };
const DATA = {
  metrics: {
    best_lap: {
      player: { status: 'ok', value: 92.3456 },
      ahead: { status: 'no data', value: null },
    },
    trace: { player: { status: 'ok', points: [1, 2, 3] } },
  },
};

describe('MetricsPanel', () => {
  let host: HTMLDivElement;
  let onInsert: ReturnType<typeof vi.fn<(text: string) => void>>;
  let list: ReturnType<typeof vi.fn<() => Promise<ExposedMetric[]>>>;
  const data = signal<unknown>(DATA);

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    onInsert = vi.fn<(text: string) => void>();
    list = vi.fn<() => Promise<ExposedMetric[]>>().mockResolvedValue([BEST, TRACE]);
    data.value = DATA;
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  // The list is read in an effect that runs as the render's act ends: let its answer land.
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const mount = async () => {
    await act(async () =>
      render(<MetricsPanel data={data} onInsert={onInsert} list={list} />, host),
    );
    await settle();
  };
  const metric = (name: string) =>
    host.querySelector(`section[aria-label="${name}"]`) as HTMLElement;
  const row = (scope: HTMLElement, alias: string) =>
    [...scope.querySelectorAll('li button')].find(
      (b) => b.firstElementChild?.textContent === alias,
    ) as HTMLButtonElement;

  it('lists each metric with its slug', async () => {
    await mount();
    expect(metric('Best lap').querySelector('h3')?.textContent).toBe('Best lap best_lap');
    const trace = metric('Speed trace').querySelector('h3')!;
    expect(trace.querySelector('code')?.textContent).toBe('trace');
    expect(trace.lastElementChild?.textContent).toBe('series');
  });

  it('offers every alias and teammates for a car metric', async () => {
    await mount();
    expect(
      [...metric('Best lap').querySelectorAll('li button > span:first-child')].map(
        (s) => s.textContent,
      ),
    ).toEqual([
      'player',
      'camera',
      'ahead',
      'behind',
      'leader',
      'classLeader',
      'classAhead',
      'classBehind',
      'current',
      'cameraDriver',
      'session',
      'teammates',
    ]);
  });

  it('offers only the player, the current driver and the session for a telemetry-sample metric', async () => {
    await mount();
    expect(
      [...metric('Speed trace').querySelectorAll('li button > span:first-child')].map(
        (s) => s.textContent,
      ),
    ).toEqual(['player', 'current', 'session']);
  });

  it('shows each value now: a number, its status, or the points of a series', async () => {
    await mount();
    expect(row(metric('Best lap'), 'player').textContent).toContain('92.346');
    expect(row(metric('Best lap'), 'ahead').textContent).toContain('no data');
    expect(row(metric('Speed trace'), 'player').textContent).toContain('3 pts');
  });

  it('inserts an alias, a series and teammates', async () => {
    await mount();
    act(() => row(metric('Best lap'), 'ahead').click());
    expect(onInsert).toHaveBeenLastCalledWith('{{ metrics.best_lap.ahead.value }}');
    act(() => row(metric('Speed trace'), 'player').click());
    expect(onInsert).toHaveBeenLastCalledWith('{{ metrics.trace.player.points }}');
    act(() => row(metric('Best lap'), 'teammates').click());
    expect(onInsert).toHaveBeenLastCalledWith(
      '{% for t in metrics.best_lap.teammates %}{{ t.driver.name }}: {{ t.value }}\n{% endfor %}',
    );
  });

  it('inserts a comparison for a value metric only', async () => {
    await mount();
    act(() => (metric('Best lap').querySelector('button.self-start') as HTMLButtonElement).click());
    expect(onInsert.mock.calls[0][0]).toMatch(/^\{% if metrics\.best_lap\.player\.value is number/);
    expect(metric('Speed trace').textContent).not.toContain('Insert comparison');
  });

  it('says when no metric is offered to overlays', async () => {
    list.mockResolvedValue([]);
    await mount();
    expect(host.textContent).toContain('No built-in metrics yet');
  });

  it('says why the metrics could not be read, and retries', async () => {
    list.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't reach the server",
    );
    await act(async () =>
      (host.querySelector('[role="alert"] button') as HTMLButtonElement).click(),
    );
    await settle();
    expect(metric('Best lap')).not.toBeNull();
  });
});
