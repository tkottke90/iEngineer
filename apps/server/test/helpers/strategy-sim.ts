import type { LiveFrame, SessionFrame } from '@iracing-engineer/types';

/** Minimal frame builders + a lap simulator for deterministic analysis tests. */

export function liveFrame(p: Partial<LiveFrame> & { ts: number }): LiveFrame {
  return {
    clientId: null,
    sessionTime: null,
    sessionNum: 0,
    sessionState: 4,
    sessionFlags: 0,
    playerCarIdx: 0,
    lap: null,
    lapCompleted: null,
    lapDistPct: null,
    onPitRoad: false,
    inPitStall: false,
    pitstopActive: false,
    isOnTrack: null,
    playerCarMyIncidentCount: null,
    playerCarTeamIncidentCount: null,
    playerCarDriverIncidentCount: null,
    pitSvFuel: null,
    speed: 50,
    gear: 4,
    rpm: 7000,
    throttle: 1,
    brake: 0,
    latAccel: 0,
    longAccel: 0,
    camCarIdx: null,
    camGroupNumber: null,
    camCameraNumber: null,
    playerCarTowTime: null,
    carIdxLapDistPct: [],
    carIdxTrackSurface: [],
    ...p,
  };
}

export function sessionFrame(p: Partial<SessionFrame> & { ts: number }): SessionFrame {
  return {
    clientId: null,
    fuelLevel: null,
    fuelLevelPct: null,
    fuelUsePerHour: null,
    waterTemp: null,
    oilTemp: null,
    lapLastLapTime: null,
    lapBestLapTime: null,
    lapCurrentLapTime: null,
    lapDeltaToBestLap: null,
    sessionLapsRemain: null,
    sessionTimeRemain: null,
    incidentCount: null,
    playerCarPosition: null,
    playerCarClassPosition: null,
    pitSvFlags: null,
    pitRepairLeft: null,
    pitOptRepairLeft: null,
    carIdxPosition: [],
    carIdxClassPosition: [],
    carIdxLapCompleted: [],
    carIdxLastLapTime: [],
    carIdxBestLapTime: [],
    carIdxEstTime: [],
    carIdxF2Time: [],
    carIdxOnPitRoad: [],
    carIdxTireCompound: [],
    carIdxFastRepairsUsed: [],
    carIdxSessionFlags: [],
    ...p,
  };
}

export interface LapSpec {
  /** Seconds. */
  lapTime: number;
  /** Litres burned over the lap. */
  burn: number;
  /** Fraction of the lap (0–1) spent on pit road at the start/end, if any. */
  pitAtEnd?: boolean;
  pitAtStart?: boolean;
  /** Refuel to this level while in the pit at the end of the lap. */
  refuelTo?: number;
  caution?: boolean;
  /** Drop live frames for this many seconds mid-lap. */
  gapSeconds?: number;
}

export interface SimSink {
  onLive(f: LiveFrame, receivedAt: number): void;
  onSession(f: SessionFrame, receivedAt: number): void;
}

/**
 * Drive `sink` through `laps` starting mid-way through lap `startLapCompleted`
 * (so the first boundary only opens a lap). Live at 10 Hz, session at 5 Hz.
 * Returns the final state for chaining.
 */
export function simulate(
  sink: SimSink,
  laps: LapSpec[],
  opts: {
    startFuel: number;
    startTs?: number;
    startLapCompleted?: number;
    lapsRemain?: (lapCompleted: number) => number | null;
    timeRemain?: (sessionTime: number) => number | null;
    pitSvFlags?: number;
  },
): { ts: number; sessionTime: number; fuel: number; lapCompleted: number } {
  let ts = opts.startTs ?? 1_000_000;
  let sessionTime = 100;
  let fuel = opts.startFuel;
  let lapCompleted = opts.startLapCompleted ?? 0;
  const dt = 0.1;
  let tick = 0;

  const emit = (onPit: boolean, flags: number, stall: boolean) => {
    sink.onLive(
      liveFrame({
        ts,
        sessionTime,
        lapCompleted,
        lap: lapCompleted + 1,
        onPitRoad: onPit,
        inPitStall: stall,
        sessionFlags: flags,
      }),
      ts,
    );
    if (tick % 2 === 0) {
      sink.onSession(
        sessionFrame({
          ts,
          fuelLevel: fuel,
          sessionLapsRemain: opts.lapsRemain ? opts.lapsRemain(lapCompleted) : null,
          sessionTimeRemain: opts.timeRemain ? opts.timeRemain(sessionTime) : null,
          pitSvFlags: opts.pitSvFlags ?? null,
        }),
        ts,
      );
    }
    tick++;
  };

  // Lead-in: a short stretch before the first boundary.
  for (let i = 0; i < 10; i++) {
    emit(false, 0, false);
    ts += dt * 1000;
    sessionTime += dt;
  }

  for (const spec of laps) {
    // Cross the boundary.
    lapCompleted += 1;
    const steps = Math.round(spec.lapTime / dt);
    const gapStart = Math.floor(steps / 2);
    const gapSteps = spec.gapSeconds ? Math.round(spec.gapSeconds / dt) : 0;
    for (let i = 0; i < steps; i++) {
      const frac = i / steps;
      const onPit =
        (spec.pitAtStart === true && frac < 0.1) || (spec.pitAtEnd === true && frac > 0.9);
      const stall = spec.pitAtEnd === true && frac > 0.95;
      if (stall && spec.refuelTo !== undefined) fuel = spec.refuelTo;
      const flags = spec.caution ? 0x4000 : 0;
      const dropped = gapSteps > 0 && i >= gapStart && i < gapStart + gapSteps;
      if (!dropped) emit(onPit, flags, stall);
      ts += dt * 1000;
      sessionTime += dt;
      if (!(stall && spec.refuelTo !== undefined)) fuel -= spec.burn / steps;
    }
  }
  // Cross the final boundary so the last lap closes.
  lapCompleted += 1;
  emit(laps[laps.length - 1]?.pitAtEnd === true, 0, false);
  return { ts, sessionTime, fuel, lapCompleted };
}
