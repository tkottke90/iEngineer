import type { ConnectionEventPayload, SessionEventPayload } from './contracts.js';

/** `iracing:events:connection` payload (generated from Rust). */
export type ConnectionEvent = ConnectionEventPayload;
/** `iracing:events:session` payload (generated from Rust). */
export type SessionEvent = SessionEventPayload;

export function isConnectionEvent(v: unknown): v is ConnectionEvent {
  if (typeof v !== 'object' || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    (obj['status'] === 'Connected' || obj['status'] === 'Disconnected') &&
    typeof obj['ts'] === 'number'
  );
}

export function isSessionEvent(v: unknown): v is SessionEvent {
  if (typeof v !== 'object' || v === null) return false;
  const obj = v as Record<string, unknown>;
  if (typeof obj['active'] !== 'boolean') return false;
  if (typeof obj['ts'] !== 'number') return false;
  if (obj['active']) {
    // When active=true, the v0 detail fields must be present and correct types.
    // v1 additions (ids, drivers, camera groups, fuel capacity) are optional so
    // payloads from older clients still validate.
    if (typeof obj['track_name'] !== 'string') return false;
    if (typeof obj['player_car_name'] !== 'string') return false;
    if (typeof obj['player_car_idx'] !== 'number') return false;
    if (typeof obj['session_type'] !== 'string') return false;
    if (typeof obj['wall_clock_time'] !== 'string') return false;
  }
  return true;
}
