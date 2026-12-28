import type {
  AnalysisConfidence,
  FuelAnalysis,
  FuelAnchor,
  FuelSettings,
  HeldRepair,
  HeldRepairView,
  LapExclusion,
  LapRecord,
  LapStats,
  LiveFrame,
  PitRecommendation,
  PitStopRecord,
  ServiceState,
  StopMark,
  SessionFrame,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { heldRepairView, SessionFlags } from '@iracing-engineer/types';
import { FuelModelEngine } from './fuel-model.js';
import { PitSvFlag } from '../utils/telemetry-decode.utils.js';
import { nextStop, type NextStopResult, type StintRow } from './next-stop.js';
import { LIVE_STALE_MS } from './telemetry-store.js';

/**
 * Hero fuel / lap / pit analysis.
 *
 * Inputs stay separate: lap boundaries, pit state and flags come from the
 * 60 Hz live stream; fuel and remaining laps/time from the 15 Hz session
 * stream. Nothing is downsampled before it is used. Pure and synchronous (no
 * Redis/DB) so it is deterministic under test; side effects go through the
 * `onLap` / `onPitStop` callbacks.
 */

/** What the car's stints and stop marks say, seen live or read back (Docs/Specs/pit-plan-next-stop.md). */
export interface StopHistory {
  stints: StintRow[];
  stopDurations: ReadonlyMap<number, number>;
  marks: ReadonlyMap<number, StopMark>;
  /** Measured in earlier sessions of the event: stands in until this one has its own. */
  earlier: { fuelPerLap: number | null; lapTime: number | null };
}

export interface StrategyOptions {
  history?: () => StopHistory;
  fuelModel?: FuelModelEngine;
  /**
   * The car this engine analyses. It reads the car's own `CarIdxOnPitRoad` while the driver is out of the car and the
   * player's `OnPitRoad` is not sent. Without it: the live frame's player car, else the session event's.
   */
  carIdx?: number;
  /** Extra laps of fuel added to the requirement. */
  safetyMarginLaps?: number;
  /** Completed laps kept in memory / in the snapshot. */
  historyLaps?: number;
  /** A gap between frames longer than this marks the open lap as missing data. */
  liveGapMs?: number;
  sessionGapMs?: number;
  /** Fuel rising by more than this (litres) between samples counts as a refuel. */
  refuelThreshold?: number;
  /** Pace outlier threshold as a multiple of the median valid lap. */
  outlierFactor?: number;
}

export interface StrategyCallbacks {
  onLap?: (lap: LapRecord) => void;
  onPitStop?: (stop: PitStopRecord) => void;
}

interface OpenLap {
  /** LapCompleted value when this lap started. */
  startLapCompleted: number;
  startSessionTime: number | null;
  fuelStart: number | null;
  lastFuel: number | null;
  exclusions: Set<LapExclusion>;
}

/** One of our car's laps as the field arrays saw it: the only lap record while the client's driver is out of the car. */
interface FieldLap {
  lap: number;
  lapTime: number | null;
  /** Touched pit road during the lap. */
  pit: boolean;
  caution: boolean;
}

interface OpenPit {
  lap: number;
  enteredAt: number;
  fuelBefore: number | null;
  serviced: boolean;
  /** The most repair time the game showed during the stop: its time at entry, which counts down after it. */
  repairLeft: number | null;
  optRepairLeft: number | null;
}

/** The larger of two readings, either of which may be missing. */
const most = (a: number | null, b: number | null | undefined): number | null =>
  b === null || b === undefined ? a : a === null ? b : Math.max(a, b);

const FUEL_EXCLUSIONS: ReadonlySet<LapExclusion> = new Set([
  'out_lap',
  'in_lap',
  'pit_road',
  'refuel',
  'caution',
  'missing_data',
  'partial',
]);
const PACE_EXCLUSIONS: ReadonlySet<LapExclusion> = new Set([
  'out_lap',
  'in_lap',
  'pit_road',
  'caution',
  'missing_data',
  'partial',
]);
const CAUTION_MASK = SessionFlags.caution | SessionFlags.cautionWaving;
const ROLLING_WINDOW = 5;
const PACE_WINDOW = 10;
/** Clean laps before a measured lap time replaces the entered one. */
const CLEAN_LAPS = 5;
const FIELD_LAP_HISTORY = 50;

export class StrategyEngine {
  readonly fuelModel: FuelModelEngine;
  private readonly opts: Required<Omit<StrategyOptions, 'fuelModel' | 'carIdx' | 'history'>>;
  private readonly history: (() => StopHistory) | null;
  private readonly carIdx: number | null;
  private readonly cb: StrategyCallbacks;

  private sessionKey: string | null = null;
  private live: LiveFrame | null = null;
  private session: SessionFrame | null = null;
  private liveReceivedAt: number | null = null;
  private sessionReceivedAt: number | null = null;
  private tankCapacity: number | null = null;

  private lastLapCompleted: number | null = null;
  private open: OpenLap | null = null;
  private pit: OpenPit | null = null;
  /** Whether the car was on pit road at the last live frame; null before one. A frame that cannot say keeps it. */
  private prevOnPit: boolean | null = null;
  /** The repair time the game last reported, for when it stops reporting it (Docs/Specs/hold-repair-time.md). */
  private held: HeldRepair | null = null;
  private laps: LapRecord[] = [];
  private lastStop: PitStopRecord | null = null;

  // The estimate without in-car fuel (Docs/Specs/pit-plan-fuel-estimate.md): our car read from the session frame's
  // field arrays, and what the fuel level counts down from.
  private settings: FuelSettings | null = null;
  private eventPlayerCarIdx: number | null = null;
  private fieldLapCompleted: number | null = null;
  private fieldOnPit = false;
  private fieldLapPit = false;
  private fieldLapCaution = false;
  private fieldLaps: FieldLap[] = [];
  private anchor: FuelAnchor | null = null;

  constructor(opts: StrategyOptions = {}, callbacks: StrategyCallbacks = {}) {
    this.fuelModel = opts.fuelModel ?? new FuelModelEngine();
    this.opts = {
      safetyMarginLaps: opts.safetyMarginLaps ?? 0.5,
      historyLaps: opts.historyLaps ?? 50,
      liveGapMs: opts.liveGapMs ?? 1000,
      sessionGapMs: opts.sessionGapMs ?? 2000,
      refuelThreshold: opts.refuelThreshold ?? 0.05,
      outlierFactor: opts.outlierFactor ?? 1.07,
    };
    this.carIdx = opts.carIdx ?? null;
    this.history = opts.history ?? null;
    this.cb = callbacks;
  }

  get currentSessionKey(): string | null {
    return this.sessionKey;
  }

  /** Begin a new session: all per-session state is discarded. */
  /** The stop under way: when it began, and the most repair time the game has shown during it. */
  openPit(): { enteredAt: number; repairLeft: number | null } | null {
    return this.pit ? { enteredAt: this.pit.enteredAt, repairLeft: this.pit.repairLeft } : null;
  }

  /** The stop recorded last, before the persistence queue may have written it. */
  lastPitStop(): PitStopRecord | null {
    return this.lastStop;
  }

  startSession(sessionKey: string): void {
    this.reset();
    this.sessionKey = sessionKey;
  }

  /** End the current session. An open lap is discarded (never recorded). */
  endSession(): void {
    this.reset();
  }

  /** Usable tank capacity from the session event (litres × BoP fraction). */
  setTankCapacity(
    fuelMaxLtr: number | null | undefined,
    maxFuelPct: number | null | undefined,
  ): void {
    if (!fuelMaxLtr || fuelMaxLtr <= 0) {
      this.tankCapacity = null;
      return;
    }
    const pct = maxFuelPct && maxFuelPct > 0 && maxFuelPct <= 1 ? maxFuelPct : 1;
    this.tankCapacity = fuelMaxLtr * pct;
  }

  /** The car and track's fuel setting, used when no in-car fuel arrives (set per session by the pipeline). */
  setFuelSettings(settings: FuelSettings | null): void {
    this.settings = settings;
  }

  /** Our car's index from the session event, for when live frames do not carry it. */
  setPlayerCarIdx(idx: number | null | undefined): void {
    this.eventPlayerCarIdx = idx !== null && idx !== undefined && idx >= 0 ? idx : null;
  }

  onSession(frame: SessionFrame, receivedAt = Date.now()): void {
    if (this.open && this.session && frame.ts - this.session.ts > this.opts.sessionGapMs) {
      this.open.exclusions.add('missing_data');
    }
    this.session = frame;
    this.sessionReceivedAt = receivedAt;
    if (this.sessionKey) {
      this.trackField(frame);
      this.trackHeld(frame, receivedAt);
    }
    if (frame.fuelLevel !== null) {
      // The estimate counts whole laps, so it anchors on the first reading of each lap (the fuel at the line), and on
      // any reading that went up (a refuel). A reading after a stop replaces the stop's assumed fill. The lap comes
      // from the same frame's field arrays where it can: at the line the last live frame can still show the lap before.
      const lap = this.ourLap();
      const a = this.anchor;
      if (
        lap !== null &&
        (a === null ||
          a.kind !== 'reading' ||
          a.lap !== lap ||
          frame.fuelLevel > a.litres + this.opts.refuelThreshold)
      ) {
        this.anchor = { kind: 'reading', lap, litres: frame.fuelLevel };
      }
    }

    if (frame.fuelLevel !== null) {
      this.fuelModel.setCurrentFuel(frame.fuelLevel);
      if (this.open) {
        if (
          this.open.lastFuel !== null &&
          frame.fuelLevel > this.open.lastFuel + this.opts.refuelThreshold
        ) {
          this.open.exclusions.add('refuel');
        }
        if (this.open.fuelStart === null) {
          // No fuel sample at the boundary: the lap's consumption is unknown.
          this.open.fuelStart = frame.fuelLevel;
          this.open.exclusions.add('missing_data');
        }
        this.open.lastFuel = frame.fuelLevel;
      }
    }
    this.fuelModel.setSessionContext({
      lapsRemaining: frame.sessionLapsRemain,
      timeRemaining: frame.sessionTimeRemain,
    });
  }

  onLive(frame: LiveFrame, receivedAt = Date.now()): void {
    const prev = this.live;
    if (this.open && prev && frame.ts - prev.ts > this.opts.liveGapMs) {
      this.open.exclusions.add('missing_data');
    }
    this.live = frame;
    this.liveReceivedAt = receivedAt;
    if (!this.sessionKey) return;

    if (this.open) {
      if (this.onPitRoadOf(frame)) this.open.exclusions.add('pit_road');
      if (frame.sessionFlags !== null && (frame.sessionFlags & CAUTION_MASK) !== 0) {
        this.open.exclusions.add('caution');
      }
    }

    this.trackPit(prev, frame, receivedAt);
    this.trackLap(frame);
  }

  private trackPit(prev: LiveFrame | null, frame: LiveFrame, receivedAt: number): void {
    if (this.pit && prev && frame.ts - prev.ts > this.opts.liveGapMs) {
      // The stop straddles a gap in the live frames (the player left the car):
      // its exit time and service flags are not trustworthy.
      this.pit = null;
    }
    const wasOn = this.prevOnPit === true;
    // A frame without the player's own flag (the driver is out of the car) says nothing: the stop goes on.
    const isOn = this.onPitRoadOf(frame) ?? wasOn;
    this.prevOnPit = isOn;
    if (wasOn && !isOn) this.held = null; // the car left pit road: the repair is done (or was never going to be)
    if (!wasOn && isOn) {
      const lap = this.pitEntryLap(frame, receivedAt);
      // With no lap from any source the stop is left to CarTracker, whose copy the pipeline keeps instead.
      this.pit =
        lap === null
          ? null
          : {
              lap,
              enteredAt: frame.ts,
              fuelBefore: this.session?.fuelLevel ?? null,
              serviced: false,
              repairLeft: this.session?.pitRepairLeft ?? null,
              optRepairLeft: this.session?.pitOptRepairLeft ?? null,
            };
    }
    if (this.pit && isOn && (frame.inPitStall || frame.pitstopActive)) {
      this.pit.serviced = true;
    }
    // The session frame read at the entry can predate the game's repair time (RT3): keep the most seen on pit road.
    if (this.pit && isOn) {
      this.pit.repairLeft = most(this.pit.repairLeft, this.session?.pitRepairLeft);
      this.pit.optRepairLeft = most(this.pit.optRepairLeft, this.session?.pitOptRepairLeft);
    }
    if (wasOn && !isOn && this.pit) {
      const fuelAfter = this.session?.fuelLevel ?? null;
      const fuelBefore = this.pit.fuelBefore;
      const added =
        fuelBefore !== null &&
        fuelAfter !== null &&
        fuelAfter - fuelBefore > this.opts.refuelThreshold
          ? fuelAfter - fuelBefore
          : fuelBefore !== null && fuelAfter !== null
            ? 0
            : null;
      const stop: PitStopRecord = {
        sessionKey: this.sessionKey!,
        lap: this.pit.lap,
        enteredAt: this.pit.enteredAt,
        exitedAt: frame.ts,
        durationS: (frame.ts - this.pit.enteredAt) / 1000,
        fuelBefore,
        fuelAfter,
        fuelAdded: added,
        serviced: this.pit.serviced,
        repairLeftAtEntry: this.pit.repairLeft,
        optRepairLeftAtEntry: this.pit.optRepairLeft,
      };
      this.pit = null;
      this.lastStop = stop;
      this.cb.onPitStop?.(stop);
    }
  }

  /**
   * Whether our car is on pit road: the player's own flag, else the car's entry in the field array (sent whether or not
   * the driver is in the car), else unknown.
   */
  private onPitRoadOf(frame: LiveFrame): boolean | null {
    if (frame.onPitRoad !== null) return frame.onPitRoad;
    const idx = this.carIdx ?? frame.playerCarIdx ?? this.eventPlayerCarIdx;
    return (idx === null ? undefined : this.session?.carIdxOnPitRoad[idx]) ?? null;
  }

  /**
   * The repair time to hold. A reading above 0 is kept with when it was seen; a reading that is all 0 means the repair
   * is done; no reading (the driver is out of the car) leaves what was held.
   */
  private trackHeld(frame: SessionFrame, receivedAt: number): void {
    const req = frame.pitRepairLeft;
    const opt = frame.pitOptRepairLeft;
    if (req === null && opt === null) return;
    this.held =
      (req ?? 0) > 0 || (opt ?? 0) > 0
        ? { leftS: req ?? 0, optLeftS: opt ?? 0, seenAt: receivedAt }
        : null;
  }

  /** Whether the game is reporting the repair time now: a fresh session frame that carries it. */
  reportingRepair(now = Date.now()): boolean {
    const s = this.session;
    return (
      s !== null &&
      this.sessionReceivedAt !== null &&
      now - this.sessionReceivedAt <= this.opts.sessionGapMs &&
      (s.pitRepairLeft !== null || s.pitOptRepairLeft !== null)
    );
  }

  /** The repair time left, counted down from the last reading, while the game is not reporting it; else null. */
  heldRepair(now = Date.now()): HeldRepairView | null {
    return this.held && !this.reportingRepair(now) ? heldRepairView(this.held, now) : null;
  }

  /** A spotter's clear: drops the held repair time and returns what it was, or null when nothing was held. */
  clearHeldRepair(now = Date.now()): HeldRepairView | null {
    const view = this.held ? heldRepairView(this.held, now) : null;
    this.held = null;
    return view;
  }

  /**
   * The player's lap at pit entry: the live counter, else the session frame's counter for the player (CarTracker's
   * source, so the pipeline's merge matches the two copies of the stop) when it arrived within LIVE_STALE_MS, else the
   * last counter seen. Null when none is known (Docs/Specs/pit-stop-lap.md).
   */
  private pitEntryLap(frame: LiveFrame, receivedAt: number): number | null {
    if (frame.lapCompleted !== null) return frame.lapCompleted;
    const idx = frame.playerCarIdx;
    const sessionLap = idx === null ? undefined : this.session?.carIdxLapCompleted[idx];
    const sessionFresh =
      this.sessionReceivedAt !== null &&
      Math.abs(receivedAt - this.sessionReceivedAt) <= LIVE_STALE_MS;
    if (sessionLap !== undefined && sessionLap >= 0 && sessionFresh) return sessionLap;
    return this.lastLapCompleted;
  }

  private trackLap(frame: LiveFrame): void {
    const lc = frame.lapCompleted;
    if (lc === null) return;

    if (this.lastLapCompleted === null || lc < this.lastLapCompleted) {
      // Joined mid-lap, or the counter went backwards (reset/tow): the lap in
      // progress has no trustworthy start.
      this.lastLapCompleted = lc;
      this.open = this.newLap(lc, frame, true);
      return;
    }
    if (lc === this.lastLapCompleted) return;

    const skipped = lc - this.lastLapCompleted > 1;
    if (this.open) this.closeLap(frame, lc, skipped);
    this.lastLapCompleted = lc;
    this.open = this.newLap(lc, frame, false);
  }

  private newLap(lapCompleted: number, frame: LiveFrame, partial: boolean): OpenLap {
    const fuel = this.session?.fuelLevel ?? null;
    const exclusions = new Set<LapExclusion>();
    if (partial) exclusions.add('partial');
    if (frame.onPitRoad) exclusions.add('out_lap');
    return {
      startLapCompleted: lapCompleted,
      startSessionTime: frame.sessionTime,
      fuelStart: fuel,
      lastFuel: fuel,
      exclusions,
    };
  }

  private closeLap(frame: LiveFrame, lapCompleted: number, skipped: boolean): void {
    const o = this.open!;
    if (skipped) o.exclusions.add('partial');
    if (frame.onPitRoad) o.exclusions.add('in_lap');

    let lapTime: number | null =
      o.startSessionTime !== null && frame.sessionTime !== null
        ? frame.sessionTime - o.startSessionTime
        : null;
    if (lapTime !== null && lapTime <= 0) lapTime = null;
    if (lapTime === null) o.exclusions.add('missing_data');

    const fuelEnd = this.session?.fuelLevel ?? null;
    let fuelUsed: number | null = null;
    if (o.fuelStart !== null && fuelEnd !== null && !o.exclusions.has('refuel')) {
      fuelUsed = o.fuelStart - fuelEnd;
      if (fuelUsed <= 0) {
        fuelUsed = null;
        o.exclusions.add('missing_data');
      }
    }

    const validForFuel =
      fuelUsed !== null && ![...o.exclusions].some((e) => FUEL_EXCLUSIONS.has(e));
    let validForPace = lapTime !== null && ![...o.exclusions].some((e) => PACE_EXCLUSIONS.has(e));
    if (validForPace && lapTime !== null) {
      const paceLaps = this.laps.filter((l) => l.validForPace).map((l) => l.lapTime!);
      if (paceLaps.length >= 3 && lapTime > median(paceLaps) * this.opts.outlierFactor) {
        o.exclusions.add('outlier');
        validForPace = false;
      }
    }

    const record: LapRecord = {
      sessionKey: this.sessionKey!,
      lap: lapCompleted,
      lapTime,
      fuelStart: o.fuelStart,
      fuelEnd,
      fuelUsed,
      validForFuel,
      validForPace,
      exclusions: [...o.exclusions],
      completedAt: frame.ts,
    };
    this.laps.push(record);
    if (this.laps.length > this.opts.historyLaps) this.laps.shift();

    if (validForFuel) {
      this.fuelModel.onLapCompletion(
        o.fuelStart!,
        fuelEnd!,
        validForPace ? lapTime! : 0,
        false,
        false,
      );
    } else if (fuelEnd !== null) {
      this.fuelModel.setCurrentFuel(fuelEnd);
    }
    this.fuelModel.setReferenceLapTime(this.lapStats().average);
    this.cb.onLap?.(record);
  }

  /**
   * Our car's laps and stops from the field arrays, whoever is driving. Mirrors `CarLapTracker.onCar`: a lap count
   * that goes up closes a lap, and leaving pit road anchors the estimate on the stop's assumed fill.
   */
  private trackField(frame: SessionFrame): void {
    const idx = this.live?.playerCarIdx ?? this.eventPlayerCarIdx;
    if (idx === null || idx < 0) return;
    const lap = frame.carIdxLapCompleted[idx];
    if (lap === undefined || lap < 0) return;
    const onPit = frame.carIdxOnPitRoad[idx] ?? false;
    const flags = this.live?.sessionFlags ?? null;
    const caution = flags !== null && (flags & CAUTION_MASK) !== 0;

    if (this.fieldLapCompleted === null || lap < this.fieldLapCompleted) {
      this.fieldLapCompleted = lap;
      this.fieldLapPit = onPit;
      this.fieldLapCaution = caution;
    } else if (lap > this.fieldLapCompleted) {
      const lapTime = frame.carIdxLastLapTime[idx];
      this.fieldLaps.push({
        lap,
        lapTime:
          lapTime !== undefined && lapTime > 0 && lap - this.fieldLapCompleted === 1
            ? lapTime
            : null,
        pit: this.fieldLapPit || onPit,
        caution: this.fieldLapCaution || caution,
      });
      if (this.fieldLaps.length > FIELD_LAP_HISTORY) this.fieldLaps.shift();
      this.fieldLapCompleted = lap;
      this.fieldLapPit = onPit;
      this.fieldLapCaution = caution;
    } else {
      this.fieldLapPit ||= onPit;
      this.fieldLapCaution ||= caution;
    }

    if (this.fieldOnPit && !onPit && this.tankCapacity !== null) {
      const fill = this.settings?.stopFill ?? this.tankCapacity;
      this.anchor = { kind: 'stop', lap, litres: Math.min(this.tankCapacity, fill) };
    }
    this.fieldOnPit = onPit;
  }

  /** Our car's laps completed: the field arrays (the session frame the fuel came with), else the live counter. */
  private ourLap(): number | null {
    return this.fieldLapCompleted ?? this.live?.lapCompleted ?? null;
  }

  /** Average of our car's last green laps off pit road, from the field arrays. */
  private fieldPace(): number | null {
    const times = this.fieldLaps
      .filter((l) => l.lapTime !== null && !l.pit && !l.caution)
      .map((l) => l.lapTime!)
      .slice(-PACE_WINDOW);
    return times.length ? mean(times) : null;
  }

  lapStats(): LapStats {
    const pace = this.laps.filter((l) => l.validForPace).map((l) => l.lapTime!);
    const window = pace.slice(-PACE_WINDOW);
    const last = [...this.laps].reverse().find((l) => l.lapTime !== null)?.lapTime ?? null;
    return {
      last,
      best: pace.length ? Math.min(...pace) : null,
      average: window.length ? mean(window) : null,
      trendPerLap: slope(pace.slice(-ROLLING_WINDOW)),
      validCount: pace.length,
    };
  }

  /** A lap time measured here (enough clean laps, in-car or from the field), else from an earlier session. */
  private seenLapTime(stats: LapStats, history: StopHistory | null): number | null {
    if (stats.validCount >= CLEAN_LAPS) return stats.average;
    const clean = this.fieldLaps.filter((l) => l.lapTime !== null && !l.pit && !l.caution);
    if (clean.length >= CLEAN_LAPS) return this.fieldPace();
    return history?.earlier.lapTime ?? null;
  }

  /** Our car's next stop, and what its last fill makes the fuel count down from. */
  private nextStopFor(
    history: StopHistory,
    stats: LapStats,
    perLap: number | null,
    fuel: FuelAnalysis | null,
  ): NextStopResult {
    const reading =
      fuel && fuel.level !== null && fuel.anchor?.kind === 'reading'
        ? { level: fuel.level, lap: fuel.anchor.lap }
        : null;
    return nextStop({
      stints: history.stints,
      stopDurations: history.stopDurations,
      marks: history.marks,
      currentLap: this.ourLap(),
      tankCapacity: this.tankCapacity,
      stopFill: this.settings?.stopFill ?? null,
      fuelPerLap: { yours: this.settings?.fuelPerLap ?? null, seen: perLap },
      lapTime: {
        yours: this.settings?.lapTime ?? null,
        seen: this.seenLapTime(stats, history),
      },
      reading,
      raceLapsRemaining: fuel?.raceLapsRemaining ?? null,
      sessionTime: this.live?.sessionTime ?? null,
    });
  }

  private measuredPerLap(history: StopHistory | null): number | null {
    const laps = this.laps.filter((l) => l.validForFuel).map((l) => l.fuelUsed!);
    const recent = laps.slice(-ROLLING_WINDOW);
    return recent.length ? mean(recent) : (history?.earlier.fuelPerLap ?? null);
  }

  private fuelAnalysis(stats: LapStats, history: StopHistory | null): FuelAnalysis {
    const fuelLaps = this.laps.filter((l) => l.validForFuel).map((l) => l.fuelUsed!);
    const measured = this.measuredPerLap(history);
    const reading = this.session?.fuelLevel ?? null;

    let level = reading;
    let perLap = measured;
    let perLapSource: FuelAnalysis['perLapSource'] = measured !== null ? 'measured' : null;
    let source: FuelAnalysis['source'] = 'live';
    let anchor = this.anchor;
    if (reading === null) {
      // No in-car reading: count down from the last reading, stop or the start (Docs/Specs/pit-plan-fuel-estimate.md).
      if (perLap === null && this.settings?.fuelPerLap) {
        perLap = this.settings.fuelPerLap;
        perLapSource = 'configured';
      }
      const lap = this.ourLap();
      if (history) anchor = this.anchorWith(history, stats, measured, anchor);
      anchor ??= this.startAnchor(lap, perLap);
      if (perLap !== null && anchor !== null && lap !== null) {
        level = Math.max(0, anchor.litres - Math.max(0, lap - anchor.lap) * perLap);
        source = 'estimated';
      } else {
        source = 'none';
      }
    }

    let raceLapsRemaining: number | null = null;
    let raceLapsEstimated = false;
    const s = this.session;
    const pace =
      this.seenLapTime(stats, history) ??
      this.settings?.lapTime ??
      stats.average ??
      this.fieldPace();
    if (s?.sessionLapsRemain != null) {
      raceLapsRemaining = s.sessionLapsRemain;
    } else if (s?.sessionTimeRemain != null && pace) {
      raceLapsRemaining = Math.ceil(s.sessionTimeRemain / pace);
      raceLapsEstimated = true;
    }

    return {
      source,
      perLapSource,
      anchor,
      level,
      tankCapacity: this.tankCapacity,
      perLapLast: fuelLaps.length ? fuelLaps[fuelLaps.length - 1] : null,
      perLapAverage: perLap,
      lapsOfFuel: level !== null && perLap ? level / perLap : null,
      raceLapsRemaining,
      raceLapsEstimated,
      confidence: source === 'estimated' ? 'low' : confidenceFor(fuelLaps.length),
      validLaps: fuelLaps.length,
    };
  }

  /**
   * The anchor the stints and stop marks correct: a later fill than any in-car reading replaces it, and a stop marked
   * as taking no fuel no longer counts as one.
   */
  private anchorWith(
    history: StopHistory,
    stats: LapStats,
    perLap: number | null,
    anchor: FuelAnchor | null,
  ): FuelAnchor | null {
    const { fuelAnchor, nextStop: next } = this.nextStopFor(history, stats, perLap, null);
    const last = next.lastStop;
    if (anchor?.kind === 'stop' && last?.mark === 'none' && Math.abs(anchor.lap - last.lap) <= 1)
      anchor = null;
    if (fuelAnchor && (!anchor || anchor.kind !== 'reading' || anchor.lap < fuelAnchor.lap))
      return { kind: 'stop', ...fuelAnchor };
    return anchor;
  }

  /**
   * A full tank at lap 0, when nothing later is known. Only while that could still be true: a hub that joins
   * mid-race must not count down from a tank the car has long since used.
   */
  private startAnchor(lap: number | null, perLap: number | null): FuelAnchor | null {
    if (this.tankCapacity === null || lap === null || perLap === null) return null;
    return lap * perLap <= this.tankCapacity
      ? { kind: 'start', lap: 0, litres: this.tankCapacity }
      : null;
  }

  private recommendation(fuel: FuelAnalysis): PitRecommendation {
    const margin = this.opts.safetyMarginLaps;
    const missing: string[] = [];
    const assumptions: string[] = [];
    if (fuel.level === null) missing.push('fuel level');
    if (fuel.perLapAverage === null)
      missing.push(
        'fuel per lap (needs a completed green-flag lap, or set it for this car and track)',
      );
    else if (fuel.level === null && fuel.tankCapacity === null) missing.push('tank capacity');
    if (fuel.raceLapsRemaining === null) {
      missing.push(
        this.session?.sessionTimeRemain != null
          ? 'average lap time (needs a completed green-flag lap)'
          : 'laps or time remaining',
      );
    }
    const empty: PitRecommendation = {
      fuelNeeded: null,
      suggestedAdd: null,
      canFinishWithoutStop: null,
      marginLaps: null,
      needsAdditionalStops: false,
      safetyMarginLaps: margin,
      assumptions,
      missing,
    };
    if (missing.length) return empty;

    const level = fuel.level!;
    const perLap = fuel.perLapAverage!;
    const laps = fuel.raceLapsRemaining!;
    if (fuel.source === 'estimated' && fuel.anchor)
      assumptions.push(this.estimateAssumption(fuel, fuel.anchor));
    assumptions.push(
      fuel.perLapSource === 'configured'
        ? `Fuel per lap ${perLap.toFixed(2)} L — set for this car and track`
        : `Fuel per lap ${perLap.toFixed(2)} L — average of the last ${Math.min(fuel.validLaps, ROLLING_WINDOW)} green-flag lap(s)`,
    );
    assumptions.push(
      fuel.raceLapsEstimated
        ? `${laps} laps left, estimated from time remaining and average lap time`
        : `${laps} laps left (from the session)`,
    );
    assumptions.push(`Safety margin ${margin} lap(s) of fuel`);

    const fuelNeeded = perLap * (laps + margin);
    let suggestedAdd = Math.max(0, fuelNeeded - level);
    let needsAdditionalStops = false;
    if (fuel.tankCapacity !== null) {
      const room = Math.max(0, fuel.tankCapacity - level);
      if (suggestedAdd > room) {
        suggestedAdd = room;
        needsAdditionalStops = true;
        assumptions.push(
          'A full tank does not reach the finish — at least one more stop is needed',
        );
      }
    } else {
      missing.push('tank capacity (suggested fuel is not capped)');
    }
    return {
      fuelNeeded,
      suggestedAdd,
      canFinishWithoutStop: level >= fuelNeeded,
      marginLaps: (level - perLap * laps) / perLap,
      needsAdditionalStops,
      safetyMarginLaps: margin,
      assumptions,
      missing,
    };
  }

  /** "Fuel estimated: full tank (75 L) at the stop on lap 172, 9 laps × 2.40 L/lap (set)". */
  private estimateAssumption(fuel: FuelAnalysis, anchor: FuelAnchor): string {
    const lap = this.ourLap() ?? anchor.lap;
    const laps = Math.max(0, lap - anchor.lap);
    const full = anchor.litres === this.tankCapacity;
    const from =
      anchor.kind === 'reading'
        ? `${anchor.litres.toFixed(1)} L read on lap ${anchor.lap}`
        : anchor.kind === 'stop'
          ? `${full ? `full tank (${anchor.litres.toFixed(0)} L)` : `${anchor.litres.toFixed(1)} L`} at the stop on lap ${anchor.lap}`
          : `full tank (${anchor.litres.toFixed(0)} L) at the start`;
    const per = `${fuel.perLapAverage!.toFixed(2)} L/lap (${fuel.perLapSource === 'configured' ? 'set' : 'measured'})`;
    return `Fuel estimated: ${from}, ${laps} lap${laps === 1 ? '' : 's'} × ${per}`;
  }

  private service(): ServiceState {
    const flags = this.session?.pitSvFlags ?? null;
    const has = (bit: number) => (flags === null ? null : (flags & bit) !== 0);
    return {
      pitSvFuel: this.live?.pitSvFuel ?? null,
      tiresRequested:
        flags === null
          ? null
          : {
              lf: has(PitSvFlag.lfTireChange)!,
              rf: has(PitSvFlag.rfTireChange)!,
              lr: has(PitSvFlag.lrTireChange)!,
              rr: has(PitSvFlag.rrTireChange)!,
            },
      fuelFill: has(PitSvFlag.fuelFill),
      fastRepair: has(PitSvFlag.fastRepair),
      windshieldTearoff: has(PitSvFlag.windshieldTearoff),
      repairLeft: this.session?.pitRepairLeft ?? null,
      optRepairLeft: this.session?.pitOptRepairLeft ?? null,
    };
  }

  snapshot(now = Date.now()): StrategySnapshot {
    const lapStats = this.lapStats();
    const history = this.history?.() ?? null;
    const fuel = this.fuelAnalysis(lapStats, history);
    const next =
      history && this.sessionKey
        ? this.nextStopFor(history, lapStats, this.measuredPerLap(history), fuel).nextStop
        : null;
    return {
      sessionKey: this.sessionKey,
      computedAt: now,
      liveAgeMs: this.liveReceivedAt === null ? null : now - this.liveReceivedAt,
      sessionAgeMs: this.sessionReceivedAt === null ? null : now - this.sessionReceivedAt,
      onPitRoad: this.live?.onPitRoad ?? null,
      currentLap: this.live?.lap ?? null,
      laps: this.laps.slice(-20),
      lapStats,
      fuel,
      pit: {
        recommendation: this.recommendation(fuel),
        service: this.service(),
        lastStop: this.lastStop,
        heldRepair: this.heldRepair(now),
        nextStop: next,
      },
    };
  }

  private reset(): void {
    this.sessionKey = null;
    this.lastLapCompleted = null;
    this.open = null;
    this.pit = null;
    this.prevOnPit = null;
    this.held = null;
    this.laps = [];
    this.lastStop = null;
    this.fieldLapCompleted = null;
    this.fieldOnPit = false;
    this.fieldLapPit = false;
    this.fieldLapCaution = false;
    this.fieldLaps = [];
    this.anchor = null;
    this.fuelModel.reset();
    // Keep the latest frames (for freshness display), tank capacity and player index (set again by the next session
    // event), and the fuel setting (set again by the pipeline on the next session start).
  }
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Least-squares slope of ys over their index (seconds per lap). */
function slope(ys: number[]): number | null {
  if (ys.length < 2) return null;
  const n = ys.length;
  const xMean = (n - 1) / 2;
  const yMean = mean(ys);
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => {
    num += (x - xMean) * (y - yMean);
    den += (x - xMean) ** 2;
  });
  return den === 0 ? null : num / den;
}

function confidenceFor(validLaps: number): AnalysisConfidence {
  if (validLaps >= 5) return 'high';
  if (validLaps >= 3) return 'medium';
  if (validLaps >= 1) return 'low';
  return 'none';
}
