import type Redis from 'ioredis';
import type { Current } from './occupancy.js';
import type { OpenStint } from './stints.js';

/**
 * Recovery checkpoints, not a source of truth: PostgreSQL keeps the history,
 * Redis only lets a restarted hub carry on the session it was in. Nothing here
 * is on the live path; callers fire and forget.
 */
export interface SessionIdentity {
  base: string;
  sessionNum: number;
  key: string;
  savedAt: number;
}

export interface CarCheckpointEntry {
  occupant: Current | null;
  exit: { at: number; lap: number } | null;
  stint: OpenStint | null;
  lastStintNo: number;
  onPit: boolean;
}

const IDENTITY_KEY = 'hub:session-identity';
const carsKey = (sessionKey: string) => `hub:car-state:${sessionKey}`;
/** A checkpoint older than this is from a session that is long over. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const ENDED_TTL_S = 24 * 60 * 60;

export class CheckpointStore {
  constructor(private readonly redis: Redis) {}

  async saveIdentity(id: Omit<SessionIdentity, 'savedAt'>, now = Date.now()): Promise<void> {
    await this.redis.set(IDENTITY_KEY, JSON.stringify({ ...id, savedAt: now }));
  }

  async loadIdentity(now = Date.now()): Promise<SessionIdentity | null> {
    const raw = await this.redis.get(IDENTITY_KEY);
    const id = parse<SessionIdentity>(raw);
    if (!id || typeof id.base !== 'string' || typeof id.key !== 'string') return null;
    if (typeof id.sessionNum !== 'number' || now - id.savedAt > MAX_AGE_MS) return null;
    return id;
  }

  async clearIdentity(): Promise<void> {
    await this.redis.del(IDENTITY_KEY);
  }

  async saveCars(sessionKey: string, cars: Map<number, CarCheckpointEntry>): Promise<void> {
    if (!cars.size) return;
    const fields: Record<string, string> = {};
    for (const [carIdx, entry] of cars) fields[String(carIdx)] = JSON.stringify(entry);
    await this.redis.hset(carsKey(sessionKey), fields);
  }

  async loadCars(sessionKey: string): Promise<Map<number, CarCheckpointEntry>> {
    const out = new Map<number, CarCheckpointEntry>();
    const all = await this.redis.hgetall(carsKey(sessionKey));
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
    await this.redis.expire(carsKey(sessionKey), ENDED_TTL_S);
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
