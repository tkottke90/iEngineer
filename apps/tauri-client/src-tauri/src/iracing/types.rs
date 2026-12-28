use serde::{Deserialize, Serialize};
use ts_rs::TS;

// ── Connection ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
pub enum ConnectionStatus {
    Connected,
    Disconnected,
    Connecting,
}

// ── Session info (parsed from YAML blob) ──────────────────────────────────────

/// Session context parsed from the iRacing session YAML. Shown in the local UI
/// and carried (as `SessionEventPayload`) to the hub on `iracing:events:session`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
pub struct SessionInfo {
    /// WeekendInfo.TrackName — iRacing's internal track id (e.g. "sebring international").
    pub track_name: String,
    /// WeekendInfo.TrackDisplayName — human-readable name, if reported.
    pub track_display_name: Option<String>,
    /// WeekendInfo.TrackConfigName — layout name, if the track has one.
    pub track_config_name: Option<String>,
    pub session_type: String,
    /// The `SessionNum` that `session_type` was read for.
    pub session_num: Option<i32>,
    /// Player's car (CarScreenNameShort of the DriverCarIdx entry).
    pub car_name: String,
    /// HH:MM:SS in local time, captured from system clock at emission
    pub wall_clock_time: String,
    /// Player car index; from DriverInfo.DriverCarIdx (root-level) in session YAML
    pub player_car_idx: u32,
    /// WeekendInfo.SessionID (0 for offline/test sessions).
    pub session_id: u32,
    /// WeekendInfo.SubSessionID (0 for offline/test sessions).
    pub sub_session_id: u32,
    /// DriverInfo.DriverCarFuelMaxLtr — tank capacity in litres, if reported.
    pub fuel_max_ltr: Option<f32>,
    /// DriverInfo.DriverCarMaxFuelPct — BoP fuel limit as a 0–1 fraction, if reported.
    pub max_fuel_pct: Option<f32>,
    /// DriverInfo.DriverUserID — iRacing customer id of the player, if reported (positive only).
    pub player_user_id: Option<i32>,
    pub drivers: Vec<SessionDriver>,
    pub camera_groups: Vec<CameraGroup>,
    /// DriverInfo.DriverTires — the compounds `CarIdxTireCompound` indexes into.
    pub tire_compounds: Vec<TireCompound>,
}

/// One entry of DriverInfo.Drivers.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub struct SessionDriver {
    pub car_idx: u32,
    pub user_name: String,
    /// Display number as a string; leading zeros are significant ("007" ≠ "7").
    pub car_number: String,
    pub team_name: String,
    pub car_class_id: u32,
    pub car_class_short_name: String,
    pub car_screen_name: String,
    pub is_spectator: bool,
    pub is_pace_car: bool,
    /// v1.1 — DriverInfo.Drivers[].AbbrevName, e.g. "Driver, J".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub abbrev_name: Option<String>,
    /// v1.1 — IRating (absent for AI/pace car or when iRacing omits it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub irating: Option<i32>,
    /// v1.1 — LicString, display-ready, e.g. "A 3.41".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub license_string: Option<String>,
    /// v1.1 — LicSubLevel: safety rating × 100 (341 = 3.41).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub license_sub_level: Option<i32>,
    /// v1.2 — UserID: iRacing customer id (positive only; the pace car's -1 is omitted).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub user_id: Option<i32>,
}

/// One entry of CameraInfo.Groups. Group numbers differ per track/session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub struct CameraGroup {
    pub group_num: u32,
    pub group_name: String,
}

/// One entry of DriverInfo.DriverTires: `CarIdxTireCompound` holds the index.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "packages/types/src/generated/")]
pub struct TireCompound {
    pub index: u32,
    pub name: String,
}

// ── Telemetry types ───────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
pub enum VarType {
    Char,
    Bool,
    Int,
    Bitfield,
    Float,
    Double,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
pub enum TelemetryValue {
    Float(f32),
    Double(f64),
    Int(i32),
    Bool(bool),
    Bitfield(u32),
    Char(String),
    FloatArray(Vec<f32>),
    IntArray(Vec<i32>),
    Unavailable,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
pub struct TelemetryField {
    pub name: String,
    pub description: String,
    pub unit: String,
    pub var_type: VarType,
    pub value: TelemetryValue,
}

// ── C-layout structs (shared memory) ─────────────────────────────────────────

#[repr(C)]
pub struct IrsdkHeader {
    pub ver: i32,
    pub status: i32,
    pub tick_rate: i32,
    pub session_info_update: i32,
    pub session_info_len: i32,
    pub session_info_offset: i32,
    pub num_vars: i32,
    pub var_header_offset: i32,
    pub num_buf: i32,
    pub buf_len: i32,
    pub pad: [i32; 2],
    pub var_buf: [IrsdkVarBuf; 4],
}

#[repr(C)]
pub struct IrsdkVarBuf {
    pub tick_count: i32,
    pub buf_offset: i32,
    pub pad: [i32; 2],
}

#[repr(C)]
pub struct IrsdkVarHeader {
    pub var_type: i32,
    pub offset: i32,
    pub count: i32,
    pub count_as_time: u8,
    pub pad: [u8; 3],
    pub name: [u8; 32],
    pub desc: [u8; 64],
    pub unit: [u8; 32],
}
