use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use tracing::info;

use crate::iracing::types::{ConnectionStatus, SessionInfo, TelemetryField, TelemetryValue};
use crate::state::{AppConfig, AppState};

// ── Help ──────────────────────────────────────────────────────────────────────

/// The docs of the installed release (one copy per minor version), not the newest one's.
const DOCS_URL: &str = concat!(
    "https://docs.iengineer.racing/v/",
    env!("CARGO_PKG_VERSION_MAJOR"),
    ".",
    env!("CARGO_PKG_VERSION_MINOR"),
    "/"
);

/// Opens the documentation in the system browser. The address is fixed here so the webview cannot open others.
#[tauri::command]
pub async fn open_docs() -> Result<(), String> {
    open::that_detached(DOCS_URL).map_err(|e| e.to_string())
}

// ── Config ────────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_config(state: State<'_, AppState>) -> Result<AppConfig, String> {
    let config = state.config.lock().map_err(|e| e.to_string())?;
    Ok(config.clone())
}

/// Saves the server address, the one setting the Settings form edits. Everything else is kept as it is: the
/// switches have their own commands, so a form that was open while one changed cannot overwrite it.
/// Persists to disk first; only on success updates in-memory state.
#[tauri::command]
pub async fn save_config(
    app: tauri::AppHandle,
    config: AppConfig,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Cannot write to config file: app data dir unresolved ({e})"))?;
    let mut config = with_current_settings(&state, config)?;
    config.server_url = crate::state::normalize_server_url(&config.server_url)?;
    let server_changed = state.config.lock().map_err(|e| e.to_string())?.server_url != config.server_url;
    config.save_to(&data_dir)?;
    apply_config(&state, config)?;
    let _ = app.emit("config://changed", ());
    // Each server keeps its own sign-in: check the one now saved.
    if server_changed {
        tauri::async_runtime::spawn(crate::account::restore(app));
    }
    Ok(())
}

/// Keep every setting but the server address as the app holds it; the client id is not user-editable either.
pub(crate) fn with_current_settings(state: &AppState, from_ui: AppConfig) -> Result<AppConfig, String> {
    let mut config = state.config.lock().map_err(|e| e.to_string())?.clone();
    config.server_url = from_ui.server_url;
    Ok(config)
}

/// Changes one setting: persists, tells every view (`config://changed`) and refreshes the tray. The Status page, the
/// tray menu and the Settings page all go through here, so none can overwrite another's change.
pub(crate) fn update_config(app: &tauri::AppHandle, change: impl FnOnce(&mut AppConfig)) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut config = state.config.lock().map_err(|e| e.to_string())?.clone();
    change(&mut config);
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Cannot write to config file: app data dir unresolved ({e})"))?;
    config.save_to(&data_dir)?;
    apply_config(&state, config)?;
    let _ = app.emit("config://changed", ());
    crate::shell::sync_tray(app);
    Ok(())
}

#[tauri::command]
pub async fn set_camera_control_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    update_config(&app, |c| c.camera_control_enabled = enabled)
}

#[tauri::command]
pub async fn set_camera_refuse_while_driving(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    update_config(&app, |c| c.camera_refuse_while_driving = enabled)
}

#[tauri::command]
pub async fn set_keep_in_tray(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    update_config(&app, |c| c.keep_in_tray = enabled)
}

/// The signed-in account, which OBS settings are tied to.
fn obs_account(app: &tauri::AppHandle) -> Result<String, String> {
    app.state::<AppState>()
        .account
        .subject()
        .ok_or_else(|| "Sign in first: OBS control belongs to your account".to_string())
}

#[tauri::command]
pub async fn obs_status(app: tauri::AppHandle) -> Result<crate::obs::ObsClientStatus, String> {
    Ok(crate::obs::client_status(&app))
}

#[tauri::command]
pub async fn set_obs_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let owner = if enabled { Some(obs_account(&app)?) } else { None };
    update_config(&app, |c| {
        c.obs_enabled = enabled;
        if let Some(owner) = owner {
            c.obs_owner = owner;
        }
    })?;
    app.state::<AppState>().obs.settings_changed();
    Ok(())
}

#[tauri::command]
pub async fn set_obs_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = crate::obs::normalize_url(&url)?;
    update_config(&app, |c| c.obs_url = url)?;
    app.state::<AppState>().obs.settings_changed();
    Ok(())
}

