import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { CheckpointStore } from './checkpoint-store.js';
import type { ChangeReason } from './analysis-pipeline.js';
import type { SessionContext } from './session-context.js';
import type { SessionTransition } from './session-tracker.js';
import { ClientFrames } from './telemetry-store.js';

export type SessionChangeListener = (reason: ChangeReason, context: SessionContext) => void;
export type SessionTransitionListener = (t: SessionTransition, context: SessionContext) => void;
type ContextListener = (context: SessionContext) => void;

export interface SessionRegistryDeps {
  /** Builds a context for a session base. */
  create: (base: string) => SessionContext;
  logger: NamespacedLogger;
  /** Where each live session's identity is checkpointed, for `recover`. */
  checkpoints?: Pick<CheckpointStore, 'loadIdentities'>;
  /** The most sessions analysed at once (`pipeline.maxLiveSessions`). */
  maxLive?: number;
  now?: () => number;
}

/** What `/healthz` reports about the sessions (Docs/Specs/concurrent-sessions.md §1). */
export interface SessionStats {
  live: number;
  open: number;
  /** The event loop's 99th-percentile delay since the last report (ms); null before measuring starts. */
  eventLoopP99Ms: number | null;
  contexts: { key: string | null; base: string; handlerMs: number }[];
}

const IDLE_SWEEP_MS = 10_000;
const REPORT_EVERY_MS = 60_000;

/**
 * The live sessions (`app.sessions`, Docs/Specs/concurrent-sessions.md §2): one `SessionContext` each, oldest first, and
 * every client's latest frames. Readers find a session's state here instead of in a single store; the change,
 * transition and accepted-client listeners hear every context.
 */
export class SessionRegistry {
  readonly clients = new ClientFrames();
  readonly #contexts: SessionContext[] = [];
  readonly #changeListeners = new Set<SessionChangeListener>();
  readonly #transitionListeners = new Set<SessionTransitionListener>();
  readonly #acceptedListeners = new Set<ContextListener>();
  readonly #openedListeners = new Set<ContextListener>();
  readonly #closedListeners = new Set<ContextListener>();
  readonly #unwire = new Map<SessionContext, () => void>();
  readonly #now: () => number;
  readonly maxLive: number;
  #idleTimer: ReturnType<typeof setInterval> | undefined;
  #reportTimer: ReturnType<typeof setInterval> | undefined;
  #loopDelay: ReturnType<typeof monitorEventLoopDelay> | undefined;

  constructor(private readonly deps: SessionRegistryDeps) {
    this.#now = deps.now ?? Date.now;
    this.maxLive = deps.maxLive ?? Infinity;
  }

  /** Whether another session may open: the cap counts every open context. */
  get full(): boolean {
    return this.#contexts.length >= this.maxLive;
  }

