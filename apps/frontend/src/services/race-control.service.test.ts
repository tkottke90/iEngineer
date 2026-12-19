import type { DashboardDTO } from '@iracing-engineer/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samples } from '@/dashboard/samples';
import { ApiError, NotBoundError, UnauthorizedError } from './api';
import { signal } from '@preact/signals';
import { createEventFeed, createLiveFeed, socketOpen } from './race-control.service';
import type { SocketStatus } from './socket';

/** Stands in for the SocketClient: the test sets its status and pushes channel messages. */
function fakeSocket(initial: SocketStatus = 'closed') {
  const listeners = new Map<string, (details: unknown) => void>();
  const refusals = new Map<string, (message: string) => void>();
  const statusListeners = new Set<(s: SocketStatus) => void>();
  const socket = {
    status: initial,
    subscribe: vi.fn(
      (channel: string, listener: (details: unknown) => void, onRefused?: (m: string) => void) => {
        listeners.set(channel, listener);
        if (onRefused) refusals.set(channel, onRefused);
        return () => {
          listeners.delete(channel);
          refusals.delete(channel);
        };
      },
    ),
    /** The server parks the channel for this user (`system:error:not_bound`). */
    refuse(channel: string) {
      refusals.get(channel)?.('No live session for you');
    },
    onStatus: (l: (s: SocketStatus) => void) => {
      statusListeners.add(l);
      return () => void statusListeners.delete(l);
    },
    setStatus(status: SocketStatus) {
      socket.status = status;
      for (const l of statusListeners) l(status);
    },
    push(channel: string, details: unknown) {
      listeners.get(channel)?.(details);
    },
    isSubscribed: (channel: string) => listeners.has(channel),
  };
  return socket;
}

function feedWith(fetcher: (signal: AbortSignal) => Promise<DashboardDTO>, socket = fakeSocket()) {
  const feed = createLiveFeed<DashboardDTO>({
    channel: 'dashboard',
    fetcher,
    socket,
    intervalMs: 1000,
    watchdogMs: 3000,
  });
  return { socket, feed };
}

