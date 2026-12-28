import type { LiveFrame, SessionDriver, SessionEvent, SessionFrame } from '@iracing-engineer/types';
import type { PersistRecord } from '../types/persist-records.js';
import { driverKey, OccupancyTracker, type Occupant } from './occupancy.js';
import { StintTracker } from './stints.js';
import { CarLapTracker } from './car-lap-tracker.js';
import { LapPace } from './lap-pace.js';
import { CarHistory, type CarHistorySeed } from './car-history.js';
import { IncidentTracker } from './incidents.js';
import type { CarCheckpointEntry } from './checkpoint-store.js';
import type { RaceState } from './race-state.js';

export interface CarTrackerOptions {
  persist: (record: PersistRecord) => void;
  /** Seconds between per-car samples. 0 or less turns the series off. */
  sampleIntervalS: number;
  /** Laps after a pit exit in which a driver change is still placed at that exit. */
  windowLaps?: number;
  /**
   * The driver a session client has in the car now (`CarSources.claimedOccupant`), or null. The session YAML lags a
   * swap, so a client's own driver is the occupant while it is in the car.
   */
  claimedOccupant?: (carIdx: number, now: number) => string | null;
}

/** Who a client's incident counters belong to. */
export interface IncidentSource {
  /** The client's driver. */
  playerId: string | null;
  /** Whether the team counter's share above the driver's own is a team-mate's: only when no team-mate has a client. */
  teamShare: boolean;
}

interface Session {
  key: string;
  occupancy: OccupancyTracker;
  stints: StintTracker;
  laps: CarLapTracker;
  pace: LapPace;
  history: CarHistory;
  /** One per client: each client's counters are its own driver's. */
  incidents: Map<string, IncidentTracker>;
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
 * field client's 15 Hz session stream and the session YAML. The 60 Hz path only
 * updates each client's incident counters; per-car work runs on session frames.
 *
 * Analysed cars are recorded here too, with iRacing's own lap times and no
 * fuel or service data. `AnalysisPipeline` merges those records with the richer
 * ones each car's `StrategyEngine` writes while its client's driver is in the
 * car, and keeps this tracker's when they were away (`CarAnalysis.takeCarRecord`).
 */
export class CarTracker {
  private s: Session | null = null;
  private drivers = new Map<number, SessionDriver>();

  constructor(
    private readonly opts: CarTrackerOptions,
    private readonly raceState: RaceState,
  ) {}

  /**
   * Opens a session. With `seeding`, per-car work waits for `seed`: the session key may have been recorded before
   * (a reconnect, or the idle close), and its stints must number on from the recorded ones.
   */
  start(sessionKey: string, { seeding = false }: { seeding?: boolean } = {}): void {
    const w = this.opts.windowLaps ?? 1;
    this.s = {
      key: sessionKey,
      occupancy: new OccupancyTracker(sessionKey, w),
      stints: new StintTracker(sessionKey),
      laps: new CarLapTracker(sessionKey, w),
      pace: new LapPace(),
      history: new CarHistory(),
      incidents: new Map(),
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

  /** The recorded drivers and starting positions; may arrive at any time. */
  seedHistory(sessionKey: string, cars: ReadonlyMap<number, CarHistorySeed>): void {
    const s = this.s;
    if (!s || s.key !== sessionKey) return;
    for (const [carIdx, seed] of cars) s.history.seed(carIdx, seed);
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
    for (const tracker of s.incidents.values()) for (const r of tracker.flush()) persist(r);
    for (const r of s.stints.closeAll(now, (c) => s.laps.lapOf(c))) persist(r);
    for (const r of s.occupancy.closeAll(now)) persist(r);
    this.s = null;
  }

  onSessionEvent(event: SessionEvent): void {
    if (!event.active) return;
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

  /** 60 Hz: cheap. One client's incident counters, for its car. */
  onClientLive(clientId: string, frame: LiveFrame, now: number, who: IncidentSource): void {
    const s = this.s;
    if (!s || frame.playerCarIdx === null) return;
    let tracker = s.incidents.get(clientId);
    if (!tracker) {
      tracker = new IncidentTracker(s.key);
      s.incidents.set(clientId, tracker);
    }
    const records = tracker.onLive(frame, now, {
      playerId: who.playerId,
      occupantId: s.occupancy.occupant(frame.playerCarIdx)?.id ?? null,
      teamShare: who.teamShare,
    });
    for (const r of records) this.opts.persist(r);
  }

  /**
   * The field client's session frame. `live` is its fresh live frame (`TelemetryStore.freshLive`), or null when there
   * is none: each sample's track position and surface are then unknown.
   */
  onSession(frame: SessionFrame, live: LiveFrame | null, now = Date.now()): void {
    const s = this.s;
    if (!s || s.seeding) return;
    const { persist } = this.opts;

    const sampling =
      this.opts.sampleIntervalS > 0 &&
      (s.lastSampleAt === null || now - s.lastSampleAt >= this.opts.sampleIntervalS * 1000);
    if (sampling) s.lastSampleAt = now;

    const { field, session } = this.raceState.getSnapshot();
    const caution = session?.sessionPhase === 'Caution';
    const racing =
      session?.sessionType === 'Race' && (session.sessionPhase === 'Racing' || caution);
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
      const pace = s.pace.onCar(carIdx, {
        lap,
        lastLapTime: frame.carIdxLastLapTime[carIdx] ?? null,
        onPitRoad: onPit,
        caution,
        now,
      });

      if (out.pitEntered) for (const r of s.stints.onPitEntry(carIdx, lap, now)) persist(r);
      if (out.pitExited) {
        for (const r of s.occupancy.onPitExit(carIdx, now, lap)) persist(r);
        for (const r of s.stints.onPitExit(carIdx, lap, now, driver())) persist(r);
      }

      const first = !s.seen.has(carIdx);
      const obs = s.occupancy.observe(carIdx, this.observed(carIdx, now), {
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

      const { started, ...history } = s.history.onCar(carIdx, {
        lap,
        driverId: driver(),
        classPosition: frame.carIdxClassPosition[carIdx] ?? null,
        racing,
        now,
      });
      if (started) persist({ kind: 'car_start', sessionKey: s.key, carIdx, ...started });

      const stint = s.stints.current(carIdx);
      if (field[carIdx]) {
        this.raceState.updateCarState(carIdx, {
          driverId: driver(),
          stintNo: stint?.stintNo ?? null,
          stintStartedAt: stint?.startedAt ?? null,
          ...pace,
          ...history,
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

  /** The car's team incident count, the highest any client has reported; null when none has. */
  teamIncidents(carIdx: number): number | null {
    let most: number | null = null;
    for (const tracker of this.s?.incidents.values() ?? []) {
      const count = tracker.teamCount(carIdx);
      if (count !== null) most = Math.max(most ?? 0, count);
    }
    return most;
  }

  occupantId(carIdx: number): string | null {
    return this.s?.occupancy.occupant(carIdx)?.id ?? null;
  }

  /**
   * Who the session data says is in the car. The YAML lags a swap, so a
   * client's own driver is used while that client is in the car.
   */
  private observed(carIdx: number, now: number): Occupant | null {
    const entry = this.drivers.get(carIdx);
    const claimed = this.opts.claimedOccupant?.(carIdx, now) ?? null;
    if (claimed) {
      return {
        id: claimed,
        name: entry && String(entry.user_id) === claimed ? entry.user_name : null,
      };
    }
    return entry ? { id: driverKey(entry), name: entry.user_name } : null;
  }
}
