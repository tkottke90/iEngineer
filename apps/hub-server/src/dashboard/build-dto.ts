import type {
  CameraActionResult,
  CameraPanelState,
  ClientPresence,
  DashboardDTO,
  RaceState,
  StrategySnapshot,
} from '@iracing-engineer/types';
import type { TelemetryStoreState } from '../state/telemetry-store.js';
import type { PersistenceStats } from '../persistence/queue.js';

/** Live data older than this is shown as stale. */
export const STALE_AFTER_MS = 2000;

export interface DashboardInputs {
  now: number;
  telemetry: Readonly<TelemetryStoreState>;
  race: RaceState;
  strategy: StrategySnapshot | null;
  presence: ClientPresence | null;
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
      client: i.presence,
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
      stale: liveAgeMs === null || liveAgeMs > STALE_AFTER_MS,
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
  const live = i.telemetry.live;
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

  let reason: string | null = null;
  if (!i.redisReady) reason = 'Hub is not connected to Redis';
  else if (!i.presence) reason = 'No racing client connected';
  else if (!i.presence.cameraSupported)
    reason = `Camera control is not supported on ${i.presence.platform} (Windows only)`;
  else if (!i.presence.iracingConnected) reason = 'iRacing is not running on the racing PC';
  else if (!info) reason = 'No active session';
  else if (groups.length === 0) reason = 'Session reports no camera groups';

  const camCarIdx = live?.camCarIdx ?? null;
  const camGroup = live?.camGroupNumber ?? null;
  return {
    available: reason === null,
    reason,
    groups,
    cars,
    current:
      camCarIdx !== null && camGroup !== null
        ? {
            carIdx: camCarIdx,
            carNumber: info?.drivers?.find((d) => d.car_idx === camCarIdx)?.car_number ?? null,
            group: camGroup,
            groupName: groups.find((g) => g.group_num === camGroup)?.group_name ?? null,
            camera: live?.camCameraNumber ?? null,
          }
        : null,
    lastCommand: i.lastCommand,
  };
}
