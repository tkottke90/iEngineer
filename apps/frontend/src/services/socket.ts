import { signal, type ReadonlySignal } from '@preact/signals';
import type { LiveScheduleChoice, LiveScope, LiveScopeMessage } from '@iracing-engineer/types';
import { loginFailed, LOGIN_URL } from './api';

export type SocketStatus = 'connecting' | 'open' | 'closed';

/** The parts of a browser WebSocket the client uses. */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
}

export interface SocketDeps {
  createSocket: (url: string) => SocketLike;
  url: () => string;
  /** The current page's query string. */
  search: () => string;
  toLogin: () => void;
  /** Asks the server over HTTP, which refreshes an expired access token; an upgrade cannot. */
  checkSession: () => Promise<SessionState>;
}

export type SessionState = 'signed-in' | 'signed-out' | 'unknown';

type Listener = (details: unknown) => void;

/**
 * What a channel's subscribe carries, such as a schedule's `{ id }`. Listeners are kept per channel and params, and a
 * push reaches only the listeners whose params its details match.
 */
export type ChannelParams = Record<string, string | number>;

interface Channel {
  name: string;
  params: ChannelParams | undefined;
  listeners: Set<Listener>;
}

const keyOf = (name: string, params?: ChannelParams) =>
  params ? `${name}#${JSON.stringify(params)}` : name;

/** Whether a push's details are for a channel with these params: every param the same in the details. */
function matches(params: ChannelParams | undefined, details: unknown): boolean {
  if (!params) return true;
  if (typeof details !== 'object' || details === null) return false;
  return Object.entries(params).every(([k, v]) => (details as Record<string, unknown>)[k] === v);
}
/**
 * Told when the server parks the channel (`system:error:not_bound`): this user has no view of the live session. The
 * listener stays subscribed; once the user has a view, the channel's `:reset` arrives.
 */
type Refusal = (message: string) => void;

