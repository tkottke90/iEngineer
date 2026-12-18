import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import type { MetricsApi, MetricSummary } from '@/services/metrics.service';
import { MetricList } from './metric-list.model';

const metric = (id: number, over: Partial<MetricSummary> = {}): MetricSummary => ({
  id,
  name: `M${id}`,
  slug: `m${id}`,
  description: null,
  builtin: false,
  owned: true,
  definition: { source: 'laps', field: 'lap_time', aggregation: 'min', filter: {}, window: { kind: 'all' } },
  ...over,
});
const SESSION = { sessionKey: '902:0', trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' };
const VALUE = { status: 'ok' as const, value: 90, partial: false, points: null };

const api = (over: Partial<Record<keyof MetricsApi, ReturnType<typeof vi.fn>>> = {}) =>
  ({
    list: vi.fn().mockResolvedValue([metric(1, { builtin: true, owned: false }), metric(9)]),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn().mockImplementation(async (id: number, input: object) => ({ ...metric(id), ...input })),
    remove: vi.fn().mockResolvedValue(undefined),
    clone: vi.fn().mockResolvedValue(metric(10)),
    evaluateMine: vi.fn().mockResolvedValue(VALUE),
    defaultSession: vi.fn().mockResolvedValue(SESSION),
    ...over,
  }) as unknown as MetricsApi;

describe('MetricList', () => {
  it("splits the caller's metrics from the built-ins", async () => {
    const list = new MetricList(api());
    await list.load();
    expect(list.mine.value.map((m) => m.id)).toEqual([9]);
    expect(list.builtins.value.map((m) => m.id)).toEqual([1]);
  });

  it("reads each metric's value for the caller's car in the session", async () => {
    const a = api();
    const list = new MetricList(a);
    await list.load();
    expect(a.evaluateMine).toHaveBeenCalledWith(9, '902:0');
    expect(list.values.value.get(9)).toEqual(VALUE);
  });

  it('reads at most four values at a time', async () => {
    let running = 0;
    let most = 0;
    const evaluateMine = vi.fn().mockImplementation(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return VALUE;
    });
    const list = new MetricList(
      api({ list: vi.fn().mockResolvedValue(Array.from({ length: 10 }, (_, i) => metric(i + 1))), evaluateMine }),
    );
    await list.load();
    expect(evaluateMine).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
  });

  it('marks one value that could not be read and reads the rest', async () => {
    const evaluateMine = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(VALUE);
    const list = new MetricList(api({ evaluateMine }));
    await list.load();
    expect([...list.values.value.values()]).toEqual(['error', VALUE]);
  });

  it('reads no values when the caller has no session', async () => {
    const a = api({ defaultSession: vi.fn().mockResolvedValue(null) });
    const list = new MetricList(a);
    await list.load();
    expect(a.evaluateMine).not.toHaveBeenCalled();
  });

  it('says why the list could not be read', async () => {
    const list = new MetricList(api({ list: vi.fn().mockRejectedValue(new ApiError(503, 'x', null, 'Down')) }));
    await list.load();
    expect(list.error.value).toBe('Down');
  });

  it('renames a metric, keeping its definition', async () => {
    const a = api();
    const list = new MetricList(a);
    await list.load();
    const outcome = await list.rename(metric(9), { name: 'Best', slug: 'best', description: null });
    expect(outcome.ok).toBe(true);
    expect(a.update).toHaveBeenCalledWith(9, { name: 'Best', slug: 'best', description: null, definition: metric(9).definition });
    expect(list.mine.value[0].name).toBe('Best');
  });

  it('removes a deleted metric from the list', async () => {
    const list = new MetricList(api());
    await list.load();
    await list.remove(metric(9));
    expect(list.mine.value).toEqual([]);
  });

  it("gives a refused rename in the server's words", async () => {
    const list = new MetricList(api({ update: vi.fn().mockRejectedValue(new ApiError(409, 'x', 'conflict', 'one of your metrics has that slug')) }));
    expect(await list.rename(metric(9), { name: 'x', slug: 'x', description: null })).toEqual({
      ok: false,
      message: 'one of your metrics has that slug',
    });
  });
});
