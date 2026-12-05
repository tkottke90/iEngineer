import type { StrategySnapshot } from './analysis.js';
import type { CameraGroup, ClientPresence } from './contracts.js';
import type { SessionPhase } from './telemetry.js';

/**
 * Snapshot pushed to the browser dashboard over the hub's realtime channel
 * (Docs/Specs/contracts/browser-feed.md). Built from in-memory state only.
 */
export interface DashboardDTO {
  generatedAt: number;
  connection: {
    redis: boolean;
    /** null until the first connection event. */
    iracing: boolean | null;
    /** Tauri racing client presence (null = no client heartbeat). */
    client: ClientPresence | null;
    persistence: {
      healthy: boolean;
      queued: number;
      dropped: number;
      lastError: string | null;
    } | null;
  };
  session: {
    key: string;
    trackName: string;
    sessionType: string;
    carName: string;
    driverName: string | null;
    playerCarIdx: number | null;
    phase: SessionPhase;
    lapsRemaining: number | null;
    timeRemaining: number | null;
  } | null;
  telemetry: {
    /** ms since the last live (60 Hz) / session (15 Hz) frame. */
    liveAgeMs: number | null;
    sessionAgeMs: number | null;
    /** True when live data is older than the stale threshold. */
    stale: boolean;
    speedKph: number | null;
    gear: number | null;
    rpm: number | null;
    throttle: number | null;
    brake: number | null;
    lap: number | null;
    lapDistPct: number | null;
    onPitRoad: boolean | null;
    fuelLevel: number | null;
    fuelPct: number | null;
    position: number | null;
    classPosition: number | null;
    incidents: number | null;
    lapDeltaToBest: number | null;
  };
  strategy: StrategySnapshot | null;
  camera: CameraPanelState;
}

export interface CameraCar {
  carIdx: number;
  carNumber: string;
  driverName: string;
  position: number | null;
  isPlayer: boolean;
}

export interface CameraPanelState {
  /** False with a `reason` when commands cannot be sent right now. */
  available: boolean;
  reason: string | null;
  groups: CameraGroup[];
  cars: CameraCar[];
  current: {
    carIdx: number;
    carNumber: string | null;
    group: number;
    groupName: string | null;
    camera: number | null;
  } | null;
  lastCommand: CameraActionResult | null;
}

/** Outcome of a browser camera request (Docs/Specs/contracts/camera.md "Hub outcomes"). */
export type CameraOutcome =
  | 'applied'
  | 'rejected'
  | 'unsupported'
  | 'error'
  | 'invalid'
  | 'not_connected'
  | 'not_delivered'
  | 'timeout';

export interface CameraSwitchRequest {
  carNumber: string;
  group: number;
  camera?: number;
}

export interface CameraActionResult {
  /** Command id, null when nothing was published. */
  id: string | null;
  outcome: CameraOutcome;
  reason: string | null;
  carNumber: string;
  group: number;
  camera: number;
  at: number;
}
