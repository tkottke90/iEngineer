import type {
  CameraActionResult,
  CameraClientState,
  CameraPanelState,
  ClientPresence,
  DashboardDTO,
  RaceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import {
  LIVE_STALE_MS,
  type ClientFrames,
  type TelemetryStore,
} from '../entities/telemetry-store.js';
import type { PersistenceStats } from '../entities/persistence-queue.js';

// A port of apps/hub-server/src/dashboard/build-dto.ts (Docs/Specs/server-dashboard-feed.md). Changes: the stale
// threshold is LIVE_STALE_MS, and user-facing reasons say "Server" where the hub said "Hub".

/** The parts of the telemetry store the snapshot reads. */
export type DashboardTelemetry = Pick<
  TelemetryStore,
  | 'iracingConnected'
  | 'sessionKey'
  | 'sessionInfo'
  | 'live'
  | 'liveReceivedAt'
  | 'session'
  | 'sessionReceivedAt'
>;

export interface DashboardInputs {
  now: number;
  telemetry: Readonly<DashboardTelemetry>;
  /** Every client's latest frames: a camera client's current view comes from its own frames. */
  clients: Pick<ClientFrames, 'get'>;
  race: RaceState;
  strategy: StrategySnapshot | null;
  presences: ClientPresence[];
  lastCommand: CameraActionResult | null;
  redisReady: boolean;
  persistence: PersistenceStats | null;
}

/** Pure: in-memory state → the browser feed snapshot. */
export function buildDashboard(i: DashboardInputs): DashboardDTO {
  const t = i.telemetry;
  const info = t.sessionInfo;
  const live = t.live;
  const sess = t.session;
  const age = (at: number | null) => (at === null ? null : Math.max(0, i.now - at));
  const liveAgeMs = age(t.liveReceivedAt);
  const raceSession = i.race.session;
  const playerCarIdx = info?.player_car_idx ?? raceSession?.playerCarIdx ?? null;
  const driver = info?.drivers?.find((d) => d.car_idx === playerCarIdx) ?? null;
  const field = i.race.field;

  return {
    generatedAt: i.now,
    connection: {
      redis: i.redisReady,
      iracing: t.iracingConnected,
      clients: i.presences,
      persistence: i.persistence
        ? {
            healthy: i.persistence.healthy,
            queued: i.persistence.queued,
            dropped: i.persistence.dropped,
            lastError: i.persistence.lastError,
          }
        : null,
    },
    session:
      t.sessionKey && info
        ? {
            key: t.sessionKey,
            trackName: info.track_name ?? 'Unknown track',
            sessionType: info.session_type ?? 'Unknown',
            carName: info.player_car_name ?? 'Unknown car',
            driverName: driver?.user_name ?? null,
            playerCarIdx,
            phase: raceSession?.sessionPhase ?? 'PreSession',
            lapsRemaining: sess?.sessionLapsRemain ?? null,
            timeRemaining: sess?.sessionTimeRemain ?? null,
          }
        : null,
    telemetry: {
      liveAgeMs,
      sessionAgeMs: age(t.sessionReceivedAt),
      stale: liveAgeMs === null || liveAgeMs > LIVE_STALE_MS,
      speedKph: live?.speed != null ? live.speed * 3.6 : null,
      gear: live?.gear ?? null,
      rpm: live?.rpm ?? null,
      throttle: live?.throttle ?? null,
      brake: live?.brake ?? null,
      lap: live?.lap ?? null,
      lapDistPct: live?.lapDistPct ?? null,
      onPitRoad: live?.onPitRoad ?? null,
      fuelLevel: sess?.fuelLevel ?? null,
      fuelPct: sess?.fuelLevelPct ?? null,
      position: sess?.playerCarPosition ?? null,
      classPosition: sess?.playerCarClassPosition ?? null,
      incidents: sess?.incidentCount ?? null,
      lapDeltaToBest: sess?.lapDeltaToBestLap ?? null,
    },
    strategy: i.strategy,
    camera: cameraPanel(i, playerCarIdx, field),
  };
}

function cameraPanel(
  i: DashboardInputs,
  playerCarIdx: number | null,
  field: RaceState['field'],
): CameraPanelState {
  const info = i.telemetry.sessionInfo;
  const groups = info?.camera_groups ?? [];
  const cars = (info?.drivers ?? [])
    .filter((d) => !d.is_spectator && !d.is_pace_car)
    .map((d) => ({
      carIdx: d.car_idx,
      carNumber: d.car_number,
      driverName: d.user_name,
      position: field[d.car_idx]?.position || null,
      isPlayer: d.car_idx === playerCarIdx,
    }))
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || a.carIdx - b.carIdx);

  const clients: CameraClientState[] = i.presences.map((p) => {
    const camera = i.clients.get(p.clientId)?.live;
    const camCarIdx = camera?.camCarIdx ?? null;
    const camGroup = camera?.camGroupNumber ?? null;
    return {
      clientId: p.clientId,
      platform: p.platform,
      ...clientAvailability(p),
      inCar: p.inCar,
      uiVisible: p.uiVisible,
      followSupported: p.followSupported,
      current:
        camCarIdx !== null && camGroup !== null
          ? {
              carIdx: camCarIdx,
              carNumber: info?.drivers?.find((d) => d.car_idx === camCarIdx)?.car_number ?? null,
              group: camGroup,
              groupName: groups.find((g) => g.group_num === camGroup)?.group_name ?? null,
              camera: camera?.camCameraNumber ?? null,
            }
          : null,
    };
  });

  let reason: string | null = null;
  if (!i.redisReady) reason = 'Server is not connected to Redis';
  else if (clients.length === 0) reason = 'No racing client connected';
  else if (!clients.some((c) => c.available))
    reason =
      clients.length === 1 ? clients[0].reason : 'No connected client can take camera commands';
  else if (!info) reason = 'No active session';
  else if (groups.length === 0) reason = 'Session reports no camera groups';

  return {
    available: reason === null,
    reason,
    groups,
    cars,
    clients,
    lastCommand: i.lastCommand,
  };
}

/** Whether one client can take a camera command, and if not, why. */
function clientAvailability(p: ClientPresence): { available: boolean; reason: string | null } {
  if (!p.cameraSupported)
    return {
      available: false,
      reason: `Camera control is not supported on ${p.platform} (Windows only)`,
    };
  if (!p.cameraEnabled)
    return { available: false, reason: 'Camera control is turned off on this client' };
  if (!p.iracingConnected)
    return { available: false, reason: 'iRacing is not running on the racing PC' };
  return { available: true, reason: null };
}
