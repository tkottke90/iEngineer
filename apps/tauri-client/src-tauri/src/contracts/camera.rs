//! Camera control over Redis Pub/Sub (v1). See Docs/Specs/contracts/camera.md.
//!
//! Several clients can be connected. Every subscriber sees every command, but a
//! command names its target (`targetClientId`) and only that client answers it.
//! Presence (one key per client) lets the hub tell "no client" from "client
//! ignored the command", and carries whether the client accepts commands at all.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const CAMERA_COMMAND_CHANNEL: &str = "camera:command";
pub const CAMERA_ACK_CHANNEL: &str = "camera:ack";
/// Each client writes `<prefix>:<clientId>`; the hub lists them with SCAN.
pub const CLIENT_PRESENCE_PREFIX: &str = "iracing:client:presence";
/// Ack reasons the hub maps to its own outcomes.
pub const REASON_DISABLED: &str = "disabled";
pub const REASON_DRIVING: &str = "driving";
/// Presence is refreshed every `PRESENCE_REFRESH_SECS` and expires after
/// `PRESENCE_TTL_SECS`, so a crashed client disappears within the TTL.
pub const PRESENCE_REFRESH_SECS: u64 = 2;
pub const PRESENCE_TTL_SECS: u64 = 6;
pub const CAMERA_PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub enum CameraAction {
    /// iRacing `CamSwitchNum`: follow a car by its displayed number.
    #[serde(rename = "switch_num")]
    SwitchNum,
    /// iRacing `CamSetState`: show its on-screen interface.
    #[serde(rename = "show_ui")]
    ShowUi,
    /// iRacing `CamSetState`: hide its on-screen interface.
    #[serde(rename = "hide_ui")]
    HideUi,
    /// Follow whatever car iRacing picks for `follow`.
    #[serde(rename = "follow")]
    Follow,
}

/// What iRacing picks the followed car by (`irsdk_csMode`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "snake_case")]
pub enum CameraTarget {
    Exciting,
    Incident,
}

/// `camera:command` payload, published by the hub.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct CameraCommand {
    pub v: u32,
    /// Correlates the ack; unique per command (UUID).
    pub id: String,
    /// The one client that acts on this command (`ClientPresence.clientId`).
    pub target_client_id: String,
    /// Hub wall clock, Unix ms. Informational only — clocks may differ.
    #[ts(type = "number")]
    pub issued_at: u64,
    pub action: CameraAction,
    /// Displayed car number, 1–3 digits. Leading zeros are significant. `switch_num` only, as are `group` and `camera`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub car_number: Option<String>,
    /// `follow` only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub follow: Option<CameraTarget>,
    /// CameraInfo group number from the current session (`switch_num` and `follow`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub group: Option<u32>,
    /// Camera within the group; 0 = let iRacing pick the active camera.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub camera: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "snake_case")]
pub enum CameraAckStatus {
    /// The broadcast message was sent to iRacing.
    Applied,
    /// The command failed validation (shape, range, unknown car/group, no session).
    Rejected,
    /// This client cannot switch cameras (non-Windows build).
    Unsupported,
    /// Sending the broadcast message failed.
    Error,
}

/// `camera:ack` payload, published by the Tauri client for every command it receives.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct CameraAck {
    pub v: u32,
    /// The command id, or "" if the command was too malformed to read one.
    pub id: String,
    pub status: CameraAckStatus,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reason: Option<String>,
    pub client_id: String,
    #[ts(type = "number")]
    pub ts: u64,
}

/// Value of the `iracing:client:presence:<clientId>` key (JSON, with a TTL).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ClientPresence {
    pub v: u32,
    pub client_id: String,
    /// `std::env::consts::OS`, e.g. "windows", "macos".
    pub platform: String,
    pub camera_supported: bool,
    /// The user has turned camera control on for this client (opt-in, off by default).
    pub camera_enabled: bool,
    /// The driver is in the car right now (`IsOnTrack`).
    pub in_car: bool,
    pub iracing_connected: bool,
    /// iRacing's on-screen interface is showing; absent while it has not said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ui_visible: Option<bool>,
    /// This client takes `follow`; absent from one that does not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub follow_supported: Option<bool>,
    #[ts(type = "number")]
    pub ts: u64,
}

