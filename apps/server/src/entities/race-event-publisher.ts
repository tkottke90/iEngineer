import type { Redis } from 'ioredis';
import type { EventType, RaceEvent, RaceState as RaceStateSnapshot } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { PersistRecord } from '../types/persist-records.js';

/** Allowlist of event types. Exported for consumers; not enforced, as in the hub (`hero:lap_complete` is not in it). */
export const VALID_EVENT_TYPES: Set<EventType> = new Set([
  'session:phase_change',
  'session:flag_yellow',
  'session:flag_green',
  'session:flag_checkered',
  'session:safety_car_deployed',
  'session:safety_car_cleared',
  'hero:pit_entry',
  'hero:pit_exit',
  'hero:position_change',
  'hero:incident',
  'hero:blue_flag',
  'hero:blue_flag_cleared',
  'hero:fuel_critical',
  'hero:pit_limiter_active',
  'hero:pit_window_open',
  'hero:pace_degradation',
  'hero:status_change',
  'hero:tow',
  'hero:repair_cleared',
  'competitor:pit_entry',
  'competitor:pit_exit',
  'competitor:position_change',
  'competitor:status_change',
  'gap:closing',
  'gap:battle',
  'gap:resolved',
  'gap:pulling_away',
  'source:upgraded',
]);

const RING_LENGTH = 100;
const TTL_S = 7200;

/**
 * Every Redis write the analysis makes: race events (a Pub/Sub publish plus a per-session ring of the last 100) and
 * the race-state snapshot. Ports `publishEvent` (`pipeline/event-bus.ts`) and `writeKvSnapshot`
 * (`state/race-state.ts`) with the same keys and TTLs. Keys start with `keyPrefix` (default `hub`, the hub's keys), so
 * a second server sharing a Redis does not overwrite them.
 */
export class RaceEventPublisher {
  private readonly listeners = new Set<(event: RaceEvent) => void>();

  constructor(
    private readonly redis: Redis,
    private readonly logger: NamespacedLogger,
    private readonly keyPrefix = 'hub',
    /** Keeps every event in PostgreSQL through the persistence queue (Redis keeps only the last 100). */
    private readonly persist?: (record: PersistRecord) => void,
  ) {}

  get channel(): string {
    return `${this.keyPrefix}:events`;
  }

  ringKey(sessionId: string): string {
    return `${this.keyPrefix}:events:ring:${sessionId}`;
  }

  /** Called with each event after it is published (Redis and the history); returns the remover. */
  onPublish(listener: (event: RaceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async publish(event: RaceEvent, sessionId: string, detectedAtMs: number): Promise<void> {
    const emitLatencyMs = Date.now() - detectedAtMs;
    // First, and whatever Redis does: the history must not depend on Redis being up.
    this.persist?.({
      kind: 'race_event',
      sessionKey: sessionId,
      ts: detectedAtMs,
      type: event.type,
      sessionTime: event.sessionTime,
      lap: event.lapNumber,
      lapDistPct: event.lapDistPct,
      carIdx:
        event.carIdx ?? (typeof event.payload.carIdx === 'number' ? event.payload.carIdx : null),
      payload: event.payload,
    });
    const json = JSON.stringify(event);
    const ringKey = this.ringKey(sessionId);

    await Promise.all([
      this.redis.publish(this.channel, json),
      this.redis
        .lpush(ringKey, json)
        .then(() => this.redis.ltrim(ringKey, 0, RING_LENGTH - 1))
        .then(() => this.redis.expire(ringKey, TTL_S)),
    ]);

    this.logger.info('Race event published', {
      type: event.type,
      sessionId,
      sessionTime: event.sessionTime,
      emitLatencyMs,
    });

    // A listener (the browser feed) must not break the analysis that published the event.
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.logger.warn('Race event listener failed', { type: event.type, error: String(error) });
      }
    }
  }

  async writeRaceState(sessionId: string, snapshot: RaceStateSnapshot): Promise<void> {
    const json = JSON.stringify(snapshot);

    await Promise.all([
      this.redis.setex(`${this.keyPrefix}:race-state:${sessionId}`, TTL_S, json),
      this.redis.setex(`${this.keyPrefix}:race-state:latest`, TTL_S, json),
    ]);
  }

  /** The newest events of a session, newest first. */
  async recent(sessionId: string, count: number): Promise<RaceEvent[]> {
    const entries = await this.redis.lrange(this.ringKey(sessionId), 0, count - 1);
    return entries.map((entry) => JSON.parse(entry) as RaceEvent);
  }
}