/// Write only: the password is never read back into the webview. An empty one removes it.
#[tauri::command]
pub async fn set_obs_password(app: tauri::AppHandle, password: String) -> Result<(), String> {
    let owner = obs_account(&app)?;
    crate::obs::secret::set(&password)?;
    update_config(&app, |c| c.obs_owner = owner)?;
    app.state::<AppState>().obs.settings_changed();
    Ok(())
}

/// Whether the app is in the OS startup list. Read from the OS each time, never stored in the config, so it cannot
/// disagree with the Startup Apps list.
#[tauri::command]
pub async fn autostart_status(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

/// Adds the app to the OS startup list or removes it; only ever called from the user's switch.
#[tauri::command]
pub async fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    let launch = app.autolaunch();
    if enabled {
        launch.enable().map_err(|e| e.to_string())?;
    } else {
        launch.disable().map_err(|e| e.to_string())?;
    }
    launch.is_enabled().map_err(|e| e.to_string())
}

/// Swap the in-memory config. The Redis connection is not part of it: sign-in issues it.
pub(crate) fn apply_config(state: &AppState, config: AppConfig) -> Result<(), String> {
    *state.config.lock().map_err(|e| e.to_string())? = config;
    Ok(())
}

// ── Account (desktop sign-in) ───────────────────────────────────────────────

#[tauri::command]
pub async fn account_status(state: State<'_, AppState>) -> Result<crate::account::AccountStatus, String> {
    Ok(state.account.status())
}

/// Starts a sign-in in the browser and returns at once; the outcome arrives as `account://changed`.
#[tauri::command]
pub async fn account_sign_in(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn(crate::account::sign_in(app));
    Ok(())
}

#[tauri::command]
pub async fn account_cancel_sign_in(app: tauri::AppHandle) -> Result<(), String> {
    crate::account::cancel_sign_in(&app);
    Ok(())
}

/// Checks the kept sign-in again, e.g. once the server is back.
#[tauri::command]
pub async fn account_retry(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn(crate::account::restore(app));
    Ok(())
}

#[tauri::command]
pub async fn update_status(state: State<'_, AppState>) -> Result<crate::updates::UpdateStatus, String> {
    Ok(state.updates.status())
}

/// Looks for a newer release now; the outcome arrives as `update://changed`.
#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn(crate::updates::check(app, true));
    Ok(())
}

/// Installs the update the last check found and restarts into it. Only the user's button calls this.
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn(crate::updates::install(app));
    Ok(())
}

#[tauri::command]
pub async fn account_sign_out(app: tauri::AppHandle) -> Result<(), String> {
    crate::account::sign_out(app).await;
    Ok(())
}

// ── Debug snapshot ────────────────────────────────────────────────────────────

/// Current debug snapshot on demand — the Debug tab's initial load; updates
/// arrive via the 1 Hz `telemetry:debug-snapshot` event.
#[tauri::command]
pub async fn get_debug_snapshot(
    state: State<'_, AppState>,
) -> Result<crate::telemetry::debug_snapshot::DebugSnapshot, String> {
    Ok(crate::telemetry::debug_snapshot::build_snapshot(&state))
}

// ── Publisher / client info ───────────────────────────────────────────────────

/// Current Redis publisher state; live updates arrive via `redis://publisher-status`.
#[tauri::command]
pub async fn get_publisher_status(
    state: State<'_, AppState>,
) -> Result<crate::state::PublisherStatus, String> {
    Ok(state.publisher_status.lock().map_err(|e| e.to_string())?.clone())
}

#[tauri::command]
pub async fn get_client_info(state: State<'_, AppState>) -> Result<crate::state::ClientInfo, String> {
    let client_id = state.config.lock().map_err(|e| e.to_string())?.client_id.clone();
    Ok(crate::state::ClientInfo {
        client_id,
        platform: std::env::consts::OS.to_string(),
        camera_supported: crate::camera::commands::CAMERA_SUPPORTED,
    })
}

// ── Service connection checks ─────────────────────────────────────────────────

/// PING Redis with the connection sign-in issued. Returns true if reachable, false otherwise (and while signed out).
/// Never errors — an unreachable service is a normal `false`, not a failure.
#[tauri::command]
pub async fn check_redis(state: State<'_, AppState>) -> Result<bool, String> {
    let url = state.redis_url_watch_tx.borrow().clone();
    Ok(ping_redis(url).await)
}

