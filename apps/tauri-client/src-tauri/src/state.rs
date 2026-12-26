use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tokio::sync::watch;
use ts_rs::TS;

use crate::iracing::types::{ConnectionStatus, SessionInfo, TelemetryField};

/// Persisted client configuration (`{app_data_dir}/config.json`).
///
/// Unknown keys from older configs (voice, LLM, hotkey, logging settings) are
/// ignored on load and dropped on the next save.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
pub struct AppConfig {
    /// Stable identity for presence and camera acks. Generated on first launch
    /// (`ensure_client_id`); not user-editable.
    #[serde(default)]
    pub client_id: String,
    /// Opt-in: accept `camera:command` from the hub. Off by default, because
    /// anything that can write to Redis could otherwise move this client's view.
    #[serde(default)]
    pub camera_control_enabled: bool,
    /// While the driver is in the car, refuse camera commands even when enabled.
    #[serde(default = "default_true")]
    pub camera_refuse_while_driving: bool,
    /// The iEngineer server's address (its `api.publicUrl`), for desktop sign-in. Empty until the user enters it.
    #[serde(default)]
    pub server_url: String,
    /// Opt-in: closing the window hides it to the system tray instead of quitting. Off by default.
    #[serde(default)]
    pub keep_in_tray: bool,
    /// Opt-in: connect to the user's OBS and let them control it from the web app. Off by default.
    #[serde(default)]
    pub obs_enabled: bool,
    /// obs-websocket's address. Its password is in the OS keychain, not here.
    #[serde(default = "default_obs_url")]
    pub obs_url: String,
    /// The account (token `sub`) that set OBS control up on this PC; empty when nobody has.
    #[serde(default)]
    pub obs_owner: String,
}

fn default_obs_url() -> String {
    crate::obs::DEFAULT_URL.into()
}

fn default_true() -> bool {
    true
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            client_id: String::new(),
            camera_control_enabled: false,
            camera_refuse_while_driving: true,
            server_url: String::new(),
            keep_in_tray: false,
            obs_enabled: false,
            obs_url: default_obs_url(),
            obs_owner: String::new(),
        }
    }
}

/// The server address as an origin (`https://iengineer.example`), or empty when none is given. Error strings are
/// user-facing.
pub fn normalize_server_url(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    let url = url::Url::parse(raw).map_err(|_| "Server URL must be an address like https://iengineer.example".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("Server URL must start with http:// or https://".into());
    }
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        return Err("Server URL must be just the address, with no path".into());
    }
    Ok(url.origin().ascii_serialization())
}

impl AppConfig {
    /// Assign a client id if none is set. Returns true if one was generated
    /// (the caller should persist the config).
    pub fn ensure_client_id(&mut self) -> bool {
        if self.client_id.is_empty() {
            self.client_id = uuid::Uuid::new_v4().to_string();
            true
        } else {
            false
        }
    }

    pub fn path_in(dir: &Path) -> PathBuf {
        dir.join("config.json")
    }

    /// Load the persisted config, falling back to defaults on a missing file
    /// (first run) or unparseable JSON (corrupted file — logged, not fatal).
    pub fn load_from(dir: &Path) -> Self {
        match std::fs::read_to_string(Self::path_in(dir)) {
            Ok(raw) => serde_json::from_str(&raw).unwrap_or_else(|e| {
                tracing::warn!(error = %e, "config.json unparseable — using defaults");
                Self::default()
            }),
            Err(_) => Self::default(),
        }
    }

    /// Persist to `{dir}/config.json`. Error strings are user-facing.
    pub fn save_to(&self, dir: &Path) -> Result<(), String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("Cannot write to config file: {e}"))?;
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Cannot serialize config: {e}"))?;
        std::fs::write(Self::path_in(dir), json)
            .map_err(|e| format!("Cannot write to config file: {e}"))
    }
}

/// Redis publisher connection state, for the Live view. Mirrored by the
/// `redis://publisher-status` event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct PublisherStatus {
    /// "idle" (not signed in) | "connecting" | "connected" | "backoff"
    pub state: String,
    /// `host:port as <user>`, never the password; empty while idle.
    pub redis_target: String,
    pub last_error: Option<String>,
    /// Consecutive failed connect attempts (0 when connected).
    pub attempt: u32,
    #[ts(type = "number")]
    pub since_ms: u64,
}

impl Default for PublisherStatus {
    fn default() -> Self {
        Self {
            state: "idle".into(),
            redis_target: String::new(),
            last_error: None,
            attempt: 0,
            since_ms: 0,
        }
    }
}

