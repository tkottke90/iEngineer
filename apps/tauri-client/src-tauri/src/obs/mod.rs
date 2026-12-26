//! OBS control (Docs/Specs/obs-connection.md): this client holds the connection to the user's OBS and relays it through
//! Redis. It connects only while the user's switch is on and the account that turned it on is signed in.

#[cfg(test)]
mod fake;
pub mod protocol;
pub mod relay;
pub mod secret;
pub mod session;

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, watch};
use ts_rs::TS;

use crate::contracts::obs::ObsState;
use crate::redis::supervisor::supervise_with;
use crate::state::{AppConfig, AppState};
use session::Settings;

pub const DEFAULT_URL: &str = "ws://127.0.0.1:4455";

/// The live OBS state, in `AppState`.
pub struct ObsRuntime {
    /// What the connection reports; the relay publishes it.
    pub state: watch::Sender<ObsState>,
    /// Bumped when a setting, the password or the account changes.
    changed: watch::Sender<u64>,
    /// The server refused this client's OBS channels: it predates OBS control.
    server_outdated: AtomicBool,
}

impl Default for ObsRuntime {
    fn default() -> Self {
        Self {
            state: watch::channel(ObsState { v: 1, ..Default::default() }).0,
            changed: watch::channel(0).0,
            server_outdated: AtomicBool::new(false),
        }
    }
}

impl ObsRuntime {
    pub fn settings_changed(&self) {
        self.changed.send_modify(|n| *n += 1);
    }
}

/// What the Settings page shows. Mirrored by the `obs://changed` event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ObsClientStatus {
    /// An `ObsStatus` wire name.
    pub status: String,
    pub current_scene: Option<String>,
    pub has_password: bool,
    pub server_outdated: bool,
}

pub fn client_status(app: &AppHandle) -> ObsClientStatus {
    let runtime = &app.state::<AppState>().obs;
    let state = runtime.state.borrow().clone();
    ObsClientStatus {
        status: state.status.as_str().into(),
        current_scene: state.current_scene,
        has_password: secret::get().is_ok_and(|p| !p.is_empty()),
        server_outdated: runtime.server_outdated.load(Ordering::Relaxed),
    }
}

/// The address as typed, checked. Error strings are user-facing.
pub fn normalize_url(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(DEFAULT_URL.into());
    }
    let url = url::Url::parse(raw)
        .map_err(|_| "OBS address must look like ws://127.0.0.1:4455".to_string())?;
    if !matches!(url.scheme(), "ws" | "wss") || url.host_str().is_none() {
        return Err("OBS address must start with ws:// or wss://".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Put the password in the password field, not the address".into());
    }
    Ok(raw.to_string())
}

/// Another account signed in on this PC: the OBS set up here is not theirs.
pub fn owner_changed(config: &AppConfig, subject: &str) -> bool {
    !config.obs_owner.is_empty() && config.obs_owner != subject
}

/// Whether to connect: the switch is on, the client is signed in to Redis, and the signed-in account turned it on.
pub fn allowed(config: &AppConfig, subject: Option<&str>, signed_in: bool) -> bool {
    config.obs_enabled && signed_in && subject.is_some_and(|s| s == config.obs_owner)
}

/// Run after a sign-in, before the Redis tasks connect.
pub fn account_signed_in(app: &AppHandle, subject: &str) {
    let changed = app
        .state::<AppState>()
        .config
        .lock()
        .is_ok_and(|c| owner_changed(&c, subject));
    if !changed {
        return;
    }
    tracing::warn!("another account signed in: turning OBS control off and forgetting its password");
    if let Err(e) = secret::set("") {
        tracing::warn!(error = %e, "the OBS password could not be removed");
    }
    if let Err(e) = crate::commands::update_config(app, |c| {
        c.obs_enabled = false;
        c.obs_owner.clear();
    }) {
        tracing::warn!(error = %e, "OBS control could not be turned off in the config");
    }
}

fn computer_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_default()
}

