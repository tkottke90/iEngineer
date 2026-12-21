import type { LiveFrame, SessionDriver, SessionEvent, SessionFrame } from '@iracing-engineer/types';
import * as raceState from '../state/race-state.js';
import type { PersistRecord } from '../persistence/records.js';
import { driverKey, OccupancyTracker, type Occupant } from './occupancy.js';
import { StintTracker } from './stints.js';
import { CarLapTracker } from './lap-tracker.js';
import { IncidentTracker } from './incidents.js';
import type { CarCheckpointEntry } from './checkpoint.js';

/** A live frame older than this no longer says the player is in the car. */
const MAX_LIVE_AGE_MS = 2_000;

export interface CarTrackerOptions {
  persist: (record: PersistRecord) => void;
  /** Seconds between per-car samples. 0 or less turns the series off. */
  sampleIntervalS: number;
  /** Laps after a pit exit in which a driver change is still placed at that exit. */
  windowLaps?: number;
}

interface Session {
  key: string;
  occupancy: OccupancyTracker;
  stints: StintTracker;
  laps: CarLapTracker;
  incidents: IncidentTracker;
  seen: Set<number>;
  /** Cars restored from a checkpoint, reconciled on their first fresh frame. */
  restored: Map<number, CarCheckpointEntry>;
  lastOnPit: Map<number, boolean>;
  /** What `session_car` last carried per car, so repeated session events write nothing. */
  carSignature: Map<number, string>;
  dirty: boolean;
  lastSampleAt: number | null;
  /** Waiting for the recorded stint numbers before any per-car work (`seed`). */
  seeding: boolean;
}

/**
 * Driver, stint, lap, pit-stop and incident tracking for every car, from the
 * 15 Hz session stream and the session YAML. The 60 Hz path only updates the
 * player's incident counters; per-car work runs on session frames.
 *
 * The player's car is recorded here too, with iRacing's own lap times and no
 * fuel or service data. `HubPipeline` merges those records with the richer
 * ones `StrategyEngine` writes while the player is in the car, and keeps this
 * tracker's when the player was away (see `HubPipeline.persistCarRecord`).
 */
export class CarTracker {
  private s: Session | null = null;
  private drivers = new Map<number, SessionDriver>();
  private playerCarIdx: number | null = null;
  private playerUserId: number | null = null;
  private inCar = true;

  constructor(private readonly opts: CarTrackerOptions) {}

  /**
   * Opens a session. With `seeding`, per-car work waits for `seed`: the session key may have been recorded before
   * (a reconnect), and its stints must number on from the recorded ones.
   */
  start(sessionKey: string, { seeding = false }: { seeding?: boolean } = {}): void {
    const w = this.opts.windowLaps ?? 1;
    this.s = {
      key: sessionKey,
      occupancy: new OccupancyTracker(sessionKey, w),
      stints: new StintTracker(sessionKey),
      laps: new CarLapTracker(sessionKey, w),
      incidents: new IncidentTracker(sessionKey),
      seen: new Set(),
      restored: new Map(),
      lastOnPit: new Map(),
      carSignature: new Map(),
      dirty: false,
      lastSampleAt: null,
      seeding,
    };
    // A session can start after its YAML was applied (recovery, a new sub-session).
    this.persistCars();
  }

  /** The largest stint number recorded per car for this session; ends the wait `start` began. */
  seed(sessionKey: string, lastNos: ReadonlyMap<number, number>): void {
    const s = this.s;
    if (!s || s.key !== sessionKey) return;
    for (const [carIdx, lastNo] of lastNos) s.stints.seed(carIdx, lastNo);
    s.seeding = false;
  }

  /** True once if occupancy or stints changed since the last call. */
  takeDirty(): boolean {
    const d = this.s?.dirty ?? false;
    if (this.s) this.s.dirty = false;
    return d;
  }