/// Static facts about this client, for the Live view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    pub client_id: String,
    pub platform: String,
    pub camera_supported: bool,
}

pub struct AppState {
    pub config: Mutex<AppConfig>,
    pub field_cache: Mutex<Vec<TelemetryField>>,
    pub watchlist: Mutex<Vec<String>>,
    pub current_session: Mutex<Option<SessionInfo>>,
    pub iracing_status: watch::Sender<ConnectionStatus>,
    // Kept alive so watch::Sender::send() does not fail with "no receivers".
    _iracing_status_rx: watch::Receiver<ConnectionStatus>,
    /// Notifies subscribers when the session changes (watcher.rs sends here).
    pub session_watch_tx: watch::Sender<Option<SessionInfo>>,
    _session_watch_rx: watch::Receiver<Option<SessionInfo>>,
    /// The Redis connection URL built from the server-issued credentials (with the password: never log it), or empty
    /// while signed out. Redis-backed tasks subscribe, idle while it is empty and reconnect when it changes.
    pub redis_url_watch_tx: watch::Sender<String>,
    _redis_url_rx: watch::Receiver<String>,
    /// Debug-panel observability state, written by the 1 Hz debug loop.
    pub debug: std::sync::Arc<crate::telemetry::debug_snapshot::DebugShared>,
    pub publisher_status: Mutex<PublisherStatus>,
    /// The driver is in the car (`IsOnTrack`), written by the publisher on every
    /// tick. Camera presence and the camera guard read it.
    pub in_car: std::sync::atomic::AtomicBool,
    /// iRacing's `CamCameraState`, written with `in_car`; `None` until it is read.
    pub camera_state: Mutex<Option<u32>>,
    /// The `.ibt` replay in progress, if any. While it is set, the watcher and
    /// publisher read it instead of iRacing's shared memory.
    pub replay: Mutex<Option<crate::replay::ActiveReplay>>,
    /// Bumped when a replay starts or is cleared, so the publisher reconnects
    /// under the right client id.
    pub replay_watch_tx: watch::Sender<u64>,
    _replay_watch_rx: watch::Receiver<u64>,
    /// How the most recent replay ended; cleared when the next one starts.
    pub replay_outcome: Mutex<Option<crate::replay::ReplayOutcome>>,
    /// Desktop sign-in: the status the Setup page shows.
    pub account: crate::account::AccountRuntime,
    /// Update checks and installs: the status the update banner shows.
    pub updates: crate::updates::UpdateRuntime,
    /// OBS control: what the connection reports.
    pub obs: crate::obs::ObsRuntime,
}

impl AppState {
    /// A replay is in progress, or has ended and is still being wound down.
    pub fn replay_active(&self) -> bool {
        self.replay.lock().map(|r| r.is_some()).unwrap_or(false)
    }

    /// The id the publisher stamps on its entries: the replay's while one is
    /// active, otherwise the persisted client id.
    pub fn publisher_client_id(&self) -> String {
        if let Ok(r) = self.replay.lock() {
            if let Some(active) = r.as_ref() {
                return active.client_id.clone();
            }
        }
        self.config.lock().map(|c| c.client_id.clone()).unwrap_or_default()
    }

    pub fn bump_replay_watch(&self) {
        self.replay_watch_tx.send_modify(|n| *n += 1);
    }
}

