//! Updates (Docs/Specs/release-deployment.md §4): finds out whether a newer release exists, tells the user, and installs
//! it when they press the button. Nothing is ever installed without that press.
//!
//! The release workflow publishes `latest.json` and the signed installers on the GitHub Release; the updater plugin
//! reads `plugins.updater` in `tauri.conf.json` (the endpoint and the public key the files are verified against).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use ts_rs::TS;

use crate::state::AppState;

const FIRST_CHECK_AFTER: Duration = Duration::from_secs(10);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const SERVER_VERSION_TIMEOUT: Duration = Duration::from_secs(5);

/// What the update banner shows. Mirrored by the `update://changed` event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum UpdateStatus {
    /// Nothing known yet.
    Idle,
    Checking,
    UpToDate,
    /// A newer release exists. The button installs it.
    #[serde(rename_all = "camelCase")]
    Available {
        version: String,
        /// The release notes the release skill wrote.
        notes: Option<String>,
        /// The server's version, when it answered.
        server_version: Option<String>,
        /// The new version is on another major than the server: installing it would put this app in a version
        /// mismatch until the server is updated too. The button still works; the banner says so.
        major_differs_from_server: bool,
    },
    #[serde(rename_all = "camelCase")]
    Downloading {
        version: String,
        /// 0 to 100; null when the size is unknown.
        percent: Option<u8>,
    },
    Installing { version: String },
    Failed { message: String },
}

/// The update found by the last check, kept until it is installed, and the status the banner shows.
pub struct UpdateRuntime {
    status: Mutex<UpdateStatus>,
    pending: Mutex<Option<Update>>,
    /// A check or an install is running; a second one waits for the next press or the next scheduled check.
    busy: AtomicBool,
}

impl Default for UpdateRuntime {
    fn default() -> Self {
        Self {
            status: Mutex::new(UpdateStatus::Idle),
            pending: Mutex::new(None),
            busy: AtomicBool::new(false),
        }
    }
}

impl UpdateRuntime {
    pub fn status(&self) -> UpdateStatus {
        self.status
            .lock()
            .map(|s| s.clone())
            .unwrap_or(UpdateStatus::Idle)
    }
}

/// The major of `MAJOR.MINOR.PATCH`.
fn major_of(version: &str) -> Option<u64> {
    version.trim_start_matches('v').split('.').next()?.parse().ok()
}

/// True only when both majors are known and differ. An unknown server version warns about nothing.
pub fn major_differs(update_version: &str, server_version: Option<&str>) -> bool {
    match (major_of(update_version), server_version.and_then(major_of)) {
        (Some(update), Some(server)) => update != server,
        _ => false,
    }
}

/// The banner for a found update.
pub fn available(version: String, notes: Option<String>, server_version: Option<String>) -> UpdateStatus {
    let major_differs_from_server = major_differs(&version, server_version.as_deref());
    UpdateStatus::Available {
        version,
        notes: notes.filter(|n| !n.trim().is_empty()),
        server_version,
        major_differs_from_server,
    }
}

/// `GET /api/v1/version` → the server's version; None for anything else (the server may be down or an older one).
pub fn parse_server_version(status: u16, body: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Version {
        version: String,
    }
    if status != 200 {
        return None;
    }
    let parsed: Version = serde_json::from_str(body).ok()?;
    major_of(&parsed.version).map(|_| parsed.version)
}

/// Percent of a download, 0 to 100; None while the total is unknown.
pub fn percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|t| *t > 0)?;
    Some((downloaded.saturating_mul(100) / total).min(100) as u8)
}

fn set(app: &AppHandle, status: UpdateStatus) {
    if let Ok(mut current) = app.state::<AppState>().updates.status.lock() {
        *current = status.clone();
    }
    let _ = app.emit("update://changed", status);
}

