import type { LiveFrame, SessionDriver } from '@iracing-engineer/types';
import { LIVE_STALE_MS } from './telemetry-store.js';

interface Client {
  carIdx: number | null;
  /** The client's driver (`player_user_id`), as a driver key. */
  userId: string | null;
  liveAt: number | null;
  onTrack: boolean;
  /** When the client last became a candidate for its car: its driver's claim on the car. */
  claimAt: number | null;
}

/**
 * Which client feeds each car's analysis within one session (Docs/Specs/per-car-analysis.md §1).
 *
 * - A client is a **candidate** for its car while its driver is in it: a live frame at most 2 s old with `IsOnTrack`
 *   not false (the in-car gate).
 * - Becoming a candidate **claims** the car for the client's driver. The newest claim holds the car, unless the session
 *   info's `Drivers` entry changed after it and names another candidate's driver: the session info lags a swap, so it
 *   corrects a claim but never takes the car from a lone candidate.
 * - The **source** is the candidate whose driver holds the car. The **feeder** is the source, else the car's last
 *   feeder while it is still in the car, else any client of the car: a car whose driver has no client keeps getting
 *   its client's lean frames, from which the strategy estimates fuel.
 */
export class CarSources {
  readonly #clients = new Map<string, Client>();
  /** Per car: its `Drivers` entry's driver and when that entry last changed. */
  readonly #drivers = new Map<number, { id: string; at: number }>();
  readonly #feeders = new Map<number, string>();

  /** A client's active session event: its car and its driver. */
  join(
    clientId: string,
    carIdx: number | null | undefined,
    userId: number | null | undefined,
  ): void {
    const client = this.#client(clientId);
    if (carIdx !== null && carIdx !== undefined && carIdx >= 0) client.carIdx = carIdx;
    client.userId = userId ? String(userId) : null;
  }

  leave(clientId: string): void {
    this.#clients.delete(clientId);
    for (const [carIdx, feeder] of this.#feeders)
      if (feeder === clientId) this.#feeders.delete(carIdx);
  }

  has(clientId: string): boolean {
    return this.#clients.has(clientId);
  }

  /** A live frame from a client: its car, and whether its driver is in it. */
  live(clientId: string, frame: Pick<LiveFrame, 'playerCarIdx' | 'isOnTrack'>, now: number): void {
    const client = this.#client(clientId);
    const wasCandidate = this.#candidate(client, now);
    if (frame.playerCarIdx !== null && frame.playerCarIdx >= 0) client.carIdx = frame.playerCarIdx;
    client.liveAt = now;
    client.onTrack = frame.isOnTrack !== false;
    if (!wasCandidate && client.onTrack) client.claimAt = now;
  }

  /** The field client's `Drivers` list; a car's entry changing after a claim can correct it. */
  noteDrivers(drivers: readonly SessionDriver[] | null | undefined, now: number): void {
    for (const d of drivers ?? []) {
      if (d.is_spectator || d.is_pace_car || !d.user_id) continue;
      const id = String(d.user_id);
      if (this.#drivers.get(d.car_idx)?.id !== id) this.#drivers.set(d.car_idx, { id, at: now });
    }
  }

  carOf(clientId: string): number | null {
    return this.#clients.get(clientId)?.carIdx ?? null;
  }

  userOf(clientId: string): string | null {
    return this.#clients.get(clientId)?.userId ?? null;
  }

  /** The session's clients in a car. */
  clientsOf(carIdx: number): string[] {
    return [...this.#clients].filter(([, c]) => c.carIdx === carIdx).map(([id]) => id);
  }

  /** The client whose driver is in the car, from the claims and the session info; null when nobody's is. */
  sourceOf(carIdx: number, now: number): string | null {
    const candidates = [...this.#clients].filter(
      ([, c]) => c.carIdx === carIdx && this.#candidate(c, now),
    );
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0][0];

    const newest = candidates.reduce((a, b) => ((b[1].claimAt ?? 0) > (a[1].claimAt ?? 0) ? b : a));
    const entry = this.#drivers.get(carIdx);
    if (entry && entry.at > (newest[1].claimAt ?? 0)) {
      const named = candidates.find(([, c]) => c.userId === entry.id);
      if (named) return named[0];
    }
    return newest[0];
  }

  /** The source's driver, for the car's occupancy; null when no client's driver is in the car. */
  claimedOccupant(carIdx: number, now: number): string | null {
    const source = this.sourceOf(carIdx, now);
    return source ? (this.#clients.get(source)?.userId ?? null) : null;
  }

  /** The client whose frames the car's analysis takes: the source, else the last feeder, else any client of the car. */
  feederOf(carIdx: number, now: number): string | null {
    const source = this.sourceOf(carIdx, now);
    if (source) {
      this.#feeders.set(carIdx, source);
      return source;
    }
    const last = this.#feeders.get(carIdx);
    if (last && this.#clients.get(last)?.carIdx === carIdx) return last;
    const [any] = this.clientsOf(carIdx);
    if (any) this.#feeders.set(carIdx, any);
    else this.#feeders.delete(carIdx);
    return any ?? null;
  }

  #candidate(c: Client, now: number): boolean {
    return c.onTrack && c.liveAt !== null && now - c.liveAt <= LIVE_STALE_MS;
  }

  #client(clientId: string): Client {
    let c = this.#clients.get(clientId);
    if (!c) {
      c = { carIdx: null, userId: null, liveAt: null, onTrack: false, claimAt: null };
      this.#clients.set(clientId, c);
    }
    return c;
  }
}
