import type { DashboardDTO } from '@iracing-engineer/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samples } from '@/dashboard/samples';
import { UnauthorizedError } from './api';
import { createDashboardPoller } from './race-control.service';

describe('createDashboardPoller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not fetch until something acquires it', () => {
    const fetcher = vi.fn().mockResolvedValue(samples.live);
    createDashboardPoller(fetcher, 1000);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fetches at once, then again an interval after each answer', async () => {
    const fetcher = vi.fn().mockResolvedValue(samples.live);
    const poller = createDashboardPoller(fetcher, 1000);
    poller.acquire();

    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(poller.state.snapshot.dashboard).toBe(samples.live);

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('shares one poll between users and stops when the last releases', async () => {
    const fetcher = vi.fn().mockResolvedValue(samples.live);
    const poller = createDashboardPoller(fetcher, 1000);
    const releaseA = poller.acquire();
    const releaseB = poller.acquire();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);

    releaseA();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);

    releaseB();
    releaseB(); // a second release of the same user is ignored
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('aborts the request in flight when released', async () => {
    let signal: AbortSignal | undefined;
    const fetcher = vi.fn((s: AbortSignal) => {
      signal = s;
      return new Promise<DashboardDTO>(() => {});
    });
    const release = createDashboardPoller(fetcher, 1000).acquire();
    release();
    expect(signal?.aborted).toBe(true);
  });

  it('keeps polling after a failure, and recovers', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(samples.live);
    const poller = createDashboardPoller(fetcher, 1000);
    poller.acquire();

    await vi.advanceTimersByTimeAsync(0);
    expect(poller.state.snapshot.status).toBe('error');

    await vi.advanceTimersByTimeAsync(1000);
    expect(poller.state.snapshot.status).toBe('ready');
  });

  it('stops polling when unauthorized', async () => {
    const fetcher = vi.fn().mockRejectedValue(new UnauthorizedError());
    const poller = createDashboardPoller(fetcher, 1000);
    poller.acquire();

    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(poller.state.snapshot.error).toBeInstanceOf(UnauthorizedError);
  });
});