/// PING Redis at `url` within 3 s; false for an empty URL or any failure.
pub(crate) async fn ping_redis(url: String) -> bool {
    if url.is_empty() {
        return false;
    }
    let fut = async {
        let client = redis::Client::open(url)?;
        let mut conn = client.get_multiplexed_async_connection().await?;
        let pong: String = redis::cmd("PING").query_async(&mut conn).await?;
        anyhow::Ok(pong == "PONG")
    };
    matches!(
        tokio::time::timeout(std::time::Duration::from_secs(3), fut).await,
        Ok(Ok(true))
    )
}

// ── iRacing commands ──────────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_iracing_status(_state: State<'_, AppState>) -> Result<ConnectionStatus, String> {
    // Read live from shared memory rather than the watch channel.
    // The watch channel is still updated by the watcher for event emissions,
    // but polling via invoke always reflects the true current state.
    #[cfg(target_os = "windows")]
    {
        use crate::iracing::sdk::IracingSDK;
        if let Ok(sdk) = IracingSDK::open() {
            if sdk.is_connected() {
                return Ok(ConnectionStatus::Connected);
            }
        }
        return Ok(ConnectionStatus::Disconnected);
    }
    #[cfg(not(target_os = "windows"))]
    Ok(ConnectionStatus::Disconnected)
}

#[tauri::command]
pub async fn get_session_data(state: State<'_, AppState>) -> Result<Option<SessionInfo>, String> {
    let session = state.current_session.lock().map_err(|e| e.to_string())?;
    Ok(session.clone())
}

#[tauri::command]
pub async fn list_telemetry_fields(
    state: State<'_, AppState>,
) -> Result<Vec<TelemetryField>, String> {
    let cache = state.field_cache.lock().map_err(|e| e.to_string())?;
    Ok(cache.clone())
}

#[tauri::command]
pub async fn get_watchlist(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let wl = state.watchlist.lock().map_err(|e| e.to_string())?;
    Ok(wl.clone())
}

#[tauri::command]
pub async fn set_watchlist(fields: Vec<String>, state: State<'_, AppState>) -> Result<(), String> {
    let mut wl = state.watchlist.lock().map_err(|e| e.to_string())?;
    *wl = fields;
    Ok(())
}

/// Resolves the current camera car (CamCarIdx) and returns its per-car telemetry
/// fields as scalar values — useful for stream overlays and camera-follow panels.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusedCarData {
    pub cam_car_idx: i32,
    pub cam_group: i32,
    pub cam_num: i32,
    pub fields: std::collections::HashMap<String, TelemetryValue>,
}

/// CarIdx* fields to resolve for the focused car, in display order.
const FOCUSED_FIELDS: &[&str] = &[
    "CarIdxPosition",
    "CarIdxClassPosition",
    "CarIdxLapCompleted",
    "CarIdxLapDistPct",
    "CarIdxF2Time",
    "CarIdxEstTime",
    "CarIdxGear",
    "CarIdxRPM",
    "CarIdxTrackSurface",
    "CarIdxOnPitRoad",
    "CarIdxSteer",
];

#[tauri::command]
pub async fn get_focused_car_data() -> Result<Option<FocusedCarData>, String> {
    #[cfg(target_os = "windows")]
    {
        use crate::iracing::sdk::IracingSDK;
        let mut sdk = match IracingSDK::open() {
            Ok(s) if s.is_connected() => s,
            _ => return Ok(None),
        };
        sdk.populate_var_offsets();

        let cam_car_idx = match sdk.read_var_int("CamCarIdx") {
            Some(v) if v >= 0 => v,
            _ => return Ok(None),
        };
        let cam_group = sdk.read_var_int("CamGroupNumber").unwrap_or(-1);
        let cam_num = sdk.read_var_int("CamCameraNumber").unwrap_or(-1);

        let mut fields = std::collections::HashMap::new();
        for &name in FOCUSED_FIELDS {
            if let Some(value) = sdk.read_var_array_element(name, cam_car_idx as usize) {
                fields.insert(name.to_string(), value);
            }
        }

        return Ok(Some(FocusedCarData {
            cam_car_idx,
            cam_group,
            cam_num,
            fields,
        }));
    }
    #[cfg(not(target_os = "windows"))]
    Ok(None)
}

