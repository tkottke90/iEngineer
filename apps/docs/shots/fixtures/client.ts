/** The desktop client's answers, typed with what the Rust side generates for it. */
import type { AccountStatus } from '../../../tauri-client/src/generated/AccountStatus.js';
import type { AppConfig } from '../../../tauri-client/src/generated/AppConfig.js';
import type { ClientInfo } from '../../../tauri-client/src/generated/ClientInfo.js';
import type { ConnectionStatus } from '../../../tauri-client/src/generated/ConnectionStatus.js';
import type { DebugSnapshot } from '../../../tauri-client/src/generated/DebugSnapshot.js';
import type { ObsClientStatus } from '../../../tauri-client/src/generated/ObsClientStatus.js';
import type { PublisherStatus } from '../../../tauri-client/src/generated/PublisherStatus.js';
import type { ReplayStatus } from '../../../tauri-client/src/generated/ReplayStatus.js';
import type { ReplaySummary } from '../../../tauri-client/src/generated/ReplaySummary.js';
import type { SessionInfo } from '../../../tauri-client/src/generated/SessionInfo.js';
import type { UpdateStatus } from '../../../tauri-client/src/generated/UpdateStatus.js';

export const config: AppConfig = {
  client_id: '8f3c2a10-5b7d-4e21-9c44-1d6f0a2b7e90',
  camera_control_enabled: true,
  camera_refuse_while_driving: true,
  server_url: 'https://iengineer.example.com',
  keep_in_tray: false,
  obs_enabled: false,
  obs_url: 'ws://127.0.0.1:4455',
  obs_owner: '',
};

const session: SessionInfo = {
  track_name: 'spa 2024 up',
  track_display_name: 'Circuit de Spa-Francorchamps',
  track_config_name: 'Grand Prix Pits',
  session_type: 'Race',
  session_num: 2,
  car_name: 'BMW M4 GT3',
  wall_clock_time: '14:32:05',
  player_car_idx: 7,
  session_id: 250000001,
  sub_session_id: 70000001,
  fuel_max_ltr: 120,
  max_fuel_pct: 1,
  player_user_id: 100001,
  drivers: [],
  camera_groups: [],
  tire_compounds: [],
};

/** Signed in, publishing, and in a race: everything working. */
export const CLIENT_DRIVING: Record<string, unknown> = {
  'plugin:app|version': '1.6.0',
  update_status: { state: 'upToDate' } satisfies UpdateStatus,
  account_status: {
    state: 'signedIn',
    displayName: 'Jordan Hayes',
    redisTarget: 'iengineer.example.com:6379 as client-8f3c2a10',
  } satisfies AccountStatus,
  get_config: config,
  get_client_info: {
    clientId: config.client_id,
    platform: 'windows',
    cameraSupported: true,
  } satisfies ClientInfo,
  get_iracing_status: 'Connected' satisfies ConnectionStatus,
  get_publisher_status: {
    state: 'connected',
    redisTarget: 'iengineer.example.com:6379 as client-8f3c2a10',
    lastError: null,
    attempt: 0,
    sinceMs: 0,
  } satisfies PublisherStatus,
  get_session_data: session,
  get_replay_status: {
    state: 'idle',
    summary: null,
    positionS: 0,
    durationS: 0,
    speed: 1,
    error: null,
  } satisfies ReplayStatus,
  obs_status: {
    status: 'disabled',
    currentScene: null,
    hasPassword: false,
    serverOutdated: false,
  } satisfies ObsClientStatus,
  autostart_status: false,
  check_redis: true,
  get_debug_snapshot: {
    sessionActive: true,
    sessionId: '70000001:2',
    fuelRemaining: 63.4,
    currentLap: 12,
    trackPosition: 0.41,
    lapTimeDelta: 0.284,
    redisStreamLagMs: 18,
    redisConnected: true,
  } satisfies DebugSnapshot,
};

/** Signed in with iRacing closed: the state the Settings pictures are taken in. */
export const CLIENT_IDLE: Record<string, unknown> = {
  ...CLIENT_DRIVING,
  get_iracing_status: 'Disconnected' satisfies ConnectionStatus,
  get_session_data: null,
  get_debug_snapshot: {
    sessionActive: false,
    sessionId: null,
    fuelRemaining: null,
    currentLap: null,
    trackPosition: null,
    lapTimeDelta: null,
    redisStreamLagMs: null,
    redisConnected: true,
  } satisfies DebugSnapshot,
};

export const recording: ReplaySummary = {
  fileName: 'bmwm4gt3_spa 2024-12-07 14-32-05.ibt',
  trackName: 'Circuit de Spa-Francorchamps',
  carName: 'BMW M4 GT3',
  sessionType: 'Race',
  durationS: 2745,
  tickRate: 60,
  records: 164_700,
  missingUseful: ['PitSvFlags'],
};

/** Nothing is publishing, so there is no Redis connection either. */
export const NOT_CONNECTED: Record<string, unknown> = {
  ...CLIENT_IDLE,
  get_publisher_status: {
    state: 'idle',
    redisTarget: '',
    lastError: null,
    attempt: 0,
    sinceMs: 0,
  } satisfies PublisherStatus,
  get_debug_snapshot: {
    ...(CLIENT_IDLE.get_debug_snapshot as DebugSnapshot),
    redisConnected: false,
  } satisfies DebugSnapshot,
};
