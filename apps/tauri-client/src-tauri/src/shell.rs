//! The window shell: close-to-tray, the tray icon and its menu, and showing the window at launch.
//!
//! The tray exists only while `keep_in_tray` is on, and its status text is worked out here from state Rust already
//! holds, because the tray has to be right while the window is hidden and the webview is not the one asking.

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Listener, Manager, WindowEvent};

use crate::account::AccountStatus;
use crate::iracing::types::ConnectionStatus;
use crate::state::{AppState, PublisherStatus};

const TRAY_ID: &str = "main";
const WINDOW: &str = "main";
/// Passed by the startup entry; the window then starts hidden, but only when the tray is on to bring it back.
const HIDDEN_FLAG: &str = "--hidden";

/// One line for the tray menu and its tooltip.
pub fn status_line(
    publisher: &PublisherStatus,
    account: &AccountStatus,
    iracing: &ConnectionStatus,
    camera_control: bool,
) -> String {
    // The publisher idles whenever it has nowhere to send, which is not only when nobody is signed in.
    let publishing = match publisher.state.as_str() {
        "idle" => match account {
            AccountStatus::NoServer | AccountStatus::SignedOut { .. } | AccountStatus::SigningIn => "Not signed in",
            _ => "Not sending",
        },
        "connected" => "Publishing",
        "backoff" => "Reconnecting",
        _ => "Connecting",
    };
    let sim = match iracing {
        ConnectionStatus::Connected => "iRacing connected",
        ConnectionStatus::Connecting => "iRacing connecting",
        ConnectionStatus::Disconnected => "iRacing not running",
    };
    let camera = if camera_control { "Camera control on" } else { "Camera control off" };
    format!("{publishing} · {sim} · {camera}")
}

/// Whether the window starts hidden: asked to by the startup entry, and the tray is there to bring it back.
pub fn starts_hidden(args: &[String], keep_in_tray: bool) -> bool {
    keep_in_tray && args.iter().any(|a| a == HIDDEN_FLAG)
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Called once from `setup`, after the config is loaded.
pub fn init(app: &AppHandle) {
    let keep_in_tray = app.state::<AppState>().config.lock().map(|c| c.keep_in_tray).unwrap_or(false);
    let args: Vec<String> = std::env::args().collect();
    if !starts_hidden(&args, keep_in_tray) {
        show_main_window(app);
    }

    if let Some(window) = app.get_webview_window(WINDOW) {
        let handle = app.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let keep = handle.state::<AppState>().config.lock().map(|c| c.keep_in_tray).unwrap_or(false);
                if keep {
                    api.prevent_close();
                    if let Some(window) = handle.get_webview_window(WINDOW) {
                        let _ = window.hide();
                    }
                }
            }
        });
    }

    // The tray's status follows the same events the Status page listens to.
    for event in ["redis://publisher-status", "iracing://status-changed", "account://changed"] {
        let handle = app.clone();
        app.listen(event, move |_| sync_tray(&handle));
    }
    sync_tray(app);
}

/// Creates the tray while `keep_in_tray` is on, refreshes it, or removes it.
pub fn sync_tray(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (keep, camera) = match state.config.lock() {
        Ok(c) => (c.keep_in_tray, c.camera_control_enabled),
        Err(_) => return,
    };
    if !keep {
        app.remove_tray_by_id(TRAY_ID);
        return;
    }
    let line = {
        let publisher = state.publisher_status.lock().map(|p| p.clone()).unwrap_or_default();
        let account = state.account.status();
        let iracing = state.iracing_status.borrow().clone();
        status_line(&publisher, &account, &iracing, camera)
    };
    let menu = match build_menu(app, &line, camera) {
        Ok(menu) => menu,
        Err(e) => {
            tracing::warn!(error = %e, "could not build the tray menu");
            return;
        }
    };
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_menu(Some(menu));
        let _ = tray.set_tooltip(Some(format!("iEngineer — {line}")));
        return;
    }
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip(format!("iEngineer — {line}"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            "camera" => {
                let on = app.state::<AppState>().config.lock().map(|c| c.camera_control_enabled).unwrap_or(false);
                if let Err(e) = crate::commands::update_config(app, |c| c.camera_control_enabled = !on) {
                    tracing::warn!(error = %e, "tray: could not change camera control");
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    if let Err(e) = builder.build(app) {
        tracing::warn!(error = %e, "could not create the tray icon");
    }
}

fn build_menu(app: &AppHandle, line: &str, camera: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", "Open iEngineer", true, None::<&str>)?;
    let status = MenuItem::with_id(app, "status", line, false, None::<&str>)?;
    let camera = CheckMenuItem::with_id(app, "camera", "Camera control", true, camera, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    Menu::with_items(
        app,
        &[
            &open,
            &status,
            &PredefinedMenuItem::separator(app)?,
            &camera,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn publisher(state: &str) -> PublisherStatus {
        PublisherStatus { state: state.into(), ..PublisherStatus::default() }
    }

    #[test]
    fn status_line_covers_publishing_the_sim_and_the_camera() {
        let signed_out = AccountStatus::SignedOut { message: None };
        assert_eq!(
            status_line(&publisher("connected"), &signed_out, &ConnectionStatus::Connected, true),
            "Publishing · iRacing connected · Camera control on"
        );
        assert_eq!(
            status_line(&publisher("idle"), &signed_out, &ConnectionStatus::Disconnected, false),
            "Not signed in · iRacing not running · Camera control off"
        );
        assert_eq!(
            status_line(&publisher("backoff"), &signed_out, &ConnectionStatus::Connecting, false),
            "Reconnecting · iRacing connecting · Camera control off"
        );
    }

    #[test]
    fn an_idle_publisher_is_not_called_signed_out_when_someone_is_signed_in() {
        let mismatch = AccountStatus::VersionMismatch {
            server_version: "2.0.0".into(),
            client_version: "1.6.0".into(),
        };
        let no_redis = AccountStatus::SignedIn { display_name: "A".into(), redis_target: None };
        for account in [mismatch, no_redis] {
            assert_eq!(
                status_line(&publisher("idle"), &account, &ConnectionStatus::Disconnected, false),
                "Not sending · iRacing not running · Camera control off"
            );
        }
    }

    #[test]
    fn hidden_start_needs_both_the_flag_and_the_tray() {
        let with_flag = vec!["iengineer".to_string(), "--hidden".to_string()];
        let without = vec!["iengineer".to_string()];
        assert!(starts_hidden(&with_flag, true));
        assert!(!starts_hidden(&with_flag, false), "no tray, no way back: show the window");
        assert!(!starts_hidden(&without, true));
    }
}