  checkpoint(): Map<number, CarCheckpointEntry> {
    const out = new Map<number, CarCheckpointEntry>();
    const s = this.s;
    if (!s) return out;
    for (const carIdx of s.seen) {
      const occ = s.occupancy.snapshot(carIdx);
      const st = s.stints.snapshot(carIdx);
      out.set(carIdx, {
        occupant: occ?.occupant ?? null,
        exit: occ?.exit ?? null,
        stint: st.open,
        lastStintNo: st.lastNo,
        onPit: s.lastOnPit.get(carIdx) ?? false,
      });
    }
    return out;
  }

  /**
   * Resume after a hub restart. Occupants and open stints carry over; laps
   * completed while the hub was down are not recovered, and a stint whose pit
   * edge was missed is closed as `closed_on_recovery` on the car's first frame.
   */
  restore(cars: Map<number, CarCheckpointEntry>): void {
    const s = this.s;
    if (!s) return;
    for (const [carIdx, e] of cars) {
      if (e.occupant) s.occupancy.restore(carIdx, e.occupant, e.exit);
      s.stints.restore(carIdx, e.stint, e.lastStintNo);
      s.restored.set(carIdx, e);
    }
  }

  /** Write out everything still open, then forget the session. */
  end(now = Date.now()): void {
    const s = this.s;
    if (!s) return;
    const { persist } = this.opts;
    for (const record of s.laps.flushAll((c) => s.occupancy.occupant(c)?.id ?? null)) {
      persist({ kind: 'lap', record });
    }
    for (const r of s.stints.closeAll(now, (c) => s.laps.lapOf(c))) persist(r);
    for (const r of s.occupancy.closeAll(now)) persist(r);
    this.s = null;
  }

  onSessionEvent(event: SessionEvent): void {
    if (!event.active) return;
    this.playerCarIdx = event.player_car_idx ?? this.playerCarIdx;
    this.playerUserId = event.player_user_id ?? this.playerUserId;
    if (event.drivers?.length) {
      this.drivers = new Map(
        event.drivers.filter((d) => !d.is_spectator && !d.is_pace_car).map((d) => [d.car_idx, d]),
      );
      this.persistCars();
    }
  }

  private persistCars(): void {
    const s = this.s;
    if (!s) return;
    for (const d of this.drivers.values()) {
      const signature = `${d.car_class_id}|${d.car_class_short_name}|${d.car_number}|${d.team_name}`;
      if (s.carSignature.get(d.car_idx) === signature) continue;
      s.carSignature.set(d.car_idx, signature);
      this.opts.persist({
        kind: 'session_car',
        sessionKey: s.key,
        carIdx: d.car_idx,
        carClassId: d.car_class_id > 0 ? d.car_class_id : null,
        carClassName: d.car_class_short_name || null,
        carNumber: d.car_number || null,
        teamName: d.team_name || null,
      });
    }
  }

  /** 60 Hz: cheap. Incident counters and the player's car index only. */
  onLive(frame: LiveFrame, now = Date.now()): void {
    if (frame.playerCarIdx !== null) this.playerCarIdx = frame.playerCarIdx;
    const s = this.s;
    if (!s || this.playerCarIdx === null) return;
    const records = s.incidents.onLive(frame, now, {
      playerId: this.playerUserId ? String(this.playerUserId) : null,
      occupantId: s.occupancy.occupant(this.playerCarIdx)?.id ?? null,
    });
    for (const r of records) this.opts.persist(r);
  }

