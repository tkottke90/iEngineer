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
    #[serde(default = "default_redis_url")]
    pub redis_url: String,
}

fn default_redis_url() -> String {
    "redis://localhost:6379".into()
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            redis_url: default_redis_url(),
        }
    }
}

impl AppConfig {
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
    /// Carries the Redis URL whenever it is saved. Redis-backed tasks subscribe
    /// and reconnect to the new URL without an app restart.
    pub redis_url_watch_tx: watch::Sender<String>,
    _redis_url_rx: watch::Receiver<String>,
    /// Debug-panel observability state, written by the 1 Hz debug loop.
    pub debug: std::sync::Arc<crate::telemetry::debug_snapshot::DebugShared>,
}

impl Default for AppState {
    fn default() -> Self {
        let (iracing_tx, iracing_rx) = watch::channel(ConnectionStatus::Disconnected);
        let (session_tx, session_rx) = watch::channel(None);
        let (redis_url_tx, redis_url_rx) = watch::channel(AppConfig::default().redis_url);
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
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_preserves_fields() {
        let config = AppConfig {
            redis_url: "redis://race-box:6380".into(),
        };
        let json = serde_json::to_string(&config).unwrap();
        let back: AppConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(config, back);
    }

    /// A config saved by the pre-reset client (voice/LLM/hotkey fields) still
    /// loads; the retained Redis URL survives and removed keys are ignored.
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
        assert_eq!(config.redis_url, "redis://saved:6379");
        let resaved = serde_json::to_string(&config).unwrap();
        assert!(!resaved.contains("llm_api_key"), "removed keys are dropped on save");
    }

    #[test]
    fn empty_json_uses_defaults() {
        let config: AppConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(config, AppConfig::default());
    }

    #[test]
    fn save_and_load_round_trip_on_disk() {
        let dir =
            std::env::temp_dir().join(format!("iracing-engineer-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        // Missing file → defaults.
        assert_eq!(AppConfig::load_from(&dir), AppConfig::default());

        let config = AppConfig {
            redis_url: "redis://elsewhere:6379".into(),
        };
        config.save_to(&dir).expect("save should succeed");
        assert_eq!(AppConfig::load_from(&dir), config);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
