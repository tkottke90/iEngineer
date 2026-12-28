import type {
  ConnectionEvent,
  LiveFrame,
  SessionEvent,
  SessionFrame,
} from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import {
  AnalysisPipeline,
  type AnalysisPipelineDeps,
  type EntryRole,
} from './analysis-pipeline.js';
import type { CarAnalysis } from './car-analysis.js';
import { CarSources } from './car-sources.js';
import type { SessionIdentity } from './checkpoint-store.js';
import { RaceState } from './race-state.js';
import { TelemetryStore } from './telemetry-store.js';
import { playerCarOf } from '../utils/live-view.utils.js';

/** A car's own telemetry, shaped as the session's store for the dashboard and overlay builders. */
export type CarTelemetry = Pick<
  TelemetryStore,
  | 'live'
  | 'liveReceivedAt'
  | 'session'
  | 'sessionReceivedAt'
  | 'sessionInfo'
  | 'sessionKey'
  | 'iracingConnected'
>;

/** A field client silent for this long gives way to the next client of its session that sends. */
export const CLIENT_STALE_MS = 5_000;

/** irsdk_Skies, by code. */
const SKIES = ['Clear', 'Partly cloudy', 'Mostly cloudy', 'Overcast'];

export type SessionContextDeps = Omit<
  AnalysisPipelineDeps,
  'telemetry' | 'race' | 'fieldClient' | 'claimedOccupant' | 'base'
> & {
  /** The session base this context serves (`SessionRouter`); null derives it from each event (no router in front). */
  base: string | null;
  logger: NamespacedLogger;
  now?: () => number;
};

/**
 * One live session's state (Docs/Specs/concurrent-sessions.md §1, Docs/Specs/per-car-analysis.md §1): its own
 * telemetry store, race state and analysis, and the clients in it. In go decoded entries; out come snapshots, race
 * events, persistence records and checkpoints. A context touches no globals and no other context.
 *
 * - The **field client** (the first client to send, until it is silent for `CLIENT_STALE_MS` or leaves) drives the
 *   field, the session's identity and its store. Other clients' field data is ignored.
 * - Every client feeds the analysis of its own car while `CarSources` makes it that car's feeder.
 * - A client leaving (inactive, disconnect, another base) leaves the session; only the last one ends it.
 */
