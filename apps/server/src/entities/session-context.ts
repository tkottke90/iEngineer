import type { ConnectionEvent, LiveFrame, SessionEvent, SessionFrame } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import { AnalysisPipeline, type AnalysisPipelineDeps } from './analysis-pipeline.js';
import type { SessionIdentity } from './checkpoint-store.js';
import { RaceState } from './race-state.js';
import { TelemetryStore } from './telemetry-store.js';
import { playerCarOf } from '../utils/live-view.utils.js';

/** A driving client silent for this long gives way to the next client of its session that sends. */
export const CLIENT_STALE_MS = 5_000;

export type SessionContextDeps = Omit<AnalysisPipelineDeps, 'telemetry' | 'race' | 'drivingClient' | 'base'> & {
  /** The session base this context serves (`SessionRouter`); null derives it from each event (no router in front). */
  base: string | null;
  logger: NamespacedLogger;
  now?: () => number;
};

/**
 * One live session's state (Docs/Specs/concurrent-sessions.md §1): its own telemetry store, race state and analysis,
 * and the client that drives it. In go decoded entries; out come snapshots, race events, persistence records and
 * checkpoints. A context touches no globals and no other context.
 *
 * Within a session, the first client to send drives it until it is silent for `CLIENT_STALE_MS`; every other client of
 * the session is only recorded (by the router) until per-car analysis exists.
 */
export class SessionContext {
  readonly telemetry = new TelemetryStore();
  readonly race = new RaceState();
  readonly pipeline: AnalysisPipeline;
  readonly base: string | null;
  readonly openedAt: number;
  lastEntryAt: number;
  /** Time spent handling this session's entries (ms), for the measurement log and `/api/health`. */
  handlerMs = 0;
  /** Consecutive entries whose handling failed; the router quarantines the context past a limit. */
  failures = 0;
  #driving: { id: string; lastSeen: number } | null = null;
  readonly #acceptedListeners = new Set<() => void>();
  readonly #now: () => number;
  readonly #logger: NamespacedLogger;

  constructor(deps: SessionContextDeps) {
    this.#now = deps.now ?? Date.now;
    this.#logger = deps.logger;
    this.base = deps.base;
    this.openedAt = this.#now();
    this.lastEntryAt = this.openedAt;
    this.pipeline = new AnalysisPipeline({
      ...deps,
      telemetry: this.telemetry,
      race: this.race,
      base: deps.base,
      drivingClient: () => this.drivingClient()
    });
  }

  /** The session key, or null between sessions. */
  get key(): string | null {
    return this.telemetry.sessionKey;
  }

  /** The car with car data: the driving client's player car. */
  playerCar(): number | null {
    return playerCarOf(this.telemetry.sessionInfo, this.race.getSnapshot());
  }

  /** The client that drives the session, if any has sent. */
  drivingClient(): string | null {
    return this.#driving?.id ?? null;
  }

  /** Told when another client starts driving the session: the player car may have changed. Returns the remover. */
  onAcceptedChange(listener: () => void): () => void {
    this.#acceptedListeners.add(listener);
    return () => this.#acceptedListeners.delete(listener);
  }

  /** Whether this client's entry drives the session: the first client to send, until it is silent too long. */
  accept(clientId: string, now = this.#now()): boolean {
    const current = this.#driving;
    if (current && current.id !== clientId && now - current.lastSeen <= CLIENT_STALE_MS) return false;

    this.#driving = { id: clientId, lastSeen: now };
    if (current?.id !== clientId) this.acceptedChanged(clientId);
    return true;
  }

  async live(frame: LiveFrame, receivedAt: number): Promise<void> {
    this.lastEntryAt = receivedAt;
    this.telemetry.setLive(frame, receivedAt);
    await this.pipeline.onLive(frame);
  }

  async session(frame: SessionFrame, receivedAt: number): Promise<void> {
    this.lastEntryAt = receivedAt;
    this.telemetry.setSessionFrame(frame, receivedAt);
    await this.pipeline.onSession(frame);
  }

  async sessionEvent(event: SessionEvent, receivedAt: number): Promise<void> {
    this.lastEntryAt = receivedAt;
    this.telemetry.setSessionInfo(event.active ? event : null);
    if (event.active) this.telemetry.setConnection(true, receivedAt);
    await this.pipeline.onSessionEvent(event);
  }

  async connectionEvent(event: ConnectionEvent, receivedAt: number): Promise<void> {
    this.lastEntryAt = receivedAt;
    const connected = event.status === 'Connected';
    this.telemetry.setConnection(connected, event.ts);
    if (!connected) this.telemetry.setSessionInfo(null);
    await this.pipeline.onConnection(event);
  }

  /** Carries on a session from its checkpoint: its key, cars and driving client. */
  async restore(id: SessionIdentity): Promise<void> {
    if (id.clientId) this.#driving = { id: id.clientId, lastSeen: this.#now() };
    await this.pipeline.restore(id);
  }

  /** Ends the session (recorded as ended); the registry then closes the context. */
  end(): void {
    this.pipeline.end();
  }

  /** The context is closing: it stops listening to shared services. */
  close(): void {
    this.pipeline.dispose();
    this.#acceptedListeners.clear();
  }

  private acceptedChanged(clientId: string): void {
    for (const listener of this.#acceptedListeners) {
      try {
        listener();
      } catch (err) {
        this.#logger.warn('An accepted-client listener failed', { clientId, error: String(err) });
      }
    }
  }
}
