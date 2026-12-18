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
  definition: {
    source: 'laps',
    field: 'lap_time',
    aggregation: 'min',
    filter: {},
    window: { kind: 'all' },
  },
  ...over,
});
const SESSION = { sessionKey: '902:0', trackName: 'Spa', startedAt: '2026-12-17T20:00:00Z' };
const PAST = { sessionKey: '901:0', trackName: 'Monza', startedAt: '2026-12-10T20:00:00Z' };
const VALUE = { status: 'ok' as const, value: 90, partial: false, points: null };
const TARGETS = { cars: [], drivers: [], yourCar: 2 };

const api = (over: Partial<Record<keyof MetricsApi, ReturnType<typeof vi.fn>>> = {}) =>
  ({
    list: vi.fn().mockResolvedValue([metric(1, { builtin: true, owned: false }), metric(9)]),
    get: vi.fn(),
    create: vi.fn(),
    update: vi
      .fn()
      .mockImplementation(async (id: number, input: object) => ({ ...metric(id), ...input })),
    remove: vi.fn().mockResolvedValue(undefined),
    clone: vi.fn().mockResolvedValue(metric(10)),
    evaluateFor: vi.fn().mockResolvedValue(VALUE),
    sessions: vi.fn().mockResolvedValue({ sessions: [SESSION, PAST], live: '902:0' }),
    targets: vi.fn().mockResolvedValue(TARGETS),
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
    expect(a.evaluateFor).toHaveBeenCalledWith(9, '902:0', 'mine');
    expect(list.values.value.get(9)).toEqual(VALUE);
  });

  it('reads at most four values at a time', async () => {
    let running = 0;
    let most = 0;
    const evaluateFor = vi.fn().mockImplementation(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return VALUE;
    });
    const list = new MetricList(
      api({
        list: vi.fn().mockResolvedValue(Array.from({ length: 10 }, (_, i) => metric(i + 1))),
        evaluateFor,
      }),
    );
    await list.load();
    expect(evaluateFor).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
  });

  it('marks one value that could not be read and reads the rest', async () => {
    const evaluateFor = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(VALUE);
    const list = new MetricList(api({ evaluateFor }));
    await list.load();
    expect([...list.values.value.values()]).toEqual(['error', VALUE]);
  });

  it('reads no values when the caller has no session', async () => {
    const a = api({ sessions: vi.fn().mockResolvedValue({ sessions: [], live: null }) });
    const list = new MetricList(a);
    await list.load();
    expect(a.evaluateFor).not.toHaveBeenCalled();
  });

  it('says why the list could not be read', async () => {
    const list = new MetricList(
      api({ list: vi.fn().mockRejectedValue(new ApiError(503, 'x', null, 'Down')) }),
    );
    await list.load();
    expect(list.error.value).toBe('Down');
  });

  it('renames a metric, keeping its definition', async () => {
    const a = api();
    const list = new MetricList(a);
    await list.load();
    const outcome = await list.rename(metric(9), { name: 'Best', slug: 'best', description: null });
    expect(outcome.ok).toBe(true);
    expect(a.update).toHaveBeenCalledWith(9, {
      name: 'Best',
      slug: 'best',
      description: null,
      definition: metric(9).definition,
    });
    expect(list.mine.value[0].name).toBe('Best');
  });

  it('removes a deleted metric from the list', async () => {
    const list = new MetricList(api());
    await list.load();
    await list.remove(metric(9));
    expect(list.mine.value).toEqual([]);
  });

  it("gives a refused rename in the server's words", async () => {
    const list = new MetricList(
      api({
        update: vi
          .fn()
          .mockRejectedValue(
            new ApiError(409, 'x', 'conflict', 'one of your metrics has that slug'),
          ),
      }),
    );
    expect(await list.rename(metric(9), { name: 'x', slug: 'x', description: null })).toEqual({
      ok: false,
      message: 'one of your metrics has that slug',
    });
  });
});

describe('MetricList pickers and live values', () => {
  const FUEL = metric(12, {
    definition: {
      source: 'laps',
      field: 'fuel_used',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    },
  });
  const POS = metric(13, {
    definition: {
      source: 'car_samples',
      field: 'position',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    },
  });
  const make = () => {
    const a = api({ list: vi.fn().mockResolvedValue([FUEL, POS]) });
    return { a, list: new MetricList(a) };
  };
  const evaluated = (a: MetricsApi) =>
    (a.evaluateFor as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);

  it("opens the URL's session and target when the caller has that session", async () => {
    const { a, list } = make();
    await list.load({ session: '901:0', target: { car: 3 } });
    expect(list.session.value).toBe('901:0');
    expect(list.target.value).toEqual({ car: 3 });
    expect(a.evaluateFor).toHaveBeenCalledWith(12, '901:0', { car: 3 });
    expect(a.targets).toHaveBeenCalledWith('901:0');
  });

  it('opens the live session for the caller when the URL names one they do not have', async () => {
    const { list } = make();
    await list.load({ session: 'gone:0', target: { car: 3 } });
    expect(list.session.value).toBe('902:0');
    expect(list.target.value).toBe('mine');
    expect(list.live.value).toBe(true);
  });

  it('reads every value for another car, and resets to your car in another session', async () => {
    const { a, list } = make();
    await list.load();
    await list.choose('902:0', { driver: 'd1' });
    expect(a.evaluateFor).toHaveBeenLastCalledWith(13, '902:0', { driver: 'd1' });
    await list.choose('901:0', { driver: 'd1' });
    expect(list.target.value).toBe('mine');
    expect(list.live.value).toBe(false);
    expect(a.evaluateFor).toHaveBeenLastCalledWith(13, '901:0', 'mine');
  });

  it('reads again only the metrics whose rows moved on, quietly', async () => {
    const { a, list } = make();
    await list.load();
    list.onSignal({ kind: 'changed', sessionKey: '902:0', versions: { laps: 1, car_samples: 1 } });
    await new Promise((r) => setTimeout(r, 0));
    (a.evaluateFor as ReturnType<typeof vi.fn>).mockClear();

    list.onSignal(
      { kind: 'changed', sessionKey: '902:0', versions: { laps: 2, car_samples: 1 } },
      100_000,
    );
    expect(list.values.value.get(12)).toEqual(VALUE);
    await new Promise((r) => setTimeout(r, 0));
    expect(evaluated(a)).toEqual([12]);
  });

  it('reads metrics over samples at most every 10 s', async () => {
    const { a, list } = make();
    await list.load();
    list.onSignal({ kind: 'changed', sessionKey: '902:0', versions: { car_samples: 1 } }, 100_000);
    list.onSignal({ kind: 'changed', sessionKey: '902:0', versions: { car_samples: 2 } }, 105_000);
    list.onSignal({ kind: 'changed', sessionKey: '902:0', versions: { car_samples: 3 } }, 111_000);
    await new Promise((r) => setTimeout(r, 0));
    expect(evaluated(a).filter((id) => id === 13)).toHaveLength(3);
  });

  it('reads every value on joining, and ignores another session', async () => {
    const { a, list } = make();
    await list.load();
    (a.evaluateFor as ReturnType<typeof vi.fn>).mockClear();
    list.onSignal({ kind: 'changed', sessionKey: '901:0', versions: { laps: 9 } });
    list.onSignal({ kind: 'joined', sessionKey: '902:0' });
    await new Promise((r) => setTimeout(r, 0));
    expect(evaluated(a).sort()).toEqual([12, 13]);
  });
});
