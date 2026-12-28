import type { LapRecord, LiveScope, SessionLaps, StrategySnapshot } from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ApiError, UnauthorizedError } from '@/services/api';
import type { SocketStatus } from '@/services/socket';
import { LapHistoryModel, RETRY_MS, STINT_SETTLE_MS } from './lap-history.model';

const SEBRING: LiveScope = { sessionKey: '90000001:0', carIdx: 12, isAdmin: false };

const laps = (stints: number[] = [1]): SessionLaps => ({
  sessionKey: SEBRING.sessionKey,
  carIdx: 12,
  stints: stints.map((n) => ({
    stintNo: n,
    driverId: '900001',
    driverName: 'Jordan Hayes',
    startLap: n * 10,
    endLap: null,
  })),
  laps: [],
});

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('LapHistoryModel', () => {
  let scope: Signal<LiveScope | null>;
  let connection: Signal<SocketStatus>;
  let heroStint: Signal<number | null>;
  let strategy: Signal<StrategySnapshot | null>;
  let fetchLaps: Mock;
  let fetchEarlier: Mock;
  let model: LapHistoryModel;
  let stop: () => void;

  const begin = () => {
    model = new LapHistoryModel({
      scope,
      connection,
      heroStint,
      strategy,
      fetchLaps,
      fetchEarlier,
    });
    stop = model.start();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    scope = signal<LiveScope | null>(SEBRING);
    connection = signal<SocketStatus>('connecting');
    heroStint = signal<number | null>(1);
    strategy = signal<StrategySnapshot | null>(null);
    fetchLaps = vi.fn().mockResolvedValue(laps());
    fetchEarlier = vi.fn().mockResolvedValue({ sessions: [], pending: false });
  });

  afterEach(() => {
    stop?.();
    vi.useRealTimers();
  });

  /** A push as the server sends it: the newest 20 laps up to `last`. */
  const push = (last: number, sessionKey = SEBRING.sessionKey) =>
    ({
      sessionKey,
      laps: Array.from(
        { length: Math.min(last, 20) },
        (_, i) => ({ lap: last - i, lapTime: 100 }) as LapRecord,
      ).reverse(),
    }) as StrategySnapshot;
  const liveLaps = () => model.live.value.map((l) => l.lap).sort((a, b) => a - b);
  const through = (last: number) => Array.from({ length: last }, (_, i) => i + 1);

  it('keeps laps that have rolled off the push, with the tab hidden', () => {
    begin();
    for (let lap = 1; lap <= 35; lap++) strategy.value = push(lap);

    expect(liveLaps()).toEqual(through(35));
  });

  it('does not notify for a push that repeats its laps', () => {
    begin();
    strategy.value = push(3);
    const kept = model.live.value;
    strategy.value = push(3);

    expect(model.live.value).toBe(kept);
  });

  it("drops the collected laps for another car, and the previous car's push still held", () => {
    begin();
    strategy.value = push(5);
    scope.value = { ...SEBRING, carIdx: 7 };
    expect(liveLaps()).toEqual([]);

    strategy.value = push(2);
    expect(liveLaps()).toEqual([1, 2]);
  });

  it('collects nothing from a push for another session', () => {
    begin();
    strategy.value = push(5, '90000002:0');

    expect(liveLaps()).toEqual([]);
  });

  it('reads earlier sessions when the tab is first shown, not again for a new stint', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    heroStint.value = 2;
    await vi.advanceTimersByTimeAsync(10_000);

    expect(fetchEarlier).toHaveBeenCalledTimes(1);
  });

  it('asks again while the session has no car stored yet', async () => {
    fetchEarlier.mockResolvedValueOnce({ sessions: [], pending: true });
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(fetchEarlier).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchEarlier).toHaveBeenCalledTimes(2);
  });

  it('retries a failed read of earlier sessions, only while the tab is shown', async () => {
    fetchEarlier.mockRejectedValue(new Error('offline'));
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(model.earlierFailed.value).toBe(true);

    model.shown.value = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchEarlier).toHaveBeenCalledTimes(1);

    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchEarlier).toHaveBeenCalledTimes(2);
  });

  it('fetches nothing until the Laps tab is shown', async () => {
    begin();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchLaps).not.toHaveBeenCalled();
    expect(model.status.value).toBe('idle');
  });

  it('fetches the followed car once the tab is shown, and is ready with its laps', async () => {
    begin();
    model.shown.value = true;
    expect(model.status.value).toBe('loading');
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchLaps).toHaveBeenCalledExactlyOnceWith('90000001:0', 12, expect.any(AbortSignal));
    expect(model.status.value).toBe('ready');
    expect(model.fetched.value).toEqual(laps());
  });

  it('does not fetch again when the tab is shown again', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    model.shown.value = false;
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchLaps).toHaveBeenCalledTimes(1);
  });

  it('stays idle with no followed car', async () => {
    scope.value = { ...SEBRING, carIdx: null };
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchLaps).not.toHaveBeenCalled();
    expect(model.status.value).toBe('idle');
  });

  it('starts over for another car or session, forgetting the old laps and opened stints', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    model.toggle(1, false);

    scope.value = { ...SEBRING, carIdx: 7 };
    expect(model.fetched.value).toBeNull();
    expect(model.expanded.value.size).toBe(0);
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchLaps).toHaveBeenLastCalledWith('90000001:0', 7, expect.any(AbortSignal));
    expect(fetchLaps).toHaveBeenCalledTimes(2);
  });

  it('does not refetch for a scope push that keeps the session and car', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    scope.value = { ...SEBRING };
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchLaps).toHaveBeenCalledTimes(1);
  });

  it('fetches once, after the write settles, when a new stint starts', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    fetchLaps.mockResolvedValue(laps([1, 2]));

    heroStint.value = 2;
    await vi.advanceTimersByTimeAsync(STINT_SETTLE_MS - 1);
    expect(fetchLaps).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchLaps).toHaveBeenCalledTimes(2);

    heroStint.value = null;
    heroStint.value = 2;
    await vi.advanceTimersByTimeAsync(STINT_SETTLE_MS);
    expect(fetchLaps).toHaveBeenCalledTimes(2);
  });

  it('does not fetch for a stint it already has', async () => {
    fetchLaps.mockResolvedValue(laps([1, 2]));
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    heroStint.value = 2;
    await vi.advanceTimersByTimeAsync(STINT_SETTLE_MS);

    expect(fetchLaps).toHaveBeenCalledTimes(1);
  });

  it('fetches again when the socket reconnects, but not on its first connection', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    connection.value = 'open';
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchLaps).toHaveBeenCalledTimes(1);

    connection.value = 'closed';
    connection.value = 'connecting';
    connection.value = 'open';
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchLaps).toHaveBeenCalledTimes(2);
  });

  it('aborts a fetch that a newer one replaces, and ignores its answer', async () => {
    const first = deferred<SessionLaps>();
    fetchLaps.mockReturnValueOnce(first.promise);
    begin();
    model.shown.value = true;
    const firstSignal = fetchLaps.mock.calls[0][2] as AbortSignal;

    scope.value = { ...SEBRING, carIdx: 7 };
    await vi.advanceTimersByTimeAsync(0);
    first.resolve(laps([9]));
    await vi.advanceTimersByTimeAsync(0);

    expect(firstSignal.aborted).toBe(true);
    expect(model.fetched.value?.stints.map((s) => s.stintNo)).toEqual([1]);
  });

  it('keeps the laps it has and retries after 5 s, 15 s, then every 30 s while the database is down', async () => {
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    fetchLaps.mockRejectedValue(new ApiError(503, 'Service Unavailable', 'unavailable'));

    connection.value = 'open';
    connection.value = 'closed';
    connection.value = 'open';
    await vi.advanceTimersByTimeAsync(0);
    expect(model.status.value).toBe('error');
    expect(model.fetched.value).toEqual(laps());

    for (const [i, wait] of [RETRY_MS[0], RETRY_MS[1], RETRY_MS[2], RETRY_MS[2]].entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(fetchLaps, `retry ${i + 1} not before ${wait} ms`).toHaveBeenCalledTimes(2 + i);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchLaps).toHaveBeenCalledTimes(3 + i);
    }
    expect(model.status.value).toBe('error');

    fetchLaps.mockResolvedValue(laps([1, 2]));
    await vi.advanceTimersByTimeAsync(RETRY_MS[2]);
    expect(model.status.value).toBe('ready');
  });

  it('stops retrying while the tab is hidden, and resumes when it is shown', async () => {
    fetchLaps.mockRejectedValue(new TypeError('Failed to fetch'));
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(model.status.value).toBe('error');

    model.shown.value = false;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchLaps).toHaveBeenCalledTimes(1);

    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    expect(fetchLaps).toHaveBeenCalledTimes(2);
  });

  it('says the car is not yours on a 404, and asks nothing more until the car changes', async () => {
    fetchLaps.mockRejectedValue(new ApiError(404, 'Not Found'));
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(model.status.value).toBe('not-yours');

    heroStint.value = 5;
    connection.value = 'open';
    connection.value = 'closed';
    connection.value = 'open';
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchLaps).toHaveBeenCalledTimes(1);

    fetchLaps.mockResolvedValue(laps());
    scope.value = { ...SEBRING, carIdx: 3 };
    await vi.advanceTimersByTimeAsync(0);
    expect(model.status.value).toBe('ready');
  });

  it('does not retry once signed out', async () => {
    fetchLaps.mockRejectedValue(new UnauthorizedError());
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(120_000);

    expect(fetchLaps).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending fetch and retries when stopped', async () => {
    fetchLaps.mockRejectedValue(new TypeError('Failed to fetch'));
    begin();
    model.shown.value = true;
    await vi.advanceTimersByTimeAsync(0);

    stop();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(fetchLaps).toHaveBeenCalledTimes(1);
  });
});
