import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketClient, type SocketDeps, type SocketLike } from './socket';

/** Stands in for a browser WebSocket: records what is sent and lets the test open, message and close it. */
class FakeSocket implements SocketLike {
  static OPEN = 1;
  readyState = 0;
  sent: unknown[] = [];
  closedWith: number | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code = 1000) {
    this.closedWith = code;
    this.readyState = 3;
    this.onclose?.({ code });
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

describe('SocketClient', () => {
  let sockets: FakeSocket[];
  let deps: SocketDeps & { toLogin: ReturnType<typeof vi.fn<() => void>> };
  let search: string;
  let checkSession: ReturnType<typeof vi.fn<SocketDeps['checkSession']>>;

  const latest = () => sockets[sockets.length - 1];

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    search = '';
    checkSession = vi.fn<SocketDeps['checkSession']>().mockResolvedValue('signed-in');
    deps = {
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      url: () => 'ws://hub/ws',
      search: () => search,
      toLogin: vi.fn<() => void>(),
      checkSession,
    };
  });

  afterEach(() => vi.useRealTimers());

  it('does not connect until a channel is subscribed', () => {
    new SocketClient(deps);
    expect(sockets).toHaveLength(0);
  });

  it('connects on the first subscription and subscribes once open', () => {
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    expect(client.status).toBe('connecting');

    latest().open();
    expect(client.status).toBe('open');
    expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);
  });

  it('sends one subscribe per channel however many listeners join', () => {
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    latest().open();
    client.subscribe('race', () => {});
    client.subscribe('dashboard', () => {});
    expect(latest().sent).toEqual([{ type: 'race:subscribe' }, { type: 'dashboard:subscribe' }]);
  });

  it("routes the reply and updates' details to the channel's listeners", () => {
    const client = new SocketClient(deps);
    const race = vi.fn();
    const dashboard = vi.fn();
    client.subscribe('race', race);
    client.subscribe('dashboard', dashboard);
    latest().open();

    latest().receive({ type: 'race:subscribe:reply', details: { n: 1 } });
    latest().receive({ type: 'race:update', details: { n: 2 } });

    expect(race.mock.calls).toEqual([[{ n: 1 }], [{ n: 2 }]]);
    expect(dashboard).not.toHaveBeenCalled();
  });

  it("routes a channel's :changed pushes to its listeners", () => {
    const client = new SocketClient(deps);
    const explore = vi.fn();
    client.subscribe('explore', explore);
    latest().open();

    latest().receive({
      type: 'explore:changed',
      details: { sessionKey: 'k', versions: { laps: 2 } },
    });

    expect(explore).toHaveBeenCalledWith({ sessionKey: 'k', versions: { laps: 2 } });
  });

  it("routes a channel's :new pushes to its listeners", () => {
    const client = new SocketClient(deps);
    const events = vi.fn();
    client.subscribe('events', events);
    latest().open();

    latest().receive({ type: 'events:new', details: { type: 'session:flag_yellow' } });

    expect(events).toHaveBeenCalledWith({ type: 'session:flag_yellow' });
  });

  it('drops messages that are not JSON or have no type', () => {
    const client = new SocketClient(deps);
    const race = vi.fn();
    client.subscribe('race', race);
    latest().open();

    latest().receive('not json');
    latest().receive({ details: { n: 1 } });
    latest().receive({ type: 'race:other', details: {} });

    expect(race).not.toHaveBeenCalled();
  });

  it('unsubscribes when the last listener of a channel leaves, and closes with no channels left', () => {
    const client = new SocketClient(deps);
    const offA = client.subscribe('race', () => {});
    const offB = client.subscribe('race', () => {});
    latest().open();

    offA();
    expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);

    offB();
    expect(latest().sent).toEqual([{ type: 'race:subscribe' }, { type: 'race:unsubscribe' }]);
    expect(latest().closedWith).toBe(1000);
    expect(client.status).toBe('closed');
  });

  it('reconnects with backoff after a drop and re-subscribes', () => {
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    latest().open();

    latest().drop();
    expect(client.status).toBe('closed');
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    latest().drop();
    vi.advanceTimersByTime(1999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    latest().open();
    expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);
  });

  it('caps the backoff at 15 seconds and resets it once connected', () => {
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    for (let i = 0; i < 6; i++) {
      latest().drop();
      vi.advanceTimersByTime(15_000);
    }
    const before = sockets.length;
    latest().drop();
    vi.advanceTimersByTime(14_999);
    expect(sockets).toHaveLength(before);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(before + 1);

    latest().open();
    latest().receive({ type: 'race:subscribe:reply', details: {} });
    latest().drop();
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(before + 2);
  });

  it('sends the browser to sign in, without reconnecting, when closed with 4001', () => {
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    latest().open();

    latest().drop(4001);
    vi.advanceTimersByTime(60_000);

    expect(deps.toLogin).toHaveBeenCalledOnce();
    expect(sockets).toHaveLength(1);
  });

  const refuse = async () => {
    latest().receive({ type: 'system:error:unauthorized', message: 'Sign in to see the race' });
    await vi.advanceTimersByTimeAsync(0);
  };

  const subscribed = () => {
    const client = new SocketClient(deps);
    const leave = client.subscribe('race', () => {});
    latest().open();
    return { client, leave };
  };

  it('sends the browser to sign in on an unauthorized reply when the session has ended', async () => {
    checkSession.mockResolvedValue('signed-out');
    const { client } = subscribed();

    await refuse();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(deps.toLogin).toHaveBeenCalledOnce();
    expect(sockets).toHaveLength(1);
    expect(client.status).toBe('closed');
  });

  it('reconnects and resubscribes, staying on the page, when the session is still good', async () => {
    subscribed();

    await refuse();
    await vi.advanceTimersByTimeAsync(1_000);
    latest().open();

    expect(deps.toLogin).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(2);
    expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);
  });

  it.each([
    ['cannot tell', () => Promise.resolve('unknown' as const)],
    ['fails', () => Promise.reject(new Error('offline'))],
  ])('reconnects when the session check %s', async (_, answer) => {
    checkSession.mockImplementation(answer);
    subscribed();

    await refuse();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(deps.toLogin).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(2);
  });

  it('checks the session once however many channels are refused', async () => {
    const { client } = subscribed();
    client.subscribe('dashboard', () => {});

    latest().receive({ type: 'system:error:unauthorized' });
    await refuse();

    expect(checkSession).toHaveBeenCalledOnce();
  });

  it('opens no socket while the session is being checked', async () => {
    checkSession.mockReturnValue(new Promise(() => {}));
    const { client } = subscribed();

    await refuse();
    client.subscribe('dashboard', () => {});
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sockets).toHaveLength(1);
  });

  it('does not reconnect when every channel left during the check', async () => {
    const { leave } = subscribed();

    latest().receive({ type: 'system:error:unauthorized' });
    leave();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sockets).toHaveLength(1);
  });

  it('backs off when a valid session keeps being refused', async () => {
    subscribed();

    for (const delay of [1_000, 2_000, 4_000, 8_000, 15_000, 15_000]) {
      const before = sockets.length;
      await refuse();
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(sockets).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets).toHaveLength(before + 1);
      latest().open();
    }
  });

  it('tells the listeners of the refused channel, and only them, when the user is not bound', () => {
    const client = new SocketClient(deps);
    const dashboardRefused = vi.fn();
    const raceRefused = vi.fn();
    client.subscribe('dashboard', () => {}, dashboardRefused);
    client.subscribe('race', () => {}, raceRefused);
    latest().open();

    latest().receive({
      type: 'system:error:not_bound',
      message: 'No live session for you',
      details: { channel: 'dashboard' },
    });

    expect(dashboardRefused).toHaveBeenCalledWith('No live session for you');
    expect(raceRefused).not.toHaveBeenCalled();
    expect(deps.toLogin).not.toHaveBeenCalled();
    expect(client.status).toBe('open');
  });

  it('keeps a parked channel subscribed', () => {
    const client = new SocketClient(deps);
    client.subscribe(
      'dashboard',
      () => {},
      () => {},
    );
    latest().open();

    latest().receive({ type: 'system:error:not_bound', details: { channel: 'dashboard' } });

    expect(latest().sent).toEqual([{ type: 'dashboard:subscribe' }]);
  });

  it('hands a reset to the channel listeners like a reply', () => {
    const client = new SocketClient(deps);
    const listener = vi.fn();
    client.subscribe('race', listener);
    latest().open();

    latest().receive({ type: 'race:reset', details: { hero: null } });

    expect(listener).toHaveBeenCalledWith({ hero: null });
  });

  describe('live scope', () => {
    const SCOPE = { sessionKey: '77:0', carIdx: 3, isAdmin: true };

    it('starts with no scope', () => {
      expect(new SocketClient(deps).scope.value).toBe(null);
    });

    it('takes the scope the server pushes', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();

      latest().receive({ type: 'live:scope', details: { scope: SCOPE } });

      expect(client.scope.value).toEqual(SCOPE);
    });

    it('takes a parked scope as null', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      latest().receive({ type: 'live:scope', details: { scope: SCOPE } });

      latest().receive({ type: 'live:scope', details: { scope: null } });

      expect(client.scope.value).toBe(null);
    });

    it('sends a car pick', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();

      client.select(5);

      expect(latest().sent).toContainEqual({ type: 'live:select', details: { carIdx: 5 } });
    });

    it('sends the pick again after a reconnect, once the server answers a subscribe', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      latest().receive({ type: 'live:scope', details: { scope: SCOPE } });
      client.select(5);
      latest().drop();
      vi.advanceTimersByTime(1_000);
      latest().open();
      expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);

      latest().receive({ type: 'race:subscribe:reply', details: {} });

      expect(latest().sent).toEqual([
        { type: 'race:subscribe' },
        { type: 'live:select', details: { carIdx: 5 } },
      ]);
    });

    it('takes the live schedules and the one shown (L7)', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      const schedules = [
        { id: 4, name: 'Daytona 24' },
        { id: 5, name: 'Spa 24' },
      ];

      latest().receive({ type: 'live:scope', details: { scope: SCOPE, schedules, scheduleId: 5 } });

      expect(client.liveSchedules.value).toEqual(schedules);
      expect(client.liveScheduleId.value).toBe(5);
    });

    it('sends a schedule pick, and again before the car after a reconnect', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      latest().receive({
        type: 'live:scope',
        details: { scope: SCOPE, schedules: [{ id: 4, name: 'Daytona 24' }], scheduleId: 4 },
      });
      client.pickSchedule(4);
      expect(latest().sent).toContainEqual({ type: 'live:schedule', details: { scheduleId: 4 } });
      client.select(5);

      latest().drop();
      vi.advanceTimersByTime(1_000);
      latest().open();
      latest().receive({ type: 'race:subscribe:reply', details: {} });

      expect(latest().sent).toEqual([
        { type: 'race:subscribe' },
        { type: 'live:schedule', details: { scheduleId: 4 } },
        { type: 'live:select', details: { carIdx: 5 } },
      ]);
    });

    it('forgets a schedule pick that is no longer live', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      client.pickSchedule(4);
      latest().receive({
        type: 'live:scope',
        details: { scope: SCOPE, schedules: [], scheduleId: null },
      });

      latest().drop();
      vi.advanceTimersByTime(1_000);
      latest().open();
      latest().receive({ type: 'race:subscribe:reply', details: {} });

      expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);
    });

    it('forgets the pick when the session changes', () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      latest().receive({ type: 'live:scope', details: { scope: SCOPE } });
      client.select(5);
      latest().receive({
        type: 'live:scope',
        details: { scope: { ...SCOPE, sessionKey: '78:0' } },
      });
      latest().drop();
      vi.advanceTimersByTime(1_000);
      latest().open();

      latest().receive({ type: 'race:subscribe:reply', details: {} });

      expect(latest().sent).toEqual([{ type: 'race:subscribe' }]);
    });
  });

  it('ignores a not-bound reply that names no channel', () => {
    const client = new SocketClient(deps);
    const refused = vi.fn();
    client.subscribe('dashboard', () => {}, refused);
    latest().open();

    latest().receive({ type: 'system:error:not_bound', message: 'No live session for you' });

    expect(refused).not.toHaveBeenCalled();
  });

  it('forgets a refusal callback once its listener leaves', () => {
    const client = new SocketClient(deps);
    const refused = vi.fn();
    const leave = client.subscribe('dashboard', () => {}, refused);
    client.subscribe('race', () => {});
    latest().open();
    leave();

    latest().receive({ type: 'system:error:not_bound', details: { channel: 'dashboard' } });

    expect(refused).not.toHaveBeenCalled();
  });

  it('does not send the browser to sign in again after a failed sign-in', async () => {
    search = '?login=failed';
    checkSession.mockResolvedValue('signed-out');
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    latest().open();

    await refuse();

    expect(checkSession).toHaveBeenCalled();
    expect(deps.toLogin).not.toHaveBeenCalled();
  });

  it('tells status listeners about each change', () => {
    const client = new SocketClient(deps);
    const seen: string[] = [];
    client.onStatus((s) => seen.push(s));
    client.subscribe('race', () => {});
    latest().open();
    latest().drop();

    expect(seen).toEqual(['connecting', 'open', 'closed']);
  });

  it('keeps the status signal in step with the listeners', () => {
    const client = new SocketClient(deps);
    const seen: string[] = [];
    client.onStatus(() => seen.push(client.statusSignal.value));
    client.subscribe('race', () => {});
    latest().open();
    latest().drop();

    expect(seen).toEqual(['connecting', 'open', 'closed']);
    expect(client.statusSignal.value).toBe('closed');
  });

  describe('request', () => {
    /** A client with an open socket (a subscription keeps it open). */
    const connected = () => {
      const client = new SocketClient(deps);
      client.subscribe('race', () => {});
      latest().open();
      return client;
    };

    it('sends the request and resolves with the details of its reply', async () => {
      const client = connected();
      const reply = client.request('camera:set', { carNumber: '7', group: 9 });

      expect(latest().sent).toContainEqual({
        type: 'camera:set',
        details: { carNumber: '7', group: 9 },
      });
      latest().receive({ type: 'camera:set:reply', details: { outcome: 'applied' } });
      await expect(reply).resolves.toEqual({ outcome: 'applied' });
    });

    it('rejects at once when the socket is not open, without connecting', async () => {
      const client = new SocketClient(deps);
      await expect(client.request('camera:set', {})).rejects.toThrow('not_connected');
      expect(sockets).toHaveLength(0);
    });

    it('rejects a second request of the same type while one is in flight', async () => {
      const client = connected();
      void client.request('camera:set', {}).catch(() => {});
      await expect(client.request('camera:set', {})).rejects.toThrow('busy');
    });

    it('rejects when no reply comes within the timeout', async () => {
      const client = connected();
      const reply = client.request('camera:set', {}, 5_000);
      const settled = expect(reply).rejects.toThrow('timeout');
      vi.advanceTimersByTime(5_000);
      await settled;
    });

    it('allows a new request once the last one has timed out', async () => {
      const client = connected();
      void client.request('camera:set', {}, 100).catch(() => {});
      vi.advanceTimersByTime(100);
      const next = client.request('camera:set', {});
      latest().receive({ type: 'camera:set:reply', details: 2 });
      await expect(next).resolves.toBe(2);
    });

    it('rejects when the socket closes before the reply', async () => {
      const client = connected();
      const reply = client.request('camera:set', {});
      latest().drop();
      await expect(reply).rejects.toThrow('closed');
    });

    it('rejects and signs out on an unauthorized reply', async () => {
      checkSession.mockResolvedValue('signed-out');
      const client = connected();
      const reply = client.request('camera:set', {});
      latest().receive({ type: 'system:error:unauthorized' });
      await expect(reply).rejects.toThrow('closed');
      expect(deps.toLogin).toHaveBeenCalledOnce();
    });

    it("still routes a channel's subscribe reply to its listeners", () => {
      const client = new SocketClient(deps);
      const race = vi.fn();
      client.subscribe('race', race);
      latest().open();
      void client.request('race', {}).catch(() => {});
      latest().receive({ type: 'race:subscribe:reply', details: { n: 1 } });
      expect(race).toHaveBeenCalledWith({ n: 1 });
    });

    it('ignores a reply nobody is waiting for', () => {
      connected();
      expect(() => latest().receive({ type: 'camera:set:reply', details: {} })).not.toThrow();
    });
  });

  describe('channels with params', () => {
    it('sends the params with the subscribe, and again after a reconnect', () => {
      const client = new SocketClient(deps);
      client.subscribe('schedule', () => {}, undefined, { id: 4 });
      latest().open();
      expect(latest().sent).toEqual([{ type: 'schedule:subscribe', details: { id: 4 } }]);

      latest().drop();
      vi.advanceTimersByTime(1_000);
      latest().open();
      expect(latest().sent).toEqual([{ type: 'schedule:subscribe', details: { id: 4 } }]);
    });

    it('keeps two schedules apart, each hearing only its own pushes and reply', () => {
      const client = new SocketClient(deps);
      const four = vi.fn();
      const five = vi.fn();
      client.subscribe('schedule', four, undefined, { id: 4 });
      client.subscribe('schedule', five, undefined, { id: 5 });
      latest().open();
      expect(latest().sent).toEqual([
        { type: 'schedule:subscribe', details: { id: 4 } },
        { type: 'schedule:subscribe', details: { id: 5 } },
      ]);

      latest().receive({ type: 'schedule:subscribe:reply', details: { id: 4, lastGroupId: '9' } });
      latest().receive({ type: 'schedule:changed', details: { id: 5, lastGroupId: '12' } });
      expect(four.mock.calls).toEqual([[{ id: 4, lastGroupId: '9' }]]);
      expect(five.mock.calls).toEqual([[{ id: 5, lastGroupId: '12' }]]);
    });

    it('unsubscribes with the params once the last listener leaves', () => {
      const client = new SocketClient(deps);
      const leave = client.subscribe('schedule', () => {}, undefined, { id: 4 });
      client.subscribe('race', () => {});
      latest().open();
      leave();
      expect(latest().sent).toContainEqual({ type: 'schedule:unsubscribe', details: { id: 4 } });
    });
  });
});