impl Default for AppState {
    fn default() -> Self {
        let (iracing_tx, iracing_rx) = watch::channel(ConnectionStatus::Disconnected);
        let (session_tx, session_rx) = watch::channel(None);
        // Empty until sign-in issues Redis credentials (Docs/Specs/client-redis-credentials.md): nothing connects.
        let (redis_url_tx, redis_url_rx) = watch::channel(String::new());
        let (replay_tx, replay_rx) = watch::channel(0u64);
        Self {
            config: Mutex::new(AppConfig::default()),
            field_cache: Mutex::new(Vec::new()),
            watchlist: Mutex::new(Vec::new()),
            current_session: Mutex::new(None),
            iracing_status: iracing_tx,
            _iracing_status_rx: iracing_rx,
            session_watch_tx: session_tx,
            _session_watch_rx: session_rx,
            redis_url_watch_tx: redis_url_tx,
            _redis_url_rx: redis_url_rx,
            debug: std::sync::Arc::new(Default::default()),
            publisher_status: Mutex::new(PublisherStatus::default()),
            in_car: std::sync::atomic::AtomicBool::new(false),
            camera_state: Mutex::new(None),
            replay: Mutex::new(None),
            replay_watch_tx: replay_tx,
            _replay_watch_rx: replay_rx,
            replay_outcome: Mutex::new(None),
            account: Default::default(),
            updates: Default::default(),
            obs: Default::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn camera_control_is_off_unless_the_user_turned_it_on() {
        let old: AppConfig = serde_json::from_str(r#"{"redis_url":"redis://x:1","client_id":"c"}"#).unwrap();
        assert!(!old.camera_control_enabled);
        assert!(!old.obs_enabled, "an older config turns nothing on");
        assert_eq!(old.obs_url, crate::obs::DEFAULT_URL);
        assert!(old.camera_refuse_while_driving);
        assert!(!AppConfig::default().camera_control_enabled);
    }

    #[test]
    fn the_tray_is_off_unless_the_user_turned_it_on() {
        assert!(!AppConfig::default().keep_in_tray);
        let old: AppConfig = serde_json::from_str(r#"{"client_id":"c"}"#).unwrap();
        assert!(!old.keep_in_tray, "a config from before the tray existed keeps close = quit");
    }

    #[test]
    fn round_trip_preserves_fields() {
        let config = AppConfig {
            client_id: "c1".into(),
            camera_control_enabled: true,
            camera_refuse_while_driving: false,
            server_url: "https://iengineer.example".into(),
            keep_in_tray: true,
            obs_enabled: true,
            obs_url: "wss://obs.example".into(),
            obs_owner: "jane".into(),
        };
        let json = serde_json::to_string(&config).unwrap();
        let back: AppConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(config, back);
    }

    /// A config saved by an older client (voice/LLM/hotkey fields, and the Redis URL the server now issues) still
    /// loads; removed keys are ignored and dropped on the next save.
    #[test]
    fn legacy_config_json_still_loads() {
        let old = r#"{
            "redis_url": "redis://saved:6379",
            "hub_url": "http://saved:5173",
            "connection_token": "m4-token",
            "audio_input_device": "Old Mic",
            "ptt_hotkey": "F13",
            "openness": 4,
            "llm_api_key": "sk-secret",
            "telemetry_logging_enabled": true
        }"#;
        let config: AppConfig = serde_json::from_str(old).unwrap();
        let resaved = serde_json::to_string(&config).unwrap();
        assert!(!resaved.contains("llm_api_key"), "removed keys are dropped on save");
        assert!(!resaved.contains("redis_url"), "the Redis URL comes from sign-in now");
    }

    #[test]
    fn a_config_from_before_desktop_sign_in_has_no_server() {
        let old: AppConfig = serde_json::from_str(r#"{"redis_url":"redis://x:1","client_id":"c"}"#).unwrap();
        assert_eq!(old.server_url, "");
    }

    #[test]
    fn server_url_is_kept_as_its_origin() {
        assert_eq!(normalize_server_url(" https://iengineer.example/ ").unwrap(), "https://iengineer.example");
        assert_eq!(normalize_server_url("http://192.168.1.20:3000").unwrap(), "http://192.168.1.20:3000");
    }

    #[test]
    fn an_empty_server_url_is_allowed() {
        assert_eq!(normalize_server_url("  ").unwrap(), "");
    }

    #[test]
    fn server_url_refuses_another_scheme_a_path_or_a_non_url() {
        assert!(normalize_server_url("redis://iengineer.example").is_err());
        assert!(normalize_server_url("https://iengineer.example/app").is_err());
        assert!(normalize_server_url("https://iengineer.example/?x=1").is_err());
        assert!(normalize_server_url("iengineer.example").is_err());
    }

    #[test]
    fn empty_json_uses_defaults() {
        let config: AppConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(config, AppConfig::default());
    }

    #[test]
    fn ensure_client_id_generates_once() {
        let mut c = AppConfig::default();
        assert!(c.ensure_client_id());
        let id = c.client_id.clone();
        assert_eq!(id.len(), 36, "uuid v4 string");
        assert!(!c.ensure_client_id());
        assert_eq!(c.client_id, id);
    }

    #[test]
    fn save_and_load_round_trip_on_disk() {
        let dir =
            std::env::temp_dir().join(format!("iracing-engineer-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        // Missing file → defaults.
        assert_eq!(AppConfig::load_from(&dir), AppConfig::default());

        let config = AppConfig {
            client_id: "c2".into(),
            camera_control_enabled: true,
            camera_refuse_while_driving: true,
            server_url: String::new(),
            keep_in_tray: false,
            ..AppConfig::default()
        };
        config.save_to(&dir).expect("save should succeed");
        assert_eq!(AppConfig::load_from(&dir), config);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
