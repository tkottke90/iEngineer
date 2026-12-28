//! Payloads written to the `iracing:events:*` streams as a single `payload`
//! JSON field. See Docs/Specs/contracts/redis-streams.md.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::iracing::types::{CameraGroup, SessionDriver, SessionInfo, TireCompound};

pub const CONN_EVENT_STREAM: &str = "iracing:events:connection";
pub const SESSION_EVENT_STREAM: &str = "iracing:events:session";

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub enum IracingConnectionState {
    Connected,
    Disconnected,
}

/// `iracing:events:connection` — emitted on iRacing connect/disconnect and as a
/// snapshot whenever the publisher (re)connects to Redis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub struct ConnectionEventPayload {
    pub status: IracingConnectionState,
    /// Unix epoch milliseconds.
    #[ts(type = "number")]
    pub ts: u64,
    /// The publishing client (`AppConfig.client_id`).
    pub client_id: String,
}

/// `iracing:events:session` — emitted whenever the session YAML changes, on
/// iRacing disconnect (`active: false`), and as a snapshot on Redis reconnect.
///
/// v1 fields are all present when `active` is true; the session-detail fields
/// are omitted when `active` is false.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub struct SessionEventPayload {
    pub active: bool,
    /// Unix epoch milliseconds.
    #[ts(type = "number")]
    pub ts: u64,
    /// The publishing client (`AppConfig.client_id`).
    pub client_id: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub track_name: Option<String>,
    /// v1.1 — WeekendInfo.TrackDisplayName.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub track_display_name: Option<String>,
    /// v1.1 — WeekendInfo.TrackConfigName.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub track_config_name: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub player_car_name: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub player_car_idx: Option<u32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_type: Option<String>,
    /// v1.4: the `SessionNum` that `session_type` describes.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_num: Option<i32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub wall_clock_time: Option<String>,
    /// WeekendInfo.SessionID (0 offline).
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session_id: Option<u32>,
    /// WeekendInfo.SubSessionID (0 offline).
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sub_session_id: Option<u32>,
    /// Tank capacity in litres.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub fuel_max_ltr: Option<f32>,
    /// BoP fuel limit as a 0–1 fraction of `fuel_max_ltr`.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub max_fuel_pct: Option<f32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub drivers: Option<Vec<SessionDriver>>,
    /// v1.2 — DriverInfo.DriverUserID: the player's iRacing customer id.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub player_user_id: Option<i32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub camera_groups: Option<Vec<CameraGroup>>,
    /// v1.3 — DriverInfo.DriverTires: the names `CarIdxTireCompound` indexes into.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tire_compounds: Option<Vec<TireCompound>>,
}

impl SessionEventPayload {
    pub fn from_session(session: &Option<SessionInfo>, ts: u64, client_id: &str) -> Self {
        match session {
            None => Self {
                active: false,
                ts,
                client_id: client_id.to_string(),
                track_name: None,
                track_display_name: None,
                track_config_name: None,
                player_car_name: None,
                player_car_idx: None,
                session_type: None,
                session_num: None,
                wall_clock_time: None,
                session_id: None,
                sub_session_id: None,
                fuel_max_ltr: None,
                max_fuel_pct: None,
                player_user_id: None,
                drivers: None,
                camera_groups: None,
                tire_compounds: None,
            },
            Some(s) => Self {
                active: true,
                ts,
                client_id: client_id.to_string(),
                track_name: Some(s.track_name.clone()),
                track_display_name: s.track_display_name.clone(),
                track_config_name: s.track_config_name.clone(),
                player_car_name: Some(s.car_name.clone()),
                player_car_idx: Some(s.player_car_idx),
                session_type: Some(s.session_type.clone()),
                session_num: s.session_num,
                wall_clock_time: Some(s.wall_clock_time.clone()),
                session_id: Some(s.session_id),
                sub_session_id: Some(s.sub_session_id),
                fuel_max_ltr: s.fuel_max_ltr,
                max_fuel_pct: s.max_fuel_pct,
                player_user_id: s.player_user_id,
                drivers: Some(s.drivers.clone()),
                camera_groups: Some(s.camera_groups.clone()),
                tire_compounds: Some(s.tire_compounds.clone()),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inactive_session_omits_detail_fields() {
        let json = serde_json::to_string(&SessionEventPayload::from_session(&None, 5, "c1")).unwrap();
        assert_eq!(json, r#"{"active":false,"ts":5,"client_id":"c1"}"#);
    }

    #[test]
    fn active_session_round_trips() {
        let info = SessionInfo {
            track_name: "Okayama".into(),
            track_display_name: None,
            track_config_name: None,
            session_type: "Race".into(),
            session_num: Some(2),
            car_name: "MX-5".into(),
            wall_clock_time: "12:00:00".into(),
            player_car_idx: 3,
            session_id: 10,
            sub_session_id: 20,
            fuel_max_ltr: Some(40.0),
            max_fuel_pct: None,
            player_user_id: Some(841653),
            drivers: vec![],
            camera_groups: vec![CameraGroup { group_num: 9, group_name: "TV1".into() }],
            tire_compounds: vec![TireCompound { index: 0, name: "Hard".into() }],
        };
        let payload = SessionEventPayload::from_session(&Some(info), 7, "c1");
        let json = serde_json::to_string(&payload).unwrap();
        assert!(json.contains(r#""sub_session_id":20"#));
        assert!(json.contains(r#""tire_compounds":[{"index":0,"name":"Hard"}]"#));
        assert!(!json.contains("max_fuel_pct"), "None fields are omitted");
        assert!(json.contains(r#""player_user_id":841653"#));
        let back: SessionEventPayload = serde_json::from_str(&json).unwrap();
        assert_eq!(back, payload);
    }

    #[test]
    fn connection_status_serializes_as_pascal_case() {
        let json = serde_json::to_string(&ConnectionEventPayload {
            status: IracingConnectionState::Connected,
            ts: 1,
            client_id: "c1".into(),
        })
        .unwrap();
        assert_eq!(json, r#"{"status":"Connected","ts":1,"client_id":"c1"}"#);
    }
}