#[tauri::command]
pub async fn get_sdk_debug() -> Result<std::collections::HashMap<String, String>, String> {
    #[cfg(target_os = "windows")]
    {
        use crate::iracing::sdk::IracingSDK;
        if let Ok(mut sdk) = IracingSDK::open() {
            return Ok(sdk.debug_info());
        }
        return Ok(std::collections::HashMap::new());
    }
    #[cfg(not(target_os = "windows"))]
    Ok(std::collections::HashMap::new())
}

#[cfg(test)]
mod tests {
    #[test]
    fn telemetry_dir_only_when_it_exists() {
        let root = std::env::temp_dir().join(format!("ie-docs-{}", uuid::Uuid::new_v4()));
        assert_eq!(super::iracing_telemetry_dir(&root), None);
        let want = root.join("iRacing").join("telemetry");
        std::fs::create_dir_all(&want).unwrap();
        assert_eq!(super::iracing_telemetry_dir(&root), Some(want));
        std::fs::remove_dir_all(&root).unwrap();
    }

    use super::*;

    #[test]
    fn saving_the_config_never_touches_the_redis_connection() {
        let state = AppState::default();
        let mut rx = state.redis_url_watch_tx.subscribe();
        rx.mark_unchanged();

        let cfg = AppConfig {
            server_url: "https://iengineer.example".into(),
            ..AppConfig::default()
        };
        apply_config(&state, cfg.clone()).unwrap();

        assert!(!rx.has_changed().unwrap(), "only sign-in sets the Redis connection");
        assert_eq!(*state.config.lock().unwrap(), cfg);
    }

    #[test]
    fn refuses_a_replay_while_signed_out() {
        let state = AppState::default();
        assert_eq!(
            can_publish(&state),
            Err("Sign in under Settings → Connection to publish a replay.".into())
        );
    }

    #[test]
    fn allows_a_replay_once_signed_in() {
        let state = AppState::default();
        state.redis_url_watch_tx.send_replace("redis://client-1:pw@homelab".into());
        assert_eq!(can_publish(&state), Ok(()));
    }

    #[test]
    fn a_save_from_the_ui_changes_only_the_server_url() {
        let state = AppState::default();
        {
            let mut cfg = state.config.lock().unwrap();
            cfg.client_id = "keep-me".into();
            cfg.camera_control_enabled = true;
            cfg.keep_in_tray = true;
        }
        let from_ui = AppConfig {
            server_url: "https://iengineer.example".into(),
            client_id: String::new(),
            camera_control_enabled: false,
            keep_in_tray: false,
            ..AppConfig::default()
        };
        let merged = with_current_settings(&state, from_ui).unwrap();
        assert_eq!(merged.client_id, "keep-me");
        assert!(merged.camera_control_enabled, "a form opened before the switch changed must not undo it");
        assert!(merged.keep_in_tray);
        assert_eq!(merged.server_url, "https://iengineer.example");
    }

    #[tokio::test]
    async fn an_unreachable_or_missing_redis_is_false_not_an_error() {
        assert!(!ping_redis("redis://127.0.0.1:1".into()).await);
        assert!(!ping_redis("not a url".into()).await);
        assert!(!ping_redis(String::new()).await, "signed out");
    }
}

// ── Replay ────────────────────────────────────────────────────────────────────

/// Stop the running replay. `why` is set when the cause is not the user. The
/// publisher removes it once its end-of-session events are out.
pub(crate) fn stop_replay_with<R: tauri::Runtime>(app: &tauri::AppHandle<R>, why: Option<String>) {
    let state = app.state::<AppState>();
    let Ok(mut slot) = state.replay.lock() else { return };
    if let Some(active) = slot.as_mut() {
        match why {
            Some(why) => active.fail(why),
            None => active.engine.stop(),
        }
    }
}

/// Remember how a replay ended so the UI can show it after the replay is gone.
pub(crate) fn record_replay_outcome<R: tauri::Runtime>(app: &tauri::AppHandle<R>, ended: &crate::replay::ActiveReplay) {
    if let Ok(mut slot) = app.state::<AppState>().replay_outcome.lock() {
        *slot = Some(crate::replay::ReplayOutcome {
            file_name: ended.engine.file_name().to_string(),
            error: ended.error.clone(),
        });
    }
}

/// iRacing's default telemetry folder under the user's Documents folder, if it exists.
/// Documents comes from the OS known-folder lookup, not `%USERPROFILE%\\Documents`,
/// because OneDrive redirects it.
fn iracing_telemetry_dir(documents: &std::path::Path) -> Option<std::path::PathBuf> {
    let dir = documents.join("iRacing").join("telemetry");
    dir.is_dir().then_some(dir)
}

