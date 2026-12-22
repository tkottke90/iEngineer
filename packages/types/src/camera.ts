// Camera Pub/Sub constants. Values must match
// apps/tauri-client/src-tauri/src/contracts/camera.rs — a Rust test reads this
// file and fails if they drift.
export const CAMERA_COMMAND_CHANNEL = 'camera:command';
export const CAMERA_ACK_CHANNEL = 'camera:ack';
// Each client writes `${CLIENT_PRESENCE_PREFIX}:<clientId>`; list them with SCAN.
export const CLIENT_PRESENCE_PREFIX = 'iracing:client:presence';
// Ack reasons that carry meaning for the server's outcomes.
export const REASON_DISABLED = 'disabled';
export const REASON_DRIVING = 'driving';
export const CAMERA_PROTOCOL_VERSION = 1;
