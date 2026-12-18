import type { Redis } from 'ioredis';
import type { NamespacedLogger } from '@tkottke90/logger';
import { z } from 'zod';
import { jsonCodec } from '../utils/zod.utils.js';
import type { Current } from './occupancy.js';
import type { OpenStint } from './stints.js';

/**
 * Recovery checkpoints, not a source of truth: PostgreSQL keeps the history,
 * Redis only lets a restarted hub carry on the session it was in. Nothing here
 * is on the live path; callers fire and forget.
 */
// The tracker always builds key as base:sessionNum and restores the three separately, so they must agree.
const SessionIdentitySchema = z
  .object({
    base: z.string().min(1),
    sessionNum: z.number().int().nonnegative(),
    key: z.string().min(1),
    /** The client that drove the session, so its frames reach the restored context. */
    clientId: z.string().min(1).nullable(),
    savedAt: z.number().finite(),
  })
  .refine((id) => id.key === `${id.base}:${id.sessionNum}`, {
    message: 'key is not base:sessionNum',
  });

const IdentityCodec = jsonCodec(SessionIdentitySchema);

export type SessionIdentity = z.infer<typeof SessionIdentitySchema>;

export interface CarCheckpointEntry {
  occupant: Current | null;
  exit: { at: number; lap: number } | null;
  stint: OpenStint | null;
  lastStintNo: number;
  onPit: boolean;
}

/** A checkpoint older than this is from a session that is long over. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** A checkpoint saved further ahead than this is broken, not fresh; within it, clocks merely disagree. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const ENDED_TTL_S = 24 * 60 * 60;

export class CheckpointStore {
  /** One identity per live session base (Docs/Specs/concurrent-sessions.md §4). */
  private readonly identitiesKey: string;

  constructor(
    private readonly redis: Redis,
    private readonly keyPrefix = 'hub',
    private readonly logger?: NamespacedLogger,
  ) {
    this.identitiesKey = `${keyPrefix}:session-identities`;
  }

  private carsKey(sessionKey: string): string {
    return `${this.keyPrefix}:car-state:${sessionKey}`;
  }

  async saveIdentity(id: Omit<SessionIdentity, 'savedAt'>, now = Date.now()): Promise<void> {
    await this.redis.hset(this.identitiesKey, {
      [id.base]: JSON.stringify({ ...id, savedAt: now }),
    });
  }

  /** Every saved identity, oldest first, leaving out one that is malformed, over a day old, or from the future. */
  async loadIdentities(now = Date.now()): Promise<SessionIdentity[]> {
    const all = await this.redis.hgetall(this.identitiesKey);
    return Object.entries(all ?? {})
      .map(([base, raw]) => this.validIdentity(base, raw, now))
      .filter((id): id is SessionIdentity => id !== null)
      .sort((a, b) => a.savedAt - b.savedAt);
  }

  private validIdentity(base: string, raw: string, now: number): SessionIdentity | null {
    const parsed = IdentityCodec.safeParse(raw);
    if (!parsed.success) {
      this.logger?.debug('Ignoring session checkpoint', {
        reason: 'invalid',
        issues: parsed.error.issues.map((i) => i.message),
      });
      return null;
    }

    const id = parsed.data;
    if (id.base !== base) {
      this.logger?.debug('Ignoring session checkpoint', { reason: 'base_mismatch', base });
      return null;
    }
    const ageMs = now - id.savedAt;
    const reason =
      ageMs > MAX_AGE_MS ? 'too_old' : ageMs < -FUTURE_TOLERANCE_MS ? 'in_future' : null;
    if (reason) {
      this.logger?.debug('Ignoring session checkpoint', { reason, savedAt: id.savedAt, ageMs });
      return null;
    }
    return id;
  }

  async clearIdentity(base: string): Promise<void> {
    await this.redis.hdel(this.identitiesKey, base);
  }

  async saveCars(sessionKey: string, cars: Map<number, CarCheckpointEntry>): Promise<void> {
    if (!cars.size) return;
    const fields: Record<string, string> = {};
    for (const [carIdx, entry] of cars) fields[String(carIdx)] = JSON.stringify(entry);
    await this.redis.hset(this.carsKey(sessionKey), fields);
  }

  async loadCars(sessionKey: string): Promise<Map<number, CarCheckpointEntry>> {
    const out = new Map<number, CarCheckpointEntry>();
    const all = await this.redis.hgetall(this.carsKey(sessionKey));
    for (const [field, raw] of Object.entries(all ?? {})) {
      const carIdx = Number(field);
      const entry = parse<CarCheckpointEntry>(raw);
      if (Number.isInteger(carIdx) && entry && typeof entry.onPit === 'boolean') {
        out.set(carIdx, entry);
      }
    }
    return out;
  }

  /** The session is over: keep its car state a day for inspection, then let it go. */
  async expireCars(sessionKey: string): Promise<void> {
    await this.redis.expire(this.carsKey(sessionKey), ENDED_TTL_S);
  }
}

function parse<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as T) : null;
  } catch {
    return null;
  }
}