fn current_settings(app: &AppHandle) -> Settings {
    let state = app.state::<AppState>();
    let config = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    let signed_in = !state.redis_url_watch_tx.borrow().is_empty();
    if !allowed(&config, state.account.subject().as_deref(), signed_in) {
        return Settings::default();
    }
    let password = secret::get().unwrap_or_else(|e| {
        tracing::warn!(error = %e, "the OBS password could not be read");
        String::new()
    });
    Settings { enabled: true, url: config.obs_url, password }
}

/// Runs OBS control for the app's lifetime: the connection, its settings, the Redis relay and the webview's updates.
pub async fn spawn(app: AppHandle) {
    let (settings_tx, settings_rx) = watch::channel(Settings::default());
    let (requests_tx, requests_rx) = mpsc::channel(8);
    let state_tx = app.state::<AppState>().obs.state.clone();
    tauri::async_runtime::spawn(session::run(settings_rx, requests_rx, state_tx, computer_name()));

    let settings_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = settings_app.state::<AppState>();
        let mut changed = state.obs.changed.subscribe();
        let mut url = state.redis_url_watch_tx.subscribe();
        loop {
            let next = current_settings(&settings_app);
            settings_tx.send_if_modified(|current| {
                let modified = *current != next;
                *current = next;
                modified
            });
            tokio::select! {
                c = changed.changed() => if c.is_err() { return },
                c = url.changed() => if c.is_err() { return },
            }
        }
    });

    let events_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut state = events_app.state::<AppState>().obs.state.subscribe();
        while state.changed().await.is_ok() {
            let _ = events_app.emit("obs://changed", client_status(&events_app));
        }
    });

    let url_rx = app.state::<AppState>().redis_url_watch_tx.subscribe();
    let on_auth_failed = {
        let app = app.clone();
        move || crate::account::reregister_after_auth_failure(&app)
    };
    supervise_with("obs", url_rx, on_auth_failed, move |url| {
        let app = app.clone();
        let requests = requests_tx.clone();
        async move {
            let state = app.state::<AppState>();
            let client_id = state.config.lock().map(|c| c.client_id.clone()).unwrap_or_default();
            let started = relay::start(url, client_id, requests, state.obs.state.subscribe()).await;
            // A server from before OBS control grants no OBS channels.
            let outdated = started.as_ref().is_err_and(|e| e.to_string().contains("NOPERM"));
            if state.obs.server_outdated.swap(outdated, Ordering::Relaxed) != outdated {
                let _ = app.emit("obs://changed", client_status(&app));
            }
            started
        }
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(enabled: bool, owner: &str) -> AppConfig {
        AppConfig { obs_enabled: enabled, obs_owner: owner.into(), ..Default::default() }
    }

    #[test]
    fn it_connects_only_for_the_signed_in_account_that_turned_it_on() {
        assert!(allowed(&config(true, "jane"), Some("jane"), true));
        assert!(!allowed(&config(false, "jane"), Some("jane"), true), "switch off");
        assert!(!allowed(&config(true, "jane"), Some("jane"), false), "signed out of Redis");
        assert!(!allowed(&config(true, "jane"), Some("sam"), true), "another account");
        assert!(!allowed(&config(true, "jane"), None, true), "account unknown");
    }

    #[test]
    fn a_different_account_is_a_change_of_owner() {
        assert!(owner_changed(&config(true, "jane"), "sam"));
        assert!(!owner_changed(&config(true, "jane"), "jane"));
        assert!(!owner_changed(&config(false, ""), "sam"), "never set up");
    }

    #[test]
    fn the_address_must_be_a_websocket_without_a_password_in_it() {
        assert_eq!(normalize_url(" wss://obs.example/socket "), Ok("wss://obs.example/socket".into()));
        assert_eq!(normalize_url(""), Ok(DEFAULT_URL.into()));
        for bad in ["http://obs.example", "obs.example:4455", "ws://user:pw@obs.example", "ws://"] {
            assert!(normalize_url(bad).is_err(), "{bad}");
        }
    }
}