export class SessionContext {
  readonly telemetry = new TelemetryStore();
  readonly race = new RaceState();
  readonly sources = new CarSources();
  readonly pipeline: AnalysisPipeline;
  readonly base: string | null;
  readonly openedAt: number;
  lastEntryAt: number;
  /** Time spent handling this session's entries (ms), for the measurement log and `/api/health`. */
  handlerMs = 0;
  /** Consecutive entries whose handling failed; the router quarantines the context past a limit. */
  failures = 0;
  #field: { id: string; lastSeen: number } | null = null;
  /** The field client left: the next client to send takes over with its session event. */
  #handOver = false;
  /** The session's clients and their latest active session event (null: joined by its frames). */
  readonly #clients = new Map<string, SessionEvent | null>();
  /** Clients that left; only an active session event brings one back. */
  readonly #left = new Set<string>();
  /** The client each car's analysis was last fed by, to hand it a new feeder's session event. */
  readonly #feeders = new Map<number, string>();
  readonly #fieldListeners = new Set<() => void>();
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
      fieldClient: () => this.fieldClient(),
      claimedOccupant: (carIdx, now) => this.sources.claimedOccupant(carIdx, now),
    });
  }

  /** The session key, or null between sessions. */
  get key(): string | null {
    return this.telemetry.sessionKey;
  }

  /** The field client's player car: the snapshot's hero, and an admin's default car. */
  playerCar(): number | null {
    return playerCarOf(this.telemetry.sessionInfo, this.race.getSnapshot());
  }

  /** The player car's analysis, or null before a client fed it. */
  playerAnalysis(): CarAnalysis | null {
    return this.pipeline.analysisOf(this.playerCar());
  }

  /**
   * An analysed car's own telemetry (its feeding client's frames and session event) in the session's store's shape,
   * so a view of that car reads its car data; null for a car without analysis.
   */
  carTelemetry(carIdx: number | null): CarTelemetry | null {
    const analysis = this.pipeline.analysisOf(carIdx);
    if (!analysis || carIdx === null) return null;
    const frames = analysis.frames();
    const info = this.telemetry.sessionInfo;
    return {
      ...frames,
      // Before its client's session event arrives, the car's view still names it as its own.
      sessionInfo: frames.sessionInfo ?? (info ? { ...info, player_car_idx: carIdx } : null),
      sessionKey: this.telemetry.sessionKey,
      iracingConnected: this.telemetry.iracingConnected,
    };
  }

  /** The client whose field data the session follows, if any has sent. */
  fieldClient(): string | null {
    return this.#field?.id ?? null;
  }

  /** The session's clients. */
  clients(): string[] {
    return [...this.#clients.keys()];
  }

  /** Told when another client becomes the field client: the player car may have changed. Returns the remover. */
  onFieldClientChange(listener: () => void): () => void {
    this.#fieldListeners.add(listener);
    return () => this.#fieldListeners.delete(listener);
  }

  async live(clientId: string, frame: LiveFrame, receivedAt: number): Promise<void> {
    if (!this.#join(clientId, null, frame.playerCarIdx)) return;
    this.lastEntryAt = receivedAt;
    this.sources.live(clientId, frame, receivedAt);
    const field = await this.#takeField(clientId, receivedAt, true);
    if (field) {
      this.telemetry.setLive(frame, receivedAt);
      this.#setWeather(frame);
    }
    await this.pipeline.onLive(frame, receivedAt, this.#role(clientId, field, receivedAt));
  }

  /** A frame without the whole reading (an older replay, a lean source) keeps the last one. */
  #setWeather({ airTemp, relativeHumidity, windVel, skies }: LiveFrame): void {
    const session = this.race.getSnapshot().session;
    if (!session || airTemp == null || relativeHumidity == null || windVel == null) return;
    this.race.setSession({
      ...session,
      weather: {
        tempCelsius: airTemp,
        humidity: relativeHumidity,
        windSpeedMs: windVel,
        skies: skies == null ? '' : (SKIES[skies] ?? ''),
      },
    });
  }

  async session(clientId: string, frame: SessionFrame, receivedAt: number): Promise<void> {
    if (!this.#join(clientId, null, null)) return;
    this.lastEntryAt = receivedAt;
    const field = await this.#takeField(clientId, receivedAt, true);
    if (field) this.telemetry.setSessionFrame(frame, receivedAt);
    await this.pipeline.onSession(frame, receivedAt, this.#role(clientId, field, receivedAt));
  }

  async sessionEvent(clientId: string, event: SessionEvent, receivedAt: number): Promise<void> {
    if (!event.active) return this.#leave(clientId, () => this.#fieldEvent(event, receivedAt));
    this.lastEntryAt = receivedAt;
    this.#left.delete(clientId);
    this.#join(clientId, event, event.player_car_idx);
    this.sources.join(clientId, event.player_car_idx, event.player_user_id);
    if (await this.#takeField(clientId, receivedAt, false))
      await this.#fieldEvent(event, receivedAt);
    const carIdx = this.sources.carOf(clientId);
    if (carIdx !== null && this.sources.feederOf(carIdx, receivedAt) === clientId) {
      this.#feeders.set(carIdx, clientId);
      this.pipeline.onCarEvent(carIdx, event);
    }
  }

  async connectionEvent(
    clientId: string,
    event: ConnectionEvent,
    receivedAt: number,
  ): Promise<void> {
    if (event.status !== 'Connected') {
      return this.#leave(clientId, async () => {
        this.telemetry.setConnection(false, event.ts);
        this.telemetry.setSessionInfo(null);
        await this.pipeline.onConnection(event);
      });
    }
    if (!this.#clients.has(clientId)) return;
    this.lastEntryAt = receivedAt;
    if (await this.#takeField(clientId, receivedAt, true)) {
      this.telemetry.setConnection(true, event.ts);
      await this.pipeline.onConnection(event);
    }
  }

  /** A client moved to another session: it leaves this one, which ends when it was the last. */
  async leave(clientId: string): Promise<void> {
    await this.#leave(clientId, async () => this.pipeline.end());
  }

  /** Carries on a session from its checkpoint: its key, cars and field client. */
  async restore(id: SessionIdentity): Promise<void> {
    if (id.clientId) this.#field = { id: id.clientId, lastSeen: this.#now() };
    await this.pipeline.restore(id);
  }

  /** Ends the session (recorded as ended); the registry then closes the context. */
  end(): void {
    this.pipeline.end();
  }

  /** The context is closing: it stops listening to shared services. */
  close(): void {
    this.pipeline.dispose();
    this.#fieldListeners.clear();
  }

  /**
   * Whether this client's entry is the field client's. The first client to send is, until it is silent too long or
   * leaves; the next client to send then takes over, and (`replay`) its last session event becomes the session's.
   */
  async #takeField(clientId: string, now: number, replay: boolean): Promise<boolean> {
    const current = this.#field;
    if (current && current.id !== clientId && now - current.lastSeen <= CLIENT_STALE_MS)
      return false;
    this.#field = { id: clientId, lastSeen: now };
    if (current?.id === clientId) return true;

    const handOver = current !== null || this.#handOver;
    this.#handOver = false;
    const event = this.#clients.get(clientId);
    if (handOver && replay && event?.active) await this.#fieldEvent(event, now);
    for (const listener of this.#fieldListeners) {
      try {
        listener();
      } catch (err) {
        this.#logger.warn('A field-client listener failed', { clientId, error: String(err) });
      }
    }
    return true;
  }

  /** The field client's session event: the session's identity, store and drivers. */
  async #fieldEvent(event: SessionEvent, receivedAt: number): Promise<void> {
    this.telemetry.setSessionInfo(event.active ? event : null);
    if (event.active) {
      this.telemetry.setConnection(true, receivedAt);
      this.sources.noteDrivers(event.drivers, receivedAt);
    }
    await this.pipeline.onSessionEvent(event);
  }

  /** A client joins with its session event, or with its first frame; one that left needs a session event. */
  #join(clientId: string, event: SessionEvent | null, carIdx: number | null | undefined): boolean {
    if (this.#left.has(clientId)) return false;
    if (event || !this.#clients.has(clientId)) this.#clients.set(clientId, event ?? null);
    if (!event && !this.sources.has(clientId)) this.sources.join(clientId, carIdx, null);
    return true;
  }

  /**
   * A client leaves. The last client's goodbye ends the session as it always did; with others still in it, the field
   * client's leaving lets the next client to send take over.
   */
  async #leave(clientId: string, lastGoodbye: () => Promise<void>): Promise<void> {
    if (!this.#clients.has(clientId) && this.#clients.size > 0) return;
    this.#clients.delete(clientId);
    this.#left.add(clientId);
    this.sources.leave(clientId);
    for (const [carIdx, feeder] of this.#feeders)
      if (feeder === clientId) this.#feeders.delete(carIdx);
    if (this.#clients.size > 0) {
      if (this.#field?.id === clientId) {
        this.#field = null;
        this.#handOver = true;
      }
      return;
    }
    await lastGoodbye();
  }

  /** What a client's entry does: drive the field, feed its car, and whose its incident counters are. */
  #role(clientId: string, field: boolean, now: number): EntryRole {
    const carIdx = this.sources.carOf(clientId);
    let feeds: number | null = null;
    if (carIdx !== null && this.sources.feederOf(carIdx, now) === clientId) {
      feeds = carIdx;
      if (this.#feeders.get(carIdx) !== clientId) {
        this.#feeders.set(carIdx, clientId);
        const event = this.#clients.get(clientId);
        if (event?.active) this.pipeline.onCarEvent(carIdx, event);
      }
    }
    return {
      clientId,
      field,
      carIdx: feeds,
      incidents: {
        playerId: this.sources.userOf(clientId),
        teamShare: carIdx === null || this.sources.clientsOf(carIdx).length <= 1,
      },
    };
  }
}