/// The server's version, best effort: the banner only needs it for the major warning.
async fn server_version(app: &AppHandle) -> Option<String> {
    let server = app
        .state::<AppState>()
        .config
        .lock()
        .ok()
        .map(|c| c.server_url.clone())?;
    if server.trim().is_empty() {
        return None;
    }
    let url = format!("{}/api/v1/version", server.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(SERVER_VERSION_TIMEOUT)
        .build()
        .ok()?;
    let response = client.get(url).send().await.ok()?;
    let status = response.status().as_u16();
    parse_server_version(status, &response.text().await.ok()?)
}

/// Looks for a newer release. A scheduled check (`manual` false) that fails stays quiet; one the user asked for says
/// why it failed.
pub async fn check(app: AppHandle, manual: bool) {
    let state = app.state::<AppState>();
    if state.updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let before = state.updates.status();
    if manual {
        set(&app, UpdateStatus::Checking);
    }

    let found = match app.updater() {
        Ok(updater) => updater.check().await.map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    match found {
        Ok(Some(update)) => {
            let server = server_version(&app).await;
            let status = available(update.version.clone(), update.body.clone(), server);
            if let Ok(mut pending) = state.updates.pending.lock() {
                *pending = Some(update);
            }
            set(&app, status);
        }
        Ok(None) => {
            if let Ok(mut pending) = state.updates.pending.lock() {
                *pending = None;
            }
            set(&app, UpdateStatus::UpToDate);
        }
        Err(message) => {
            tracing::warn!(error = %message, manual, "update check failed");
            if manual {
                set(&app, UpdateStatus::Failed { message });
            } else {
                set(&app, before);
            }
        }
    }
    state.updates.busy.store(false, Ordering::SeqCst);
}

/// Downloads and installs the update the last check found, then restarts into it.
pub async fn install(app: AppHandle) {
    let state = app.state::<AppState>();
    if state.updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let update = state.updates.pending.lock().ok().and_then(|p| p.clone());
    let Some(update) = update else {
        set(&app, UpdateStatus::Failed { message: "There is no update to install. Check again.".into() });
        state.updates.busy.store(false, Ordering::SeqCst);
        return;
    };

    let version = update.version.clone();
    set(&app, UpdateStatus::Downloading { version: version.clone(), percent: None });
    let mut downloaded: u64 = 0;
    let mut last_percent: Option<u8> = None;
    let result = update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                let now = percent(downloaded, total);
                if now != last_percent {
                    last_percent = now;
                    set(&app, UpdateStatus::Downloading { version: version.clone(), percent: now });
                }
            },
            || set(&app, UpdateStatus::Installing { version: version.clone() }),
        )
        .await;

    match result {
        Ok(()) => {
            tracing::info!(%version, "update installed; restarting");
            app.restart();
        }
        Err(e) => {
            tracing::warn!(error = %e, "update install failed");
            set(&app, UpdateStatus::Failed { message: e.to_string() });
            state.updates.busy.store(false, Ordering::SeqCst);
        }
    }
}

/// Checks shortly after launch and then every few hours, for the app's lifetime.
pub async fn spawn_update_loop(app: AppHandle) {
    tokio::time::sleep(FIRST_CHECK_AFTER).await;
    loop {
        check(app.clone(), false).await;
        tokio::time::sleep(CHECK_EVERY).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_newer_major_than_the_server_is_flagged() {
        assert!(major_differs("2.0.0", Some("1.4.2")));
        assert!(major_differs("1.9.0", Some("2.0.0")));
    }

    #[test]
    fn the_same_major_is_not_flagged() {
        assert!(!major_differs("1.5.0", Some("1.4.2")));
    }

    #[test]
    fn an_unknown_server_version_flags_nothing() {
        assert!(!major_differs("2.0.0", None));
        assert!(!major_differs("2.0.0", Some("not-a-version")));
        assert!(!major_differs("garbage", Some("1.0.0")));
    }

    #[test]
    fn a_leading_v_is_ignored() {
        assert!(!major_differs("v1.2.0", Some("1.0.0")));
    }

    #[test]
    fn the_banner_carries_the_notes_unless_they_are_blank() {
        let with = available("1.5.0".into(), Some("Faster laps".into()), Some("1.4.2".into()));
        assert_eq!(
            with,
            UpdateStatus::Available {
                version: "1.5.0".into(),
                notes: Some("Faster laps".into()),
                server_version: Some("1.4.2".into()),
                major_differs_from_server: false,
            }
        );
        let blank = available("1.5.0".into(), Some("  \n".into()), None);
        assert!(matches!(blank, UpdateStatus::Available { notes: None, .. }));
    }

    #[test]
    fn the_banner_warns_when_the_majors_differ() {
        assert!(matches!(
            available("2.0.0".into(), None, Some("1.9.0".into())),
            UpdateStatus::Available { major_differs_from_server: true, .. }
        ));
    }

    #[test]
    fn reads_the_servers_version() {
        assert_eq!(
            parse_server_version(200, r#"{"version":"1.4.2","major":1}"#),
            Some("1.4.2".into())
        );
    }

    #[test]
    fn an_older_server_or_an_error_page_has_no_version() {
        assert_eq!(parse_server_version(404, r#"{"error":"Not found"}"#), None);
        assert_eq!(parse_server_version(200, "<html>"), None);
        assert_eq!(parse_server_version(200, r#"{"version":"dev"}"#), None);
    }

    #[test]
    fn download_progress_is_a_percent_that_never_passes_100() {
        assert_eq!(percent(50, Some(200)), Some(25));
        assert_eq!(percent(250, Some(200)), Some(100));
        assert_eq!(percent(10, None), None);
        assert_eq!(percent(10, Some(0)), None);
    }

    #[test]
    fn status_serializes_with_a_state_tag_for_the_webview() {
        let json = serde_json::to_value(available("1.5.0".into(), None, None)).unwrap();
        assert_eq!(json["state"], "available");
        assert_eq!(json["majorDiffersFromServer"], false);
        assert_eq!(serde_json::to_value(UpdateStatus::UpToDate).unwrap()["state"], "upToDate");
    }
}
