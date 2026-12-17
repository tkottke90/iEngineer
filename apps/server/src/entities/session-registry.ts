import type { NamespacedLogger } from '@tkottke90/logger';
import type { ChangeReason } from './analysis-pipeline.js';
import type { SessionContext } from './session-context.js';
import type { SessionTransition } from './session-tracker.js';
import { ClientFrames } from './telemetry-store.js';

export type SessionChangeListener = (reason: ChangeReason, context: SessionContext) => void;
export type SessionTransitionListener = (t: SessionTransition, context: SessionContext) => void;
type ContextListener = (context: SessionContext) => void;

export interface SessionRegistryDeps {
  /** Builds a context for a session base (null: the one context that takes every client). */
  create: (base: string | null) => SessionContext;
  logger: NamespacedLogger;
}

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

  constructor(private readonly deps: SessionRegistryDeps) {}

  /** Opens a context for a base. */
  open(base: string | null): SessionContext {
    const context = this.deps.create(base);
    this.#contexts.push(context);
    const offChange = context.pipeline.onChange((reason) => this.emit(this.#changeListeners, reason, context));
    const offTransition = context.pipeline.onTransition((t) => this.emit(this.#transitionListeners, t, context));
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

  /** TEMPORARY until every reader takes a view (Docs/Specs/concurrent-sessions.md §5): the oldest open context. */
  oldest(): SessionContext | null {
    return this.#contexts[0] ?? null;
  }

  /** Restores each context's session from its checkpoint, before the stream consumers start. */
  async recover(): Promise<void> {
    for (const context of this.#contexts) await context.pipeline.recover();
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
