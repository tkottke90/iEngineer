import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import {
  AGENT_EVENT_TYPES,
  type AgentEvent,
  type AgentEventType,
  type AgentWebhook,
  type RaceEvent,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { McpWebhookRow, McpWebhooksDao } from '../dao/mcp-webhooks.dao.js';
import { eventVisible, type View } from '../utils/live-view.utils.js';
import { formatEvent, wants, type EventCars } from './events.js';
import { webhookTarget, type Resolve, type Target } from './webhook-address.js';

const QUEUE_LENGTH = 100;
const TIMEOUT_MS = 5_000;
const RETRY_MS = [1_000, 5_000];
const SYNC_MS = 5_000;
/** How long a user's view is reused, so a burst of events does not ask Redis for each. */
const VIEW_MS = 2_000;
/** How long after its view was last seen a webhook still gets that session's events: the last ones outrun the end. */
const ENDING_MS = 10_000;

export function toAgentWebhook(row: McpWebhookRow): AgentWebhook {
  return {
    url: row.url,
    types: AGENT_EVENT_TYPES.filter((type) => row.types.includes(type)),
    lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
    lastStatus: row.lastStatus,
  };
}

/** `sha256=<hex>` over `<timestamp>.<body>`, which the receiver checks with its secret. */
export const sign = (secret: string, timestamp: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

/** POSTs to the checked address and answers the status. Redirects are not followed. */
export function postTo(
  { url, address, family }: Target,
  headers: Record<string, string>,
  body: string,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) },
        // A new connection each time: a pooled one would skip the address check.
        agent: false,
        lookup: (_host, options, callback) => {
          const all = (options as { all?: boolean }).all;
          (callback as (...args: unknown[]) => void)(
            null,
            all ? [{ address, family }] : address,
            family,
          );
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

export interface WebhookDeps {
  dao: () => McpWebhooksDao;
  /** The user of a token that still works; null otherwise. */
  userOf: (tokenId: number) => Promise<number | null>;
  subscribe: (listener: (event: RaceEvent) => void) => () => void;
  viewOf: (userId: number) => Promise<View | null>;
  isLive: (sessionKey: string) => boolean;
  carsOf: (sessionKey: string) => EventCars;
  allowedHosts: () => readonly string[];
  logger: NamespacedLogger;
  post?: typeof postTo;
  resolve?: Resolve;
  clock?: () => number;
  retryMs?: readonly number[];
  syncMs?: number;
}

interface Hook {
  row: McpWebhookRow;
  /** The session it was last told it is in. */
  sessionKey: string | null;
  queue: string[];
  sending: boolean;
  view?: { at: number; view: View | null };
  seen?: { at: number; view: View };
}

/**
 * Sends each token's webhook the events its user's live view shows (Docs/Specs/mcp-server.md, Webhooks). Deliveries
 * queue per webhook and never hold up the analysis that published the event.
 */
export class AgentWebhooks {
  readonly #hooks = new Map<number, Hook>();
  readonly #clock: () => number;
  #off?: () => void;
  #timer?: ReturnType<typeof setInterval>;
  /** Events and syncs run one after another, so each webhook's queue stays in order. */
  #chain: Promise<void> = Promise.resolve();
  #stopped = false;

  constructor(private readonly deps: WebhookDeps) {
    this.#clock = deps.clock ?? Date.now;
  }

  start(): void {
    this.#off = this.deps.subscribe((event) => this.#then(() => this.#event(event)));
    this.#timer = setInterval(() => void this.sync(), this.deps.syncMs ?? SYNC_MS);
    this.#timer.unref?.();
    void this.sync();
  }

  stop(): void {
    this.#stopped = true;
    this.#off?.();
    clearInterval(this.#timer);
    this.#hooks.clear();
  }

  /** Replaces the token's webhook. The secret is answered here and never again. */
  async set(
    tokenId: number,
    url: string,
    types: readonly AgentEventType[],
  ): Promise<{ webhook: AgentWebhook; secret: string }> {
    await webhookTarget(url, this.deps.allowedHosts(), this.deps.resolve);
    const secret = randomBytes(32).toString('base64url');
    const row = await this.deps.dao().set({ tokenId, url, secret, types: [...new Set(types)] });
    this.#hooks.delete(tokenId);
    void this.sync();
    return { webhook: toAgentWebhook(row), secret };
  }

  async get(tokenId: number): Promise<AgentWebhook | null> {
    const row = await this.deps.dao().find(tokenId);
    return row && toAgentWebhook(row);
  }

  async remove(tokenId: number): Promise<boolean> {
    const removed = await this.deps.dao().delete(tokenId);
    this.forget(tokenId);
    return removed;
  }

  /** Drops what is queued: the token was revoked or its webhook removed. */
  forget(tokenId: number): void {
    this.#hooks.delete(tokenId);
  }

  /** Reloads the webhooks and tells each about a session it gained or lost. */
  sync(): Promise<void> {
    return this.#then(async () => {
      const rows = await this.deps.dao().list();
      for (const tokenId of this.#hooks.keys())
        if (!rows.some((row) => row.tokenId === tokenId)) this.#hooks.delete(tokenId);
      for (const row of rows) {
        const hook = this.#hooks.get(row.tokenId);
        if (hook) hook.row = row;
        else this.#hooks.set(row.tokenId, { row, sessionKey: null, queue: [], sending: false });
      }
      for (const hook of this.#hooks.values()) await this.#viewOf(hook);
    });
  }

  /** Waits for what has been asked so far; for tests. */
  settled(): Promise<void> {
    return this.#chain;
  }

  #then(work: () => Promise<void>): Promise<void> {
    this.#chain = this.#chain.then(async () => {
      if (this.#stopped) return;
      try {
        await work();
      } catch (error) {
        this.deps.logger.warn('Agent webhooks failed', { error: String(error) });
      }
    });
    return this.#chain;
  }

  /**
   * The webhook's view now, queueing `session:started` and `session:ended` as it changes. A session with no next one is
   * ended only by a sync, so that its last events go first.
   */
  async #viewOf(hook: Hook, sessionKey?: string): Promise<View | null> {
    const now = this.#clock();
    // A cached view that is not of the event's session is read again: the session may just have started.
    const cached = hook.view && now - hook.view.at < VIEW_MS ? hook.view : null;
    if (cached && (!sessionKey || cached.view?.sessionKey === sessionKey)) return cached.view;

    const userId = await this.deps.userOf(hook.row.tokenId);
    if (userId === null) {
      hook.queue.length = 0;
      hook.sessionKey = null;
      hook.view = { at: now, view: null };
      return null;
    }
    const view = await this.deps.viewOf(userId);
    hook.view = { at: now, view };

    const last = hook.sessionKey;
    // No view while the session is still open is Redis not answering, or the user removed: not an end.
    if (last && (view ? view.sessionKey !== last : !sessionKey && !this.deps.isLive(last))) {
      this.#queue(hook, lifecycle('session:ended'), last);
      hook.sessionKey = null;
    }
    if (view) hook.seen = { at: now, view };
    if (view && hook.sessionKey !== view.sessionKey) {
      hook.sessionKey = view.sessionKey;
      this.#queue(hook, lifecycle('session:started'), view.sessionKey);
    }
    return view;
  }

  async #event(event: RaceEvent): Promise<void> {
    for (const hook of this.#hooks.values()) {
      if (!wants(hook.row.types, event.type)) continue;
      const view = await this.#viewOf(hook, event.sessionId);
      const last = hook.seen;
      const seen =
        view?.sessionKey === event.sessionId
          ? view
          : !view &&
              last?.view.sessionKey === event.sessionId &&
              this.#clock() - last.at < ENDING_MS
            ? last.view
            : null;
      const cars = this.deps.carsOf(event.sessionId);
      if (!seen || !eventVisible(event, seen, cars.playerCar)) continue;
      this.#queue(hook, formatEvent(event, cars), event.sessionId);
    }
  }

  #queue(hook: Hook, event: AgentEvent, sessionKey: string): void {
    hook.queue.push(JSON.stringify({ id: randomUUID(), sessionKey, ...event }));
    if (hook.queue.length > QUEUE_LENGTH) hook.queue.shift();
    if (!hook.sending) void this.#send(hook);
  }

  async #send(hook: Hook): Promise<void> {
    hook.sending = true;
    const { tokenId, url, secret } = hook.row;
    let body: string | undefined;
    // A replaced or removed webhook is no longer in the map: what it had queued is dropped.
    while (this.#hooks.get(tokenId) === hook && (body = hook.queue.shift()) !== undefined) {
      const status = await this.#deliver(
        url,
        secret,
        body,
        () => this.#hooks.get(tokenId) === hook,
      );
      if (this.#hooks.get(tokenId) !== hook) break;
      await this.deps
        .dao()
        .delivered(tokenId, new Date(this.#clock()), status)
        .catch((error: unknown) =>
          this.deps.logger.warn('Could not record a webhook delivery', { error: String(error) }),
        );
    }
    hook.sending = false;
  }

  async #deliver(
    url: string,
    secret: string,
    body: string,
    wanted: () => boolean,
  ): Promise<string> {
    const retries = this.deps.retryMs ?? RETRY_MS;
    for (let attempt = 0; ; attempt++) {
      let status: string;
      try {
        const target = await webhookTarget(url, this.deps.allowedHosts(), this.deps.resolve);
        const timestamp = String(Math.floor(this.#clock() / 1000));
        const code = await (this.deps.post ?? postTo)(
          target,
          {
            'content-type': 'application/json',
            'user-agent': 'iEngineer-webhook',
            'x-iengineer-timestamp': timestamp,
            'x-iengineer-signature': sign(secret, timestamp, body),
          },
          body,
        );
        if (code >= 200 && code < 300) return 'ok';
        status = `HTTP ${code}`;
      } catch (error) {
        status = error instanceof Error ? error.message : String(error);
      }
      if (attempt >= retries.length || !wanted()) return status.slice(0, 200);
      await new Promise((resolve) => setTimeout(resolve, retries[attempt]).unref?.());
    }
  }
}

const lifecycle = (type: 'session:started' | 'session:ended'): AgentEvent => ({
  type,
  lap: null,
  sessionTime: null,
  carNumber: null,
  driver: null,
  message: type === 'session:started' ? 'Your live session started' : 'Your live session ended',
});
