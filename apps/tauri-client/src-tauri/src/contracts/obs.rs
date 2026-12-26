//! OBS control over Redis Pub/Sub (v1). See Docs/Specs/contracts/obs.md.
//!
//! Every channel is per client (`<prefix>:<clientId>`), and a client's Redis user may touch only its own.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const OBS_COMMAND_PREFIX: &str = "obs:command";
pub const OBS_ACK_PREFIX: &str = "obs:ack";
pub const OBS_STATE_PREFIX: &str = "obs:state";
/// State is republished this often; the server drops it after `OBS_STATE_TTL_SECS` of silence.
pub const OBS_STATE_REFRESH_SECS: u64 = 2;
// The server applies it; declared here so obs.ts is checked against it.
#[allow(dead_code)]
pub const OBS_STATE_TTL_SECS: u64 = 6;
pub const OBS_PROTOCOL_VERSION: u32 = 1;
/// The range OBS accepts for a transition's duration.
pub const OBS_MIN_DURATION_MS: u32 = 50;
pub const OBS_MAX_DURATION_MS: u32 = 20_000;
const MAX_NAME_LEN: usize = 1024;

pub fn command_channel(client_id: &str) -> String {
    format!("{OBS_COMMAND_PREFIX}:{client_id}")
}

pub fn ack_channel(client_id: &str) -> String {
    format!("{OBS_ACK_PREFIX}:{client_id}")
}

pub fn state_channel(client_id: &str) -> String {
    format!("{OBS_STATE_PREFIX}:{client_id}")
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "snake_case")]
pub enum ObsStatus {
    /// The user has not turned OBS control on for this client.
    #[default]
    Disabled,
    Connecting,
    Unreachable,
    /// OBS refused the password; the client waits for the settings to change.
    AuthFailed,
    /// Not obs-websocket 5.x.
    Incompatible,
    Connected,
}

impl ObsStatus {
    /// The wire name, also the ack reason when the status stops a command.
    pub fn as_str(self) -> &'static str {
        match self {
            ObsStatus::Disabled => "disabled",
            ObsStatus::Connecting => "connecting",
            ObsStatus::Unreachable => "unreachable",
            ObsStatus::AuthFailed => "auth_failed",
            ObsStatus::Incompatible => "incompatible",
            ObsStatus::Connected => "connected",
        }
    }
}

/// `obs:state:<clientId>` payload. The lists are empty unless `status` is `connected`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ObsState {
    pub v: u32,
    pub status: ObsStatus,
    pub computer_name: String,
    pub current_scene: Option<String>,
    /// In the order OBS lists them, top first.
    pub scenes: Vec<String>,
    pub transitions: Vec<String>,
    pub current_transition: Option<String>,
    /// Null for a transition with a fixed duration, such as Cut.
    pub transition_duration_ms: Option<u32>,
}

/// `obs:command:<clientId>` payload, published by the server.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ObsCommand {
    pub v: u32,
    /// Correlates the ack; unique per command (UUID).
    pub id: String,
    pub scene: String,
    /// Selected in OBS before switching; absent keeps OBS's selection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub transition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub duration_ms: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "snake_case")]
pub enum ObsAckStatus {
    Applied,
    Rejected,
}

/// `obs:ack:<clientId>` payload, one per command.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ObsAck {
    pub v: u32,
    /// The command id, or "" if the command was too malformed to read one.
    pub id: String,
    pub status: ObsAckStatus,
    /// OBS's reason, or the `ObsStatus` that stopped the command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reason: Option<String>,
}

/// Why a command was rejected. `id` is empty when it could not be read.
#[derive(Debug, Clone, PartialEq)]
pub struct Rejection {
    pub id: String,
    pub reason: String,
}

fn name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= MAX_NAME_LEN
}

