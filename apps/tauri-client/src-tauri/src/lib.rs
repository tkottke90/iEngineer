mod account;
mod camera;
mod commands;
mod contracts;
mod iracing;
mod logging;
mod obs;
mod redis;
mod replay;
mod shell;
mod state;
mod telemetry;
mod updates;

use commands::*;
use state::AppState;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        // First, so a second launch is handed to the running app before anything else starts.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            shell::show_main_window(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        // The startup entry carries --hidden; adding or removing it is the user's switch only (`set_autostart`).
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .manage(state::AppState::default())
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            set_camera_control_enabled,
            set_camera_refuse_while_driving,
            set_keep_in_tray,
            obs_status,
            set_obs_enabled,
            set_obs_url,
            set_obs_password,
            autostart_status,
            set_autostart,
            check_redis,
            get_iracing_status,
            get_session_data,
            list_telemetry_fields,
            get_watchlist,
            set_watchlist,
            get_focused_car_data,
            get_sdk_debug,
            get_debug_snapshot,
            get_publisher_status,
            get_client_info,
            replay_pick_file,
            replay_inspect,
            replay_start,
            replay_play,
            replay_pause,
            replay_set_speed,
            replay_stop,
            get_replay_status,
            account_status,
            account_sign_in,
            account_cancel_sign_in,
            account_retry,
            account_sign_out,
            update_status,
            update_check,
            update_install,
            open_docs,
        ])
        .setup(|app| {
            // Logging first so every later task logs to stdout and the on-disk
            // file (the console is detached in Windows release builds).
            logging::init(app.handle());

            // Load the persisted config before anything reads it.
            match app.path().app_data_dir() {
                Ok(data_dir) => {
                    let mut loaded = state::AppConfig::load_from(&data_dir);
                    if loaded.ensure_client_id() {
                        if let Err(e) = loaded.save_to(&data_dir) {
                            tracing::warn!(error = %e, "could not persist generated client id");
                        }
                    }
                    let state = app.state::<AppState>();
                    if let Ok(mut cfg) = state.config.lock() {
                        *cfg = loaded;
                    };
                }
                Err(e) => {
                    tracing::warn!(error = %e, "app data dir unresolved — settings will not persist this session");
                    if let Ok(mut cfg) = app.state::<AppState>().config.lock() {
                        cfg.ensure_client_id();
                    };
                }
            }

            shell::init(app.handle());

            // Looks for a newer release shortly after launch and every few hours; installing waits for the user.
            tauri::async_runtime::spawn(updates::spawn_update_loop(app.handle().clone()));
            // Desktop sign-in: refresh the kept one and register this client again.
            tauri::async_runtime::spawn(account::restore(app.handle().clone()));
            iracing::spawn_connection_watcher(app.handle().clone());
            tauri::async_runtime::spawn(telemetry::spawn_publisher_task(app.handle().clone()));
            tauri::async_runtime::spawn(commands::spawn_replay_status_loop(app.handle().clone()));
            tauri::async_runtime::spawn(telemetry::debug_snapshot::spawn_debug_loop(
                app.handle().clone(),
            ));
            // Camera control: presence heartbeat + camera:command subscriber.
            tauri::async_runtime::spawn(camera::presence::spawn_presence(app.handle().clone()));
            tauri::async_runtime::spawn(camera::listener::spawn_camera_listener(
                app.handle().clone(),
            ));
            // OBS control: the connection and its Redis relay.
            tauri::async_runtime::spawn(obs::spawn(app.handle().clone()));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
