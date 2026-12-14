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

  const latest = () => sockets[sockets.length - 1];

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    search = '';
    deps = {
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      url: () => 'ws://hub/ws',
      search: () => search,
      toLogin: vi.fn<() => void>(),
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

  it('sends the browser to sign in on an unauthorized reply', () => {
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    latest().open();

    latest().receive({ type: 'system:error:unauthorized', message: 'Sign in to see the race' });

    expect(deps.toLogin).toHaveBeenCalledOnce();
    expect(client.status).toBe('closed');
  });

  it('does not send the browser to sign in again after a failed sign-in', () => {
    search = '?login=failed';
    const client = new SocketClient(deps);
    client.subscribe('race', () => {});
    latest().open();

    latest().receive({ type: 'system:error:unauthorized' });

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
});