/// Open the native file picker for an `.ibt`. `None` when the user cancels.
#[tauri::command]
pub async fn replay_pick_file() -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Choose an iRacing telemetry file")
        .add_filter("iRacing telemetry", &["ibt"]);
    if let Some(dir) = dirs::document_dir().and_then(|d| iracing_telemetry_dir(&d)) {
        dialog = dialog.set_directory(dir);
    }
    let picked = dialog.pick_file().await;
    Ok(picked.map(|f| f.path().to_string_lossy().into_owned()))
}

/// Check a file and describe it without publishing anything.
#[tauri::command]
pub async fn replay_inspect(path: String) -> Result<crate::replay::ReplaySummary, String> {
    let engine = crate::replay::ReplayEngine::open(std::path::Path::new(&path), std::time::Instant::now())
        .map_err(|e| e.to_string())?;
    Ok(engine.summary().clone())
}

/// Start publishing a replay. The file is validated before anything is published.
/// A replay publishes through the connection sign-in issued; without one it would go nowhere.
fn can_publish(state: &AppState) -> Result<(), String> {
    if state.redis_url_watch_tx.borrow().is_empty() {
        return Err("Sign in under Settings → Connection to publish a replay.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn replay_start(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use crate::replay::{ActiveReplay, ReplayEngine};
    if crate::replay::source::live_connected() {
        return Err("iRacing is running. Close it or wait for the session to end before replaying a file.".into());
    }
    let state = app.state::<AppState>();
    can_publish(&state)?;
    let now = std::time::Instant::now();
    let mut engine = ReplayEngine::open(std::path::Path::new(&path), now).map_err(|e| e.to_string())?;
    engine.play(now);

    {
        let mut slot = state.replay.lock().map_err(|e| e.to_string())?;
        if slot.is_some() {
            return Err("A replay is already running. Stop it first.".into());
        }
        *slot = Some(ActiveReplay::new(engine));
    }
    if let Ok(mut outcome) = state.replay_outcome.lock() {
        *outcome = None;
    }
    state.bump_replay_watch();
    info!("replay started: {path}");
    emit_replay_status(&app);
    Ok(())
}

#[tauri::command]
pub async fn replay_play(app: tauri::AppHandle) -> Result<(), String> {
    with_replay(&app, |e| e.play(std::time::Instant::now()))
}

#[tauri::command]
pub async fn replay_pause(app: tauri::AppHandle) -> Result<(), String> {
    with_replay(&app, |e| e.pause())
}

#[tauri::command]
pub async fn replay_set_speed(app: tauri::AppHandle, speed: f64) -> Result<(), String> {
    with_replay(&app, |e| e.set_speed(speed, std::time::Instant::now()))
}

#[tauri::command]
pub async fn replay_stop(app: tauri::AppHandle) -> Result<(), String> {
    stop_replay_with(&app, None);
    emit_replay_status(&app);
    Ok(())
}

#[tauri::command]
pub async fn get_replay_status(state: State<'_, AppState>) -> Result<crate::replay::ReplayStatus, String> {
    Ok(crate::replay::ReplayStatus::build(&state))
}

fn with_replay(
    app: &tauri::AppHandle,
    f: impl FnOnce(&mut crate::replay::ReplayEngine),
) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut slot = state.replay.lock().map_err(|e| e.to_string())?;
        let active = slot.as_mut().ok_or("No replay is running.")?;
        f(&mut active.engine);
    }
    emit_replay_status(app);
    Ok(())
}

pub(crate) fn emit_replay_status(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("replay://status", crate::replay::ReplayStatus::build(&app.state::<AppState>()));
}

/// Push the replay status to the UI about four times a second, only when it
/// changed (the position moves while playing).
pub async fn spawn_replay_status_loop(app: tauri::AppHandle) {
    let mut last: Option<crate::replay::ReplayStatus> = None;
    let mut ticker = tokio::time::interval(std::time::Duration::from_millis(250));
    loop {
        ticker.tick().await;
        let now = crate::replay::ReplayStatus::build(&app.state::<AppState>());
        if last.as_ref() != Some(&now) {
            emit_replay_status(&app);
            last = Some(now);
        }
    }
}
