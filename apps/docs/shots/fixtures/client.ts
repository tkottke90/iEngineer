/** The desktop client's answers, typed with what the Rust side generates for it. */
import type { AccountStatus } from '../../../tauri-client/src/generated/AccountStatus.js';
import type { AppConfig } from '../../../tauri-client/src/generated/AppConfig.js';
import type { ClientInfo } from '../../../tauri-client/src/generated/ClientInfo.js';
import type { ConnectionStatus } from '../../../tauri-client/src/generated/ConnectionStatus.js';
import type { DebugSnapshot } from '../../../tauri-client/src/generated/DebugSnapshot.js';
import type { PublisherStatus } from '../../../tauri-client/src/generated/PublisherStatus.js';
import type { SessionInfo } from '../../../tauri-client/src/generated/SessionInfo.js';
import type { UpdateStatus } from '../../../tauri-client/src/generated/UpdateStatus.js';

const config: AppConfig = {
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
  // iRacing's internal id, which is what the Status page shows.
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
  get_replay_status: null,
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