interface Pending {
  resolve: (details: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const OPEN = 1;
/** The server closes a user's sockets with this code on logout. */
const LOGGED_OUT = 4001;
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

const browser: SocketDeps = {
  createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
  url: () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
  search: () => location.search,
  toLogin: () => location.assign(LOGIN_URL),
  checkSession: async () => {
    const response = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
    if (response.ok) return 'signed-in';
    return response.status === 401 ? 'signed-out' : 'unknown';
  },
};

/**
 * The page's one connection to the server's `/ws`. Channels are counted per listener: the first sends
 * `<channel>:subscribe`, the last to leave sends `<channel>:unsubscribe`, and the socket closes with no channel left.
 * A drop reconnects with backoff and subscribes again. A logout (4001) sends the browser to sign in and stops. An
 * unauthorized reply may only mean the access token expired, so the session is checked first: it sends the browser to
 * sign in only when the check says signed out, and reconnects otherwise.
 */
export class SocketClient {
  #ws: SocketLike | null = null;
  readonly #status = signal<SocketStatus>('closed');
  #attempt = 0;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #signedOut = false;
  #checking = false;
  readonly #channels = new Map<string, Channel>();
  readonly #refusals = new Map<Listener, Refusal>();
  readonly #statusListeners = new Set<(status: SocketStatus) => void>();
  readonly #pending = new Map<string, Pending>();
  readonly #scope = signal<LiveScope | null>(null);
  readonly #schedules = signal<LiveScheduleChoice[]>([]);
  readonly #scheduleId = signal<number | null>(null);
  /** An admin's picked car, sent again after a reconnect. */
  #selected: number | null = null;
  /** The Live schedule the user picked (L7), sent again after a reconnect. */
  #pickedSchedule: number | null = null;
  /** Re-send the picks with the first subscribe reply after a reconnect, once the server knows the socket. */
  #reselect = false;

  constructor(private readonly deps: SocketDeps = browser) {}

  get status(): SocketStatus {
    return this.#status.peek();
  }

  /** The status for rendering; `onStatus` is for code that acts on a change. */
  get statusSignal(): ReadonlySignal<SocketStatus> {
    return this.#status;
  }

  /** This socket's view of the live session (`live:scope`, Docs/Specs/live-views.md); null while parked. */
  get scope(): ReadonlySignal<LiveScope | null> {
    return this.#scope;
  }

  /** The user's Live schedules (L7), and the one the live feeds show. */
  get liveSchedules(): ReadonlySignal<LiveScheduleChoice[]> {
    return this.#schedules;
  }

  get liveScheduleId(): ReadonlySignal<number | null> {
    return this.#scheduleId;
  }

  /** Shows one of the user's Live schedules (Docs/Specs/schedule-session-link.md §3); kept across a reconnect. */
  pickSchedule(scheduleId: number): void {
    this.#pickedSchedule = scheduleId;
    this.#selected = null;
    this.#send({ type: 'live:schedule', details: { scheduleId } });
  }

  /** An admin picks the car the live feeds show; kept and sent again after a reconnect. */
  select(carIdx: number): void {
    this.#selected = carIdx;
    this.#send({ type: 'live:select', details: { carIdx } });
  }

  onStatus(listener: (status: SocketStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  /**
   * Listens to a channel's subscribe reply and its pushes (`:update`, `:new`, `:changed`, `:reset`); returns the
   * unsubscribe. `onRefused` is told when the server parks the channel for this user. `params` go with the subscribe,
   * the unsubscribe and every re-subscribe after a reconnect, and pick which pushes reach this listener.
   */
  subscribe(
    channel: string,
    listener: Listener,
    onRefused?: Refusal,
    params?: ChannelParams,
  ): () => void {
    const key = keyOf(channel, params);
    let entry = this.#channels.get(key);
    if (!entry) {
      entry = { name: channel, params, listeners: new Set() };
      this.#channels.set(key, entry);
      this.#sendSubscribe(entry);
    }
    entry.listeners.add(listener);
    if (onRefused) this.#refusals.set(listener, onRefused);
    this.#connect();

    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.#leave(key, listener);
    };
  }

  /**
   * Sends `type` with `details` and resolves with the details of `<type>:reply`. The server's replies carry no request
   * id, so only one request per type may be in flight. Rejects at once when the socket is not open (never queued),
   * and with `timeout` or `closed` otherwise.
   */
  request<T>(type: string, details: unknown, timeoutMs = 5_000): Promise<T> {
    if (this.#ws?.readyState !== OPEN) return Promise.reject(new Error('not_connected'));
    if (this.#pending.has(type)) return Promise.reject(new Error('busy'));

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(type);
        reject(new Error('timeout'));
      }, timeoutMs);
      this.#pending.set(type, { resolve: resolve as (details: unknown) => void, reject, timer });
      this.#send({ type, details });
    });
  }

  #rejectPending(reason: string) {
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(new Error(reason));
    }
    this.#pending.clear();
  }

  #leave(key: string, listener: Listener) {
    this.#refusals.delete(listener);
    const entry = this.#channels.get(key);
    if (!entry?.listeners.delete(listener) || entry.listeners.size > 0) return;

    this.#channels.delete(key);
    this.#send({
      type: `${entry.name}:unsubscribe`,
      ...(entry.params ? { details: entry.params } : {}),
    });
    if (this.#channels.size === 0) this.#disconnect();
  }

  #sendSubscribe(entry: Channel) {
    this.#send({
      type: `${entry.name}:subscribe`,
      ...(entry.params ? { details: entry.params } : {}),
    });
  }

  /** The listeners for a push or reply on `name` with these details. */
  #listenersFor(name: string, details: unknown): Listener[] {
    return [...this.#channels.values()]
      .filter((entry) => entry.name === name && matches(entry.params, details))
      .flatMap((entry) => [...entry.listeners]);
  }

  #connect() {
    if (this.#ws || this.#retry || this.#signedOut || this.#checking) return;

    const ws = this.deps.createSocket(this.deps.url());
    this.#ws = ws;
    this.#setStatus('connecting');

    ws.onopen = () => {
      this.#setStatus('open');
      this.#reselect = this.#selected !== null || this.#pickedSchedule !== null;
      for (const entry of this.#channels.values()) this.#sendSubscribe(entry);
    };
    ws.onmessage = (event) => {
      if (this.#ws === ws) this.#receive(event.data);
    };
    ws.onclose = (event) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#setStatus('closed');
      this.#rejectPending('closed');
      if (event.code === LOGGED_OUT) return this.#signOut();
      if (this.#channels.size > 0) this.#scheduleReconnect();
    };
  }

  #scheduleReconnect() {
    const delay = BACKOFF_MS[Math.min(this.#attempt, BACKOFF_MS.length - 1)];
    this.#attempt++;
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      this.#connect();
    }, delay);
  }

  #disconnect() {
    clearTimeout(this.#retry);
    this.#retry = undefined;
    const ws = this.#ws;
    this.#ws = null;
    ws?.close(1000);
    this.#setStatus('closed');
    this.#rejectPending('closed');
  }

  #receive(raw: unknown) {
    let message: unknown;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) return;
    const { type, details } = message as { type?: unknown; details?: unknown };
    if (typeof type !== 'string') return;

    if (type === 'system:error:unauthorized') return void this.#recheck();
    // Reset here rather than on open: a server that refuses a valid session must be retried ever more slowly.
    this.#attempt = 0;
    if (type === 'live:scope') {
      const message = details as Partial<LiveScopeMessage> | undefined;
      this.#schedules.value = message?.schedules ?? [];
      this.#scheduleId.value = message?.scheduleId ?? null;
      // A schedule that is no longer Live (or no longer the user's) is no longer a pick.
      if (!this.#schedules.peek().some((s) => s.id === this.#pickedSchedule))
        this.#pickedSchedule = null;
      return this.#setScope(message?.scope ?? null);
    }
    if (type === 'system:error:not_bound') {
      const channel = (details as { channel?: unknown } | undefined)?.channel;
      const text = (message as { message?: unknown }).message;
      if (typeof channel !== 'string') return;
      const parked = [...this.#channels.values()].filter((entry) => entry.name === channel);
      for (const listener of parked.flatMap((entry) => [...entry.listeners])) {
        this.#refusals.get(listener)?.(typeof text === 'string' ? text : 'No live session for you');
      }
      return;
    }

    const requested =
      type.endsWith(':reply') && !type.endsWith(':subscribe:reply')
        ? type.slice(0, -':reply'.length)
        : null;
    const pending = requested === null ? undefined : this.#pending.get(requested);
    if (requested !== null && pending) {
      clearTimeout(pending.timer);
      this.#pending.delete(requested);
      return pending.resolve(details);
    }

    // A channel pushes a fresh snapshot (`update`), one new item (`new`, e.g. a race event), word that its data moved on
    // (`changed`, the Data Explorer's live results), or, when this socket's view changed, the snapshot of its new view
    // (`reset`, shaped like the subscribe reply).
    const match = /^(.+):(subscribe:reply|update|new|changed|reset)$/.exec(type);
    if (!match) return;
    if (match[2] === 'subscribe:reply' && this.#reselect) {
      this.#reselect = false;
      // The schedule first: it picks the session a car pick then applies to.
      if (this.#pickedSchedule !== null)
        this.#send({ type: 'live:schedule', details: { scheduleId: this.#pickedSchedule } });
      if (this.#selected !== null)
        this.#send({ type: 'live:select', details: { carIdx: this.#selected } });
    }
    for (const listener of this.#listenersFor(match[1], details)) listener(details);
  }

  #setScope(scope: LiveScope | null) {
    // A pick names a car of the session it was made in; the server drops it with the session.
    if (scope?.sessionKey !== this.#scope.peek()?.sessionKey) this.#selected = null;
    this.#scope.value = scope;
  }

  async #recheck() {
    this.#checking = true;
    this.#disconnect();
    const session = await this.deps.checkSession().catch((): SessionState => 'unknown');
    this.#checking = false;
    if (session === 'signed-out') return this.#signOut();
    if (this.#channels.size > 0) this.#scheduleReconnect();
  }

  #signOut() {
    this.#signedOut = true;
    this.#disconnect();
    if (!loginFailed(this.deps.search())) this.deps.toLogin();
  }

  #send(message: { type: string; details?: unknown }) {
    if (this.#ws?.readyState === OPEN) this.#ws.send(JSON.stringify(message));
  }

  #setStatus(status: SocketStatus) {
    if (status === this.#status.peek()) return;
    this.#status.value = status;
    for (const listener of this.#statusListeners) listener(status);
  }
}

export const socket = new SocketClient();
