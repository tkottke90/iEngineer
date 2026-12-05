mod camera;
mod commands;
mod contracts;
mod iracing;
mod logging;
mod redis;
mod state;
mod telemetry;

use commands::*;
use state::AppState;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .manage(state::AppState::default())
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            check_redis,
            get_iracing_status,
            get_session_data,
            list_telemetry_fields,
            get_watchlist,
            set_watchlist,
            get_focused_car_data,
            get_sdk_debug,
            get_debug_snapshot,
        ])
        .setup(|app| {
            // Logging first so every later task logs to stdout and the on-disk
            // file (the console is detached in Windows release builds).
            logging::init(app.handle());

            // Load the persisted config before anything reads it.
            match app.path().app_data_dir() {
                Ok(data_dir) => {
                    let loaded = state::AppConfig::load_from(&data_dir);
                    let state = app.state::<AppState>();
                    let _ = state.redis_url_watch_tx.send(loaded.redis_url.clone());
                    if let Ok(mut cfg) = state.config.lock() {
                        *cfg = loaded;
                    };
                }
                Err(e) => {
                    tracing::warn!(error = %e, "app data dir unresolved — settings will not persist this session");
                }
            }

            iracing::spawn_connection_watcher(app.handle().clone());
            tauri::async_runtime::spawn(telemetry::spawn_publisher_task(app.handle().clone()));
            tauri::async_runtime::spawn(telemetry::debug_snapshot::spawn_debug_loop(
                app.handle().clone(),
            ));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