describe('createLiveFeed', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  describe('while the socket is not open (polling)', () => {
    it('does not fetch until something acquires it', () => {
      const fetcher = vi.fn().mockResolvedValue(samples.live);
      feedWith(fetcher);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('fetches at once, then again an interval after each answer', async () => {
      const fetcher = vi.fn().mockResolvedValue(samples.live);
      const { feed } = feedWith(fetcher);
      feed.acquire();

      await vi.advanceTimersByTimeAsync(0);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(feed.state.snapshot.value.data).toBe(samples.live);

      await vi.advanceTimersByTimeAsync(1000);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('shares one feed between users and stops when the last releases', async () => {
      const fetcher = vi.fn().mockResolvedValue(samples.live);
      const { feed, socket } = feedWith(fetcher);
      const releaseA = feed.acquire();
      const releaseB = feed.acquire();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(socket.subscribe).toHaveBeenCalledOnce();

      releaseA();
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetcher).toHaveBeenCalledTimes(2);

      releaseB();
      releaseB(); // a second release of the same user is ignored
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(socket.isSubscribed('dashboard')).toBe(false);
    });

    it('aborts the request in flight when released', () => {
      let signal: AbortSignal | undefined;
      const fetcher = vi.fn((s: AbortSignal) => {
        signal = s;
        return new Promise<DashboardDTO>(() => {});
      });
      const release = feedWith(fetcher).feed.acquire();
      release();
      expect(signal?.aborted).toBe(true);
    });

    it('keeps polling after a failure, and recovers', async () => {
      const fetcher = vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(samples.live);
      const { feed } = feedWith(fetcher);
      feed.acquire();

      await vi.advanceTimersByTimeAsync(0);
      expect(feed.state.snapshot.value.status).toBe('error');

      await vi.advanceTimersByTimeAsync(1000);
      expect(feed.state.snapshot.value.status).toBe('ready');
    });

    it('stops polling when unauthorized', async () => {
      const fetcher = vi.fn().mockRejectedValue(new UnauthorizedError());
      const { feed } = feedWith(fetcher);
      feed.acquire();

      await vi.advanceTimersByTimeAsync(5000);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(feed.state.snapshot.value.error).toBeInstanceOf(UnauthorizedError);
    });
  });

  describe('with the socket', () => {
    it('subscribes to its channel when acquired', () => {
      const { feed, socket } = feedWith(
        vi.fn().mockResolvedValue(samples.live),
        fakeSocket('open'),
      );
      feed.acquire();
      expect(socket.isSubscribed('dashboard')).toBe(true);
    });

    it('does not poll while the socket is open', async () => {
      const fetcher = vi.fn().mockResolvedValue(samples.live);
      const { feed } = feedWith(fetcher, fakeSocket('open'));
      feed.acquire();

      await vi.advanceTimersByTimeAsync(5000);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('puts what the socket pushes into the state', () => {
      const { feed, socket } = feedWith(vi.fn(), fakeSocket('open'));
      feed.acquire();
      socket.push('dashboard', samples.stale);
      expect(feed.state.snapshot.value).toMatchObject({ data: samples.stale, status: 'ready' });
    });

    it('stops polling when the socket opens and polls again when it closes', async () => {
      const fetcher = vi.fn().mockResolvedValue(samples.live);
      const { feed, socket } = feedWith(fetcher, fakeSocket('connecting'));
      feed.acquire();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetcher).toHaveBeenCalledTimes(1);

      socket.setStatus('open');
      socket.push('dashboard', samples.live);
      await vi.advanceTimersByTimeAsync(2000);
      expect(fetcher).toHaveBeenCalledTimes(1);

      socket.setStatus('closed');
      await vi.advanceTimersByTimeAsync(0);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('marks the feed in error, keeping the data, when an open socket stays silent for 3 seconds', async () => {
      const { feed, socket } = feedWith(vi.fn(), fakeSocket('open'));
      feed.acquire();
      socket.push('dashboard', samples.live);

      await vi.advanceTimersByTimeAsync(2999);
      expect(feed.state.snapshot.value.status).toBe('ready');
      await vi.advanceTimersByTimeAsync(1);
      expect(feed.state.snapshot.value).toMatchObject({ status: 'error', data: samples.live });
    });

    it('keeps the feed ready while pushes keep arriving', async () => {
      const { feed, socket } = feedWith(vi.fn(), fakeSocket('open'));
      feed.acquire();
      for (let i = 0; i < 5; i++) {
        socket.push('dashboard', samples.live);
        await vi.advanceTimersByTimeAsync(1000);
      }
      expect(feed.state.snapshot.value.status).toBe('ready');
    });
  });
});

describe('createEventFeed', () => {
  const reply = {
    sessionId: 's1',
    events: [
      {
        type: 'session:flag_yellow',
        sessionId: 's1',
        sessionTime: 100,
        lapNumber: 3,
        lapDistPct: null,
        payload: {},
      },
    ],
  };
  const push = {
    type: 'competitor:pit_entry',
    sessionId: 's1',
    sessionTime: 150,
    lapNumber: 3,
    lapDistPct: 0.9,
    payload: { carIdx: 4 },
  };

  it('does not subscribe until something acquires it', () => {
    const socket = fakeSocket('open');
    createEventFeed({ socket });
    expect(socket.subscribe).not.toHaveBeenCalled();
  });

  it('subscribes to the events channel once, however many users', () => {
    const socket = fakeSocket('open');
    const feed = createEventFeed({ socket });
    feed.acquire();
    feed.acquire();
    expect(socket.subscribe).toHaveBeenCalledOnce();
    expect(socket.isSubscribed('events')).toBe(true);
  });

  it('loads the subscribe reply and adds each push first', () => {
    const socket = fakeSocket('open');
    const feed = createEventFeed({ socket });
    feed.acquire();

    socket.push('events', reply);
    socket.push('events', push);

    expect(feed.log.snapshot.value.sessionId).toBe('s1');
    expect(feed.log.snapshot.value.events.map((e) => e.type)).toEqual([
      'competitor:pit_entry',
      'session:flag_yellow',
    ]);
  });

  it('ignores a message that is neither a reply nor an event', () => {
    const socket = fakeSocket('open');
    const feed = createEventFeed({ socket });
    feed.acquire();
    socket.push('events', { nonsense: true });
    expect(feed.log.snapshot.value.events).toEqual([]);
  });

  it('leaves the channel when the last user releases', () => {
    const socket = fakeSocket('open');
    const feed = createEventFeed({ socket });
    const releaseA = feed.acquire();
    const releaseB = feed.acquire();
    releaseA();
    expect(socket.isSubscribed('events')).toBe(true);
    releaseB();
    expect(socket.isSubscribed('events')).toBe(false);
  });
});

describe('socketOpen', () => {
  it('follows the socket status', () => {
    const status = signal<SocketStatus>('connecting');
    const open = socketOpen({ statusSignal: status });
    expect(open.value).toBe(false);
    status.value = 'open';
    expect(open.value).toBe(true);
    status.value = 'closed';
    expect(open.value).toBe(false);
  });
});

describe('createLiveFeed when the user is parked', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fails with NotBoundError and stays on the channel', () => {
    const { socket, feed } = feedWith(vi.fn(), fakeSocket('open'));
    feed.acquire();

    socket.refuse('dashboard');

    expect(feed.state.snapshot.value.error).toBeInstanceOf(NotBoundError);
    expect(socket.isSubscribed('dashboard')).toBe(true);
  });

  it('polls nothing while parked on an open socket', async () => {
    const fetcher = vi.fn();
    const { socket, feed } = feedWith(fetcher, fakeSocket('open'));
    feed.acquire();
    socket.refuse('dashboard');

    await vi.advanceTimersByTimeAsync(30_000);

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('comes back when the server sends the new view', () => {
    const { socket, feed } = feedWith(vi.fn(), fakeSocket('open'));
    feed.acquire();
    socket.refuse('dashboard');

    socket.push('dashboard', samples.live);

    expect(feed.state.snapshot.value.status).toBe('ready');
    expect(socket.subscribe).toHaveBeenCalledTimes(1);
  });

  it('does not let the watchdog overwrite the refusal', async () => {
    const { socket, feed } = feedWith(vi.fn(), fakeSocket('open'));
    feed.acquire();
    socket.refuse('dashboard');

    await vi.advanceTimersByTimeAsync(3_000);

    expect(feed.state.snapshot.value.error).toBeInstanceOf(NotBoundError);
  });

  it('watches for silence again once the view arrives', async () => {
    const { socket, feed } = feedWith(vi.fn(), fakeSocket('open'));
    feed.acquire();
    socket.refuse('dashboard');
    socket.push('dashboard', samples.live);

    await vi.advanceTimersByTimeAsync(3_000);

    expect(feed.state.snapshot.value.error?.message).toBe('No dashboard updates from the server');
  });

  it('treats a 404 poll as not bound and keeps polling at the normal rate', async () => {
    const fetcher = vi.fn().mockRejectedValue(new ApiError(404, 'No live session'));
    const { feed } = feedWith(fetcher, fakeSocket('closed'));
    feed.acquire();
    await vi.advanceTimersByTimeAsync(0);

    expect(feed.state.snapshot.value.error).toBeInstanceOf(NotBoundError);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('createEventFeed when the user is parked', () => {
  it('stays on the channel', () => {
    const socket = fakeSocket('open');
    const feed = createEventFeed({ socket });
    feed.acquire();

    socket.refuse('events');

    expect(socket.isSubscribed('events')).toBe(true);
  });

  it('loads the log from the reset sent with the new view', () => {
    const socket = fakeSocket('open');
    const feed = createEventFeed({ socket });
    feed.acquire();
    const event = {
      type: 'session:flag_change',
      sessionId: '77:0',
      sessionTime: 1,
      lapNumber: 1,
      lapDistPct: 0,
      payload: {},
    };

    socket.push('events', { sessionId: '77:0', events: [event] });

    expect(feed.log.snapshot.value.sessionId).toBe('77:0');
  });
});