  /** Opens a context for a base. */
  open(base: string): SessionContext {
    const context = this.deps.create(base);
    this.#contexts.push(context);
    const offChange = context.pipeline.onChange((reason) => this.emit(this.#changeListeners, reason, context));
    const offTransition = context.pipeline.onTransition((t) => {
      this.emit(this.#transitionListeners, t, context);
      // A session that ended without another starting leaves its context with nothing to do.
      if (t.ended && !t.started && context.key === null) this.close(context);
    });
    const offAccepted = context.onAcceptedChange(() => this.tell(this.#acceptedListeners, context));
    this.#unwire.set(context, () => {
      offChange();
      offTransition();
      offAccepted();
    });
    this.tell(this.#openedListeners, context);
    return context;
  }

  /** Closes a context: it is forgotten and stops listening to shared services. */
  close(context: SessionContext): void {
    const i = this.#contexts.indexOf(context);
    if (i < 0) return;
    this.#contexts.splice(i, 1);
    this.#unwire.get(context)?.();
    this.#unwire.delete(context);
    context.close();
    this.tell(this.#closedListeners, context);
  }

  /** The open context for a session base. */
  byBase(base: string): SessionContext | null {
    return this.#contexts.find((c) => c.base === base) ?? null;
  }

  /** The live context whose session key this is. */
  get(sessionKey: string): SessionContext | null {
    return this.#contexts.find((c) => c.key === sessionKey) ?? null;
  }

  /** Contexts with a live session, oldest first. */
  list(): SessionContext[] {
    return this.#contexts.filter((c) => c.key !== null);
  }

  /** Every open context, with or without a session yet. */
  all(): readonly SessionContext[] {
    return this.#contexts;
  }

  /** The context a client drives. */
  ofClient(clientId: string): SessionContext | null {
    return this.#contexts.find((c) => c.drivingClient() === clientId) ?? null;
  }

  /** TEMPORARY until every reader takes a view (Docs/Specs/concurrent-sessions.md §5): the oldest live session. */
  oldest(): SessionContext | null {
    return this.list()[0] ?? null;
  }

  /**
   * Restores every checkpointed session, oldest first and up to the cap, before the stream consumers start. A
   * failure is logged and the server starts clean.
   */
  async recover(): Promise<void> {
    try {
      const identities = (await this.deps.checkpoints?.loadIdentities()) ?? [];
      for (const id of identities) {
        if (this.full || this.byBase(id.base)) continue;
        await this.open(id.base).restore(id);
      }
    } catch (err) {
      this.deps.logger.warn('Session recovery failed; starting clean', { error: String(err) });
    }
  }

  /**
   * Starts the idle sweep (a session with no entry for `idleMs` is ended: its client went away without saying so) and
   * the measurement log.
   */
  start({ idleMs }: { idleMs: number }): void {
    this.stop();
    this.#idleTimer = setInterval(() => this.closeIdle(idleMs), IDLE_SWEEP_MS);
    this.#idleTimer.unref?.();
    this.#loopDelay = monitorEventLoopDelay({ resolution: 20 });
    this.#loopDelay.enable();
    this.#reportTimer = setInterval(() => this.report(), REPORT_EVERY_MS);
    this.#reportTimer.unref?.();
  }

  stop(): void {
    clearInterval(this.#idleTimer);
    clearInterval(this.#reportTimer);
    this.#loopDelay?.disable();
    this.#idleTimer = this.#reportTimer = this.#loopDelay = undefined;
  }

  /** Ends every session that has had no entry for `idleMs`. */
  closeIdle(idleMs: number): void {
    const now = this.#now();
    for (const context of [...this.#contexts]) {
      if (now - context.lastEntryAt <= idleMs) continue;
      this.deps.logger.info('Closing an idle session', { sessionKey: context.key, base: context.base });
      try {
        context.end();
      } catch (err) {
        this.deps.logger.warn('Ending an idle session failed', { base: context.base, error: String(err) });
      }
      // With no session to end there is no transition to close it.
      if (context.key === null) this.close(context);
    }
  }

  stats(): SessionStats {
    const p99 = this.#loopDelay?.percentile(99);
    return {
      live: this.list().length,
      open: this.#contexts.length,
      eventLoopP99Ms: p99 === undefined || Number.isNaN(p99) ? null : Math.round(p99 / 1e4) / 100,
      contexts: this.#contexts.map((c) => ({ key: c.key, base: c.base ?? '', handlerMs: Math.round(c.handlerMs) }))
    };
  }

  private report(): void {
    this.deps.logger.info('Sessions', { ...this.stats() });
    this.#loopDelay?.reset();
  }

  onChange(listener: SessionChangeListener): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  /** Told after a context's session opened or closed, once the membership caught up. */
  onTransition(listener: SessionTransitionListener): () => void {
    this.#transitionListeners.add(listener);
    return () => this.#transitionListeners.delete(listener);
  }

  /** Told when another client starts driving a context. */
  onAcceptedChange(listener: ContextListener): () => void {
    this.#acceptedListeners.add(listener);
    return () => this.#acceptedListeners.delete(listener);
  }

  onOpened(listener: ContextListener): () => void {
    this.#openedListeners.add(listener);
    return () => this.#openedListeners.delete(listener);
  }

  onClosed(listener: ContextListener): () => void {
    this.#closedListeners.add(listener);
    return () => this.#closedListeners.delete(listener);
  }

  private emit<A>(listeners: Set<(a: A, c: SessionContext) => void>, arg: A, context: SessionContext): void {
    for (const listener of listeners) {
      try {
        listener(arg, context);
      } catch (err) {
        this.deps.logger.warn('A session listener failed', { sessionKey: context.key, error: String(err) });
      }
    }
  }

  private tell(listeners: Set<ContextListener>, context: SessionContext): void {
    for (const listener of listeners) {
      try {
        listener(context);
      } catch (err) {
        this.deps.logger.warn('A session listener failed', { sessionKey: context.key, error: String(err) });
      }
    }
  }
}
