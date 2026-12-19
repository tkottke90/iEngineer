import type { SessionDriver } from '@iracing-engineer/types';
import type { OccupancyRecord } from '../types/persist-records.js';

export interface Occupant {
  id: string;
  name: string | null;
}

/** Stable identity of a driver: the iRacing customer id, else the display name. */
export function driverKey(d: Pick<SessionDriver, 'user_id' | 'user_name'>): string {
  return d.user_id ? String(d.user_id) : `name:${d.user_name}`;
}

export interface Current extends Occupant {
  startedAt: number;
  midStint: boolean;
}

/**
 * Who is in each car, as a timeline. The session YAML lists one driver per
 * car and lags a swap, so a change is placed by where the car was when it was
 * noticed (a pit-road change takes effect at that pit exit; an on-track change
 * within `windowLaps` of the exit is back-dated to it; a later one is
 * `mid_stint`).
 */
export class OccupancyTracker {
  private readonly current = new Map<number, Current>();
  private readonly pending = new Map<number, Occupant>();
  private readonly lastExit = new Map<number, { at: number; lap: number }>();

  constructor(
    private readonly sessionKey: string,
    private readonly windowLaps = 1,
  ) {}

  snapshot(carIdx: number): { occupant: Current; exit: { at: number; lap: number } | null } | null {
    const c = this.current.get(carIdx);
    return c ? { occupant: { ...c }, exit: this.lastExit.get(carIdx) ?? null } : null;
  }

  restore(carIdx: number, occupant: Current, exit: { at: number; lap: number } | null): void {
    this.current.set(carIdx, { ...occupant });
    if (exit) this.lastExit.set(carIdx, exit);
  }

  occupant(carIdx: number): Occupant | null {
    const c = this.current.get(carIdx);
    return c ? { id: c.id, name: c.name } : null;
  }

  /** The car left pit road. Applies a swap noticed while it was on pit road. */
  onPitExit(carIdx: number, now: number, lap: number): OccupancyRecord[] {
    this.lastExit.set(carIdx, { at: now, lap });
    const next = this.pending.get(carIdx);
    this.pending.delete(carIdx);
    return next ? this.commit(carIdx, next, now, false) : [];
  }

  /**
   * Compare the observed occupant with the recorded one.
   * `swapped` is true when this call placed a new occupant at an earlier pit exit
   * (the open stint then belongs to the new driver).
   */
  observe(
    carIdx: number,
    observed: Occupant | null,
    ctx: { onPitRoad: boolean; lap: number; now: number },
  ): { records: OccupancyRecord[]; backdatedToExit: boolean } {
    if (!observed) return { records: [], backdatedToExit: false };
    const cur = this.current.get(carIdx);
    if (!cur) {
      return { records: this.commit(carIdx, observed, ctx.now, false), backdatedToExit: false };
    }
    if (cur.id === observed.id) {
      this.pending.delete(carIdx);
      return { records: [], backdatedToExit: false };
    }
    if (ctx.onPitRoad) {
      this.pending.set(carIdx, observed);
      return { records: [], backdatedToExit: false };
    }
    const exit = this.lastExit.get(carIdx);
    if (exit && ctx.lap - exit.lap <= this.windowLaps) {
      return { records: this.commit(carIdx, observed, exit.at, false), backdatedToExit: true };
    }
    return { records: this.commit(carIdx, observed, ctx.now, true), backdatedToExit: false };
  }

  /** Close every open occupancy (session end). */
  closeAll(now: number): OccupancyRecord[] {
    const out: OccupancyRecord[] = [];
    for (const [carIdx, c] of this.current) out.push(this.record(carIdx, c, now));
    this.current.clear();
    this.pending.clear();
    return out;
  }

  private commit(carIdx: number, next: Occupant, at: number, midStint: boolean): OccupancyRecord[] {
    const out: OccupancyRecord[] = [];
    const prev = this.current.get(carIdx);
    if (prev) out.push(this.record(carIdx, prev, Math.max(at, prev.startedAt)));
    const opened: Current = { ...next, startedAt: Math.max(at, prev?.startedAt ?? at), midStint };
    this.current.set(carIdx, opened);
    out.push(this.record(carIdx, opened, null));
    return out;
  }

  private record(carIdx: number, c: Current, endedAt: number | null): OccupancyRecord {
    return {
      kind: 'occupancy',
      sessionKey: this.sessionKey,
      carIdx,
      driverId: c.id,
      driverName: c.name,
      startedAt: c.startedAt,
      endedAt,
      midStint: c.midStint,
    };
  }
}
