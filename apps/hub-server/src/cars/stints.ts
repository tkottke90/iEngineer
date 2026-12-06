import type { StintRecord } from '../persistence/records.js';

interface Open {
  stintNo: number;
  driverId: string | null;
  startedAt: number;
  startLap: number | null;
}

/**
 * A stint is the stretch between pit exits (a pit stop is not necessarily a
 * driver swap). Opens when the car is first seen or leaves pit road; closes
 * when it enters pit road. Both transitions are written, as upserts.
 */
export class StintTracker {
  private readonly open = new Map<number, Open>();
  private readonly lastNo = new Map<number, number>();

  constructor(private readonly sessionKey: string) {}

  current(carIdx: number): { stintNo: number; startedAt: number } | null {
    const o = this.open.get(carIdx);
    return o ? { stintNo: o.stintNo, startedAt: o.startedAt } : null;
  }

  /** First sight of a car. A car sitting on pit road opens its stint at its first exit instead. */
  begin(
    carIdx: number,
    onPitRoad: boolean,
    lap: number,
    now: number,
    driverId: string | null,
  ): StintRecord[] {
    if (onPitRoad || this.open.has(carIdx)) return [];
    return [this.start(carIdx, lap, now, driverId)];
  }

  onPitExit(carIdx: number, lap: number, now: number, driverId: string | null): StintRecord[] {
    if (this.open.has(carIdx)) return [];
    return [this.start(carIdx, lap, now, driverId)];
  }

  onPitEntry(carIdx: number, lap: number, now: number): StintRecord[] {
    const o = this.open.get(carIdx);
    if (!o) return [];
    this.open.delete(carIdx);
    return [this.record(carIdx, o, now, lap, 'pit_entry')];
  }

  /** The occupant of the open stint was placed at its start after the fact. */
  setDriver(carIdx: number, driverId: string | null): StintRecord[] {
    const o = this.open.get(carIdx);
    if (!o || o.driverId === driverId) return [];
    o.driverId = driverId;
    return [this.record(carIdx, o, null, null, null)];
  }

  closeAll(
    now: number,
    laps: (carIdx: number) => number | null,
    reason: 'session_end' | 'closed_on_recovery' = 'session_end',
  ): StintRecord[] {
    const out: StintRecord[] = [];
    for (const [carIdx, o] of this.open) {
      out.push(this.record(carIdx, o, now, laps(carIdx), reason));
    }
    this.open.clear();
    return out;
  }

  private start(carIdx: number, lap: number, now: number, driverId: string | null): StintRecord {
    const stintNo = (this.lastNo.get(carIdx) ?? 0) + 1;
    this.lastNo.set(carIdx, stintNo);
    const o: Open = { stintNo, driverId, startedAt: now, startLap: lap };
    this.open.set(carIdx, o);
    return this.record(carIdx, o, null, null, null);
  }

  private record(
    carIdx: number,
    o: Open,
    endedAt: number | null,
    endLap: number | null,
    closedReason: StintRecord['closedReason'],
  ): StintRecord {
    return {
      kind: 'stint',
      sessionKey: this.sessionKey,
      carIdx,
      stintNo: o.stintNo,
      driverId: o.driverId,
      startedAt: o.startedAt,
      endedAt,
      startLap: o.startLap,
      endLap,
      laps: endLap !== null && o.startLap !== null ? Math.max(0, endLap - o.startLap) : null,
      closedReason,
    };
  }
}