  onSession(
    frame: SessionFrame,
    live: LiveFrame | null,
    liveReceivedAt: number | null,
    now = Date.now(),
  ): void {
    const s = this.s;
    if (!s || s.seeding) return;
    const { persist } = this.opts;
    if (live?.playerCarIdx != null) this.playerCarIdx = live.playerCarIdx;
    this.inCar =
      live !== null &&
      liveReceivedAt !== null &&
      now - liveReceivedAt <= MAX_LIVE_AGE_MS &&
      live.isOnTrack !== false;

    const sampling =
      this.opts.sampleIntervalS > 0 &&
      (s.lastSampleAt === null || now - s.lastSampleAt >= this.opts.sampleIntervalS * 1000);
    if (sampling) s.lastSampleAt = now;

    const field = raceState.getSnapshot().field;
    const count = Math.max(frame.carIdxLapCompleted.length, frame.carIdxOnPitRoad.length);
    for (let carIdx = 0; carIdx < count; carIdx++) {
      if (!this.drivers.has(carIdx)) continue;
      const lap = frame.carIdxLapCompleted[carIdx];
      if (lap === undefined || lap < 0) continue; // -1: not in the world
      const onPit = frame.carIdxOnPitRoad[carIdx] ?? false;
      const driver = () => s.occupancy.occupant(carIdx)?.id ?? null;

      const out = s.laps.onCar(
        carIdx,
        { lap, lastLapTime: frame.carIdxLastLapTime[carIdx] ?? null, onPitRoad: onPit, now },
        driver,
      );
      for (const record of out.laps) persist({ kind: 'lap', record });
      for (const record of out.pitStops) persist({ kind: 'pit_stop', record });

      if (out.pitEntered) for (const r of s.stints.onPitEntry(carIdx, lap, now)) persist(r);
      if (out.pitExited) {
        for (const r of s.occupancy.onPitExit(carIdx, now, lap)) persist(r);
        for (const r of s.stints.onPitExit(carIdx, lap, now, driver())) persist(r);
      }

      const first = !s.seen.has(carIdx);
      const obs = s.occupancy.observe(carIdx, this.observed(carIdx), {
        onPitRoad: onPit,
        lap,
        now,
      });
      for (const r of obs.records) persist(r);
      s.lastOnPit.set(carIdx, onPit);
      if (obs.records.length || out.pitEntered || out.pitExited) s.dirty = true;
      if (first) {
        s.seen.add(carIdx);
        s.dirty = true;
        const prior = s.restored.get(carIdx);
        s.restored.delete(carIdx);
        if (!prior) {
          for (const r of s.stints.begin(carIdx, onPit, lap, now, driver())) persist(r);
        } else if (prior.onPit !== onPit) {
          // A pit edge happened while the hub was down.
          for (const r of s.stints.close(carIdx, now, lap, 'closed_on_recovery')) persist(r);
          if (!onPit) for (const r of s.stints.onPitExit(carIdx, lap, now, driver())) persist(r);
        }
      } else if (obs.backdatedToExit) {
        for (const r of s.stints.setDriver(carIdx, driver())) persist(r);
      }

      const stint = s.stints.current(carIdx);
      if (field[carIdx]) {
        raceState.updateCarState(carIdx, {
          driverId: driver(),
          stintNo: stint?.stintNo ?? null,
          stintStartedAt: stint?.startedAt ?? null,
        });
      }

      if (sampling) {
        const pos = frame.carIdxPosition[carIdx];
        const cls = frame.carIdxClassPosition[carIdx];
        persist({
          kind: 'car_sample',
          sample: {
            sessionKey: s.key,
            carIdx,
            driverId: driver(),
            ts: now,
            lap,
            lapDistPct: live?.carIdxLapDistPct[carIdx] ?? null,
            position: pos && pos > 0 ? pos : null,
            classPosition: cls && cls > 0 ? cls : null,
            gapToLeader: frame.carIdxF2Time[carIdx] ?? null,
            onPitRoad: onPit,
            trackSurface: live?.carIdxTrackSurface[carIdx] ?? null,
          },
        });
      }
    }
  }

  /** Whether the last session frame found the player in their car. */
  playerInCar(): boolean {
    return this.inCar;
  }

  playerCar(): number | null {
    return this.playerCarIdx;
  }

  occupantId(carIdx: number): string | null {
    return this.s?.occupancy.occupant(carIdx)?.id ?? null;
  }

  /**
   * Who the session data says is in the car. The YAML lags a swap, so the
   * player's own id is used while the player is in their car.
   */
  private observed(carIdx: number): Occupant | null {
    const entry = this.drivers.get(carIdx);
    if (carIdx === this.playerCarIdx && this.inCar && this.playerUserId) {
      const id = String(this.playerUserId);
      return { id, name: entry && entry.user_id === this.playerUserId ? entry.user_name : null };
    }
    return entry ? { id: driverKey(entry), name: entry.user_name } : null;
  }
}
