// Camera Pub/Sub constants. Values must match
// apps/tauri-client/src-tauri/src/contracts/camera.rs — a Rust test reads this
// file and fails if they drift.
export const CAMERA_COMMAND_CHANNEL = 'camera:command';
export const CAMERA_ACK_CHANNEL = 'camera:ack';
export const CLIENT_PRESENCE_KEY = 'iracing:client:presence';
export const CAMERA_PROTOCOL_VERSION = 1;
