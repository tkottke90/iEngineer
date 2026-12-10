use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager, Runtime};
use tracing::{info, warn};

use crate::iracing::sdk::IracingSDK;
use crate::replay::source;
use crate::iracing::session_yaml::parse_session_info;
use crate::iracing::types::{ConnectionStatus, SessionInfo};
use crate::state::AppState;

/// Main loop sleep; 16 ms → ~60 Hz tick rate
const TICK_SLEEP: Duration = Duration::from_millis(16);
/// Connection poll every 30 ticks (30 × 16 ms = ~480 ms)
const CONNECT_EVERY_N_TICKS: u32 = 30;
/// Watchlist emit every 6 ticks (6 × 16 ms = ~96 ms → ~10 Hz UI updates)
const WATCHLIST_EVERY_N_TICKS: u32 = 6;

fn wall_clock_hms() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let h = (secs / 3600) % 24;
    let m = (secs / 60) % 60;
    let s = secs % 60;
    format!("{h:02}:{m:02}:{s:02}")
}

fn emit_disconnected<R: Runtime>(handle: &AppHandle<R>) {
    info!("connection status → Disconnected");
    {
        let state = handle.state::<AppState>();
        let _ = state.iracing_status.send(ConnectionStatus::Disconnected);
        let mut s = state.current_session.lock().unwrap();
        *s = None;
        let _ = state.session_watch_tx.send(None);
    }
    let _ = handle.emit("iracing://status-changed", ConnectionStatus::Disconnected);
    let _ = handle.emit("iracing://session-changed", Option::<SessionInfo>::None);
}

/// Re-read the field list and session YAML from `sdk` and publish the result
/// to the app state and the UI. The watcher calls it when the session-info
/// counter moves; during a replay the publisher calls it too, because at high
/// speed it can cross a session boundary before the watcher's next tick.
pub(crate) fn refresh_session<R: Runtime>(handle: &AppHandle<R>, sdk: &mut IracingSDK) {
    let state = handle.state::<AppState>();
    let fields = sdk.enumerate_vars();
    *state.field_cache.lock().unwrap() = fields;

    // enumerate_vars filled the offsets, so SessionNum is readable here.
    let session_num = sdk.read_var_int("SessionNum");
    let replaying = state.replay_active();
    let session_info = sdk.read_session_info().map(|yaml| {
        let mut info = parse_session_info(&yaml, wall_clock_hms(), session_num);
        if replaying {
            // Zero ids make the hub key every replay as a new `local-<ts>` session.
            info.session_id = 0;
            info.sub_session_id = 0;
        }
        info!("session changed: {} @ {}", info.session_type, info.track_name);
        info
    });
    {
        *state.current_session.lock().unwrap() = session_info.clone();
        let _ = state.session_watch_tx.send(session_info.clone());
    }
    let _ = handle.emit("iracing://session-changed", &session_info);
}

pub fn spawn_connection_watcher<R: Runtime>(handle: AppHandle<R>) {
    std::thread::spawn(move || {
        let mut was_connected = false;
        let mut last_session_update: i32 = -1;
        let mut tick: u32 = 0;

        loop {
            std::thread::sleep(TICK_SLEEP);
            tick = tick.wrapping_add(1);

            let is_connection_poll_tick = tick % CONNECT_EVERY_N_TICKS == 0;

            if is_connection_poll_tick && handle.state::<AppState>().replay_active() && source::live_connected() {
                crate::commands::stop_replay_with(&handle, Some("iRacing started, so the replay was stopped.".into()));
            }

            // Open SDK to get a fresh snapshot of shared memory.
            // On Windows this is ~4 syscalls + 1 MB copy; negligible for a dev tool.
            // On non-Windows open() always fails, so we just log + skip below.
            let sdk = match source::open_for_watcher(&handle.state::<AppState>()) {
                Ok(s) => s,
                Err(e) => {
                    if is_connection_poll_tick {
                        warn!("iRacing shared memory unavailable: {e}");
                        if was_connected {
                            emit_disconnected(&handle);
                            was_connected = false;
                            last_session_update = -1;
                        }
                    }
                    continue;
                }
            };

            let connected = sdk.is_connected();

            // ── Connection transitions (only emit on change) ───────────────
            if connected && !was_connected {
                info!("connection status → Connected");
                {
                    let state = handle.state::<AppState>();
                    let _ = state.iracing_status.send(ConnectionStatus::Connected);
                }
                let _ = handle.emit("iracing://status-changed", ConnectionStatus::Connected);
                was_connected = true;
            } else if !connected && was_connected {
                emit_disconnected(&handle);
                was_connected = false;
                last_session_update = -1;
                continue;
            }

            if !connected {
                continue;
            }

            // ── Session / field cache ──────────────────────────────────────
            let session_update = sdk.session_info_update();
            if session_update != last_session_update {
                last_session_update = session_update;

                let mut sdk_mut = sdk;
                refresh_session(&handle, &mut sdk_mut);
                continue; // skip tick this iteration — session change is higher priority
            }

            // ── ~10 Hz watchlist tick (every 6th of the 60 Hz loop) ───────────
            if tick % WATCHLIST_EVERY_N_TICKS == 0 {
                let watchlist = {
                    let state = handle.state::<AppState>();
                    let guard = state.watchlist.lock().unwrap();
                    guard.clone()
                };
                if !watchlist.is_empty() {
                    // populate_var_offsets is cheap (header parse only, no value reads).
                    // We call it every tick because each IracingSDK is a fresh snapshot —
                    // var_offsets are not carried over from the session-update branch.
                    let mut sdk = sdk;
                    sdk.populate_var_offsets();
                    let values = sdk.read_watchlist_values(&watchlist);
                    let _ = handle.emit("iracing://telemetry-tick", &values);
                }
            }
        }
    });
}