/// Why a command was rejected. `id` is set when it could be read.
#[derive(Debug, Clone, PartialEq)]
pub struct Rejection {
    pub id: Option<String>,
    pub reason: String,
}

fn reject(id: Option<&str>, reason: impl Into<String>) -> Rejection {
    Rejection {
        id: id.map(str::to_string),
        reason: reason.into(),
    }
}

/// Parse and validate a raw `camera:command` message. Session-dependent checks
/// (is the car/group in the current session?) are done by the listener.
pub fn presence_key(client_id: &str) -> String {
    format!("{CLIENT_PRESENCE_PREFIX}:{client_id}")
}

pub fn parse_command(raw: &str) -> Result<CameraCommand, Rejection> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|_| reject(None, "invalid JSON"))?;
    let id = value
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .map(str::to_string);
    let id_ref = id.as_deref();

    match value.get("v").and_then(|v| v.as_u64()) {
        Some(v) if v == CAMERA_PROTOCOL_VERSION as u64 => {}
        Some(v) => return Err(reject(id_ref, format!("unsupported protocol version {v}"))),
        None => return Err(reject(id_ref, "missing protocol version")),
    }
    if id.is_none() {
        return Err(reject(None, "missing or invalid id"));
    }

    let cmd: CameraCommand = serde_json::from_value(value)
        .map_err(|e| reject(id_ref, format!("invalid command: {e}")))?;

    if cmd.target_client_id.is_empty() || cmd.target_client_id.len() > 64 {
        return Err(reject(id_ref, "targetClientId must be 1–64 characters"));
    }
    match cmd.action {
        CameraAction::ShowUi | CameraAction::HideUi => return Ok(cmd),
        CameraAction::Follow if cmd.follow.is_none() => {
            return Err(reject(id_ref, "follow is required"))
        }
        CameraAction::Follow => {
            if !cmd.group.is_some_and(|g| g > 0 && g <= u16::MAX as u32) {
                return Err(reject(id_ref, "group out of range"));
            }
            if cmd.camera.is_some_and(|c| c > u16::MAX as u32) {
                return Err(reject(id_ref, "camera out of range"));
            }
            return Ok(cmd);
        }
        CameraAction::SwitchNum => {}
    }
    let n = cmd.car_number.as_deref().unwrap_or("");
    if n.is_empty() || n.len() > 3 || !n.chars().all(|c| c.is_ascii_digit()) {
        return Err(reject(id_ref, "carNumber must be 1–3 digits"));
    }
    if !cmd.group.is_some_and(|g| g > 0 && g <= u16::MAX as u32) {
        return Err(reject(id_ref, "group out of range"));
    }
    if !cmd.camera.is_some_and(|c| c <= u16::MAX as u32) {
        return Err(reject(id_ref, "camera out of range"));
    }
    Ok(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd(overrides: serde_json::Value) -> String {
        let mut base = serde_json::json!({
            "v": 1, "id": "abc", "targetClientId": "c1", "issuedAt": 1, "action": "switch_num",
            "carNumber": "007", "group": 9, "camera": 0
        });
        for (k, v) in overrides.as_object().unwrap() {
            if v.is_null() {
                base.as_object_mut().unwrap().remove(k);
            } else {
                base[k] = v.clone();
            }
        }
        base.to_string()
    }

    #[test]
    fn valid_command_parses() {
        let c = parse_command(&cmd(serde_json::json!({}))).unwrap();
        assert_eq!(c.car_number.as_deref(), Some("007"));
        assert_eq!(c.group, Some(9));
        assert_eq!(c.action, CameraAction::SwitchNum);
    }

    #[test]
    fn rejection_table() {
        let cases = [
            (serde_json::json!({"v": 2}), Some("abc"), "unsupported protocol version 2"),
            (serde_json::json!({"v": null}), Some("abc"), "missing protocol version"),
            (serde_json::json!({"id": ""}), None, "missing or invalid id"),
            (serde_json::json!({"carNumber": "1234"}), Some("abc"), "carNumber must be 1–3 digits"),
            (serde_json::json!({"carNumber": "1a"}), Some("abc"), "carNumber must be 1–3 digits"),
            (serde_json::json!({"carNumber": ""}), Some("abc"), "carNumber must be 1–3 digits"),
            (serde_json::json!({"targetClientId": ""}), Some("abc"), "targetClientId must be 1–64 characters"),
            (serde_json::json!({"group": 0}), Some("abc"), "group out of range"),
            (serde_json::json!({"group": 70000}), Some("abc"), "group out of range"),
            (serde_json::json!({"camera": 70000}), Some("abc"), "camera out of range"),
        ];
        for (overrides, id, reason) in cases {
            let err = parse_command(&cmd(overrides.clone())).unwrap_err();
            assert_eq!(err.id.as_deref(), id, "{overrides}");
            assert_eq!(err.reason, reason, "{overrides}");
        }
    }

    #[test]
    fn ui_commands_need_no_car() {
        for (action, expected) in [("show_ui", CameraAction::ShowUi), ("hide_ui", CameraAction::HideUi)] {
            let raw = cmd(serde_json::json!({
                "action": action, "carNumber": null, "group": null, "camera": null
            }));
            assert_eq!(parse_command(&raw).unwrap().action, expected);
        }
    }

    #[test]
    fn follow_needs_a_target_and_a_group_but_no_car() {
        let raw = cmd(serde_json::json!({"action": "follow", "follow": "incident", "carNumber": null}));
        assert_eq!(parse_command(&raw).unwrap().follow, Some(CameraTarget::Incident));
        let raw = cmd(serde_json::json!({"action": "follow", "carNumber": null}));
        assert_eq!(parse_command(&raw).unwrap_err().reason, "follow is required");
    }

    #[test]
    fn unknown_action_and_bad_json_are_rejected() {
        let err = parse_command(&cmd(serde_json::json!({"action": "switch_pos"}))).unwrap_err();
        assert_eq!(err.id.as_deref(), Some("abc"));
        assert!(err.reason.starts_with("invalid command"));
        assert_eq!(parse_command("{nope").unwrap_err(), reject(None, "invalid JSON"));
    }

    /// packages/types/src/camera.ts mirrors these constants for the hub; fail
    /// if the two drift apart.
    #[test]
    fn typescript_constants_match() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/types/src/camera.ts");
        let ts = std::fs::read_to_string(path).expect("read packages/types/src/camera.ts");
        for (name, value) in [
            ("CAMERA_COMMAND_CHANNEL", format!("'{CAMERA_COMMAND_CHANNEL}'")),
            ("CAMERA_ACK_CHANNEL", format!("'{CAMERA_ACK_CHANNEL}'")),
            ("CLIENT_PRESENCE_PREFIX", format!("'{CLIENT_PRESENCE_PREFIX}'")),
            ("REASON_DISABLED", format!("'{REASON_DISABLED}'")),
            ("REASON_DRIVING", format!("'{REASON_DRIVING}'")),
            ("CAMERA_PROTOCOL_VERSION", CAMERA_PROTOCOL_VERSION.to_string()),
        ] {
            let line = format!("export const {name} = {value};");
            assert!(ts.contains(&line), "camera.ts is missing `{line}`");
        }
    }

    #[test]
    fn presence_key_is_per_client() {
        assert_eq!(presence_key("c1"), "iracing:client:presence:c1");
    }

    #[test]
    fn missing_target_is_rejected_with_the_command_id() {
        let err = parse_command(&cmd(serde_json::json!({"targetClientId": null}))).unwrap_err();
        assert_eq!(err.id.as_deref(), Some("abc"));
        assert!(err.reason.starts_with("invalid command"));
    }

    #[test]
    fn ack_wire_shape() {
        let ack = CameraAck {
            v: 1,
            id: "abc".into(),
            status: CameraAckStatus::Unsupported,
            reason: None,
            client_id: "c1".into(),
            ts: 2,
        };
        assert_eq!(
            serde_json::to_string(&ack).unwrap(),
            r#"{"v":1,"id":"abc","status":"unsupported","clientId":"c1","ts":2}"#
        );
    }
}