pub fn parse_command(raw: &str) -> Result<ObsCommand, Rejection> {
    let reject = |id: &str, reason: &str| Rejection { id: id.to_string(), reason: reason.to_string() };
    let value: serde_json::Value = serde_json::from_str(raw).map_err(|_| reject("", "invalid JSON"))?;
    let id = value
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .unwrap_or("")
        .to_string();
    if value.get("v").and_then(|v| v.as_u64()) != Some(OBS_PROTOCOL_VERSION as u64) {
        return Err(reject(&id, "unsupported protocol version"));
    }
    if id.is_empty() {
        return Err(reject("", "missing or invalid id"));
    }
    let cmd: ObsCommand = serde_json::from_value(value).map_err(|_| reject(&id, "invalid command"))?;
    if !name_ok(&cmd.scene) {
        return Err(reject(&id, "invalid scene name"));
    }
    if cmd.transition.as_deref().is_some_and(|t| !name_ok(t)) {
        return Err(reject(&id, "invalid transition name"));
    }
    if cmd.duration_ms.is_some_and(|d| !(OBS_MIN_DURATION_MS..=OBS_MAX_DURATION_MS).contains(&d)) {
        return Err(reject(&id, "duration out of range"));
    }
    Ok(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd(overrides: serde_json::Value) -> String {
        let mut base = serde_json::json!({ "v": 1, "id": "abc", "scene": "Race Cam" });
        for (k, v) in overrides.as_object().unwrap() {
            base[k] = v.clone();
        }
        base.to_string()
    }

    #[test]
    fn valid_command_parses() {
        let c = parse_command(&cmd(serde_json::json!({"transition": "Fade", "durationMs": 300}))).unwrap();
        assert_eq!((c.scene.as_str(), c.transition.as_deref(), c.duration_ms), ("Race Cam", Some("Fade"), Some(300)));
    }

    #[test]
    fn rejection_table() {
        let cases = [
            (serde_json::json!({"v": 2}), "abc", "unsupported protocol version"),
            (serde_json::json!({"id": ""}), "", "missing or invalid id"),
            (serde_json::json!({"scene": ""}), "abc", "invalid scene name"),
            (serde_json::json!({"scene": 3}), "abc", "invalid command"),
            (serde_json::json!({"transition": ""}), "abc", "invalid transition name"),
            (serde_json::json!({"durationMs": 49}), "abc", "duration out of range"),
            (serde_json::json!({"durationMs": 20001}), "abc", "duration out of range"),
        ];
        for (overrides, id, reason) in cases {
            let err = parse_command(&cmd(overrides.clone())).unwrap_err();
            assert_eq!((err.id.as_str(), err.reason.as_str()), (id, reason), "{overrides}");
        }
        assert_eq!(parse_command("{nope").unwrap_err().reason, "invalid JSON");
    }

    #[test]
    fn channels_are_per_client() {
        assert_eq!(command_channel("c1"), "obs:command:c1");
        assert_eq!(ack_channel("c1"), "obs:ack:c1");
        assert_eq!(state_channel("c1"), "obs:state:c1");
    }

    /// packages/types/src/obs.ts mirrors these constants for the server; fail if the two drift apart.
    #[test]
    fn typescript_constants_match() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/types/src/obs.ts");
        let ts = std::fs::read_to_string(path).expect("read packages/types/src/obs.ts");
        for (name, value) in [
            ("OBS_COMMAND_PREFIX", format!("'{OBS_COMMAND_PREFIX}'")),
            ("OBS_ACK_PREFIX", format!("'{OBS_ACK_PREFIX}'")),
            ("OBS_STATE_PREFIX", format!("'{OBS_STATE_PREFIX}'")),
            ("OBS_STATE_TTL_SECS", OBS_STATE_TTL_SECS.to_string()),
            ("OBS_PROTOCOL_VERSION", OBS_PROTOCOL_VERSION.to_string()),
            ("OBS_MIN_DURATION_MS", OBS_MIN_DURATION_MS.to_string()),
            ("OBS_MAX_DURATION_MS", "20_000".to_string()),
        ] {
            let line = format!("export const {name} = {value};");
            assert!(ts.contains(&line), "obs.ts is missing `{line}`");
        }
        assert_eq!(OBS_MAX_DURATION_MS, 20_000);
    }
}
