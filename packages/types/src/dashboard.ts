import type { FollowTarget } from './shots.js';
import type { StrategySnapshot } from './analysis.js';
import type { CameraGroup, ClientPresence } from './contracts.js';
import type { SessionPhase } from './telemetry.js';

/**
 * Snapshot pushed to the browser dashboard over the server's WebSocket
 * (Docs/Specs/contracts/browser-feed.md). Built from in-memory state only.
 */
export interface DashboardDTO {
  generatedAt: number;
  connection: {
    redis: boolean;
    /** null until the first connection event. */
    iracing: boolean | null;
    /** Tauri racing clients with a live presence heartbeat (empty = none). */
    clients: ClientPresence[];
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

export interface CameraCurrent {
  carIdx: number;
  carNumber: string | null;
  group: number;
  groupName: string | null;
  camera: number | null;
}

/** One racing client as a camera target. */
export interface CameraClientState {
  clientId: string;
  platform: string;
  /** False with a `reason` when this client cannot take a command right now. */
  available: boolean;
  reason: string | null;
  /** Its driver is in the car; the client may refuse a command (`driving`). */
  inCar: boolean;
  /** iRacing's on-screen interface is showing; absent while the client does not say. */
  uiVisible?: boolean;
  /** This client can follow the car iRacing picks (`FollowTarget`). */
  followSupported?: boolean;
  /** What this client's iRacing is showing, from its own live frames. */
  current: CameraCurrent | null;
}

export interface CameraPanelState {
  /** False with a `reason` when no client can take a command right now. */
  available: boolean;
  reason: string | null;
  groups: CameraGroup[];
  cars: CameraCar[];
  clients: CameraClientState[];
  lastCommand: CameraActionResult | null;
}

/** `camera:ui`: show or hide iRacing's on-screen interface on one client's PC. */
export interface UiSetRequest {
  targetClientId: string;
  visible: boolean;
}

export interface UiSetResult {
  outcome: CameraOutcome;
  reason: string | null;
}

/** Outcome of a browser camera request (Docs/Specs/contracts/camera.md "Server outcomes"). */
export type CameraOutcome =
  | 'applied'
  | 'rejected'
  | 'unsupported'
  /** The client's user has not turned camera control on. */
  | 'disabled'
  /** The client's driver is in the car and the client refuses to move the view. */
  | 'driving'
  | 'error'
  | 'invalid'
  | 'not_connected'
  | 'not_delivered'
  | 'timeout';

export interface CameraSwitchRequest {
  /** The client to command. Optional only while exactly one client is connected. */
  targetClientId?: string;
  /** Left out with `follow`. */
  carNumber?: string;
  /** Follow the car iRacing picks instead. */
  follow?: FollowTarget;
  group: number;
  camera?: number;
}

export interface CameraActionResult {
  /** Command id, null when nothing was published. */
  id: string | null;
  /** The client the command was for, null when none could be chosen. */
  targetClientId: string | null;
  outcome: CameraOutcome;
  reason: string | null;
  /** Empty with `follow`. */
  carNumber: string;
  follow?: FollowTarget;
  group: number;
  camera: number;
  at: number;
}

/**
 * A socket's view of the live session, pushed as `live:scope` (Docs/Specs/live-views.md): the session and the car it
 * shows, or no car (`carIdx` null) for a member whose car is unknown. `null` in place of a scope means parked.
 */
export interface LiveScope {
  sessionKey: string;
  carIdx: number | null;
  /** Admins may pick any car with `live:select`. */
  isAdmin: boolean;
}

/** A Live schedule a viewer may show in race control (Docs/Specs/schedule-session-link.md §3, L7). */
export interface LiveScheduleChoice {
  id: number;
  name: string;
}

/** The `live:scope` message's details: the view, and the viewer's Live schedules with the one shown. */
export interface LiveScopeMessage {
  scope: LiveScope | null;
  schedules: LiveScheduleChoice[];
  scheduleId: number | null;
}
