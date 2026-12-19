//! Presence heartbeat: `SET iracing:client:presence:<clientId> <json> EX 6` every
//! 2 s so the hub can tell which racing clients are connected, what each
//! supports, whether its user allows camera control, and whether its driver is
//! in the car.

use std::sync::atomic::Ordering;
use std::time::Duration;

use redis::AsyncCommands;
use tauri::{AppHandle, Manager};
use tokio::task::JoinHandle;

use crate::camera::commands::CAMERA_SUPPORTED;
use crate::contracts::camera::{
    presence_key, ClientPresence, CAMERA_PROTOCOL_VERSION, PRESENCE_REFRESH_SECS, PRESENCE_TTL_SECS,
};
use crate::iracing::types::ConnectionStatus;
use crate::redis::supervisor::supervise_with;
use crate::state::AppState;
use crate::telemetry::publisher_task::unix_ms;

pub fn presence_payload(
    client_id: &str,
    iracing_connected: bool,
    camera_enabled: bool,
    in_car: bool,
    ts: u64,
) -> ClientPresence {
    ClientPresence {
        v: CAMERA_PROTOCOL_VERSION,
        client_id: client_id.to_string(),
        platform: std::env::consts::OS.to_string(),
        camera_supported: CAMERA_SUPPORTED,
        camera_enabled,
        in_car,
        iracing_connected,
        ts,
    }
}

async fn start_presence(app: AppHandle, url: String) -> anyhow::Result<JoinHandle<()>> {
    let client = redis::Client::open(url)?;
    let mut conn = client.get_multiplexed_async_connection().await?;

    Ok(tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(PRESENCE_REFRESH_SECS));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            let (key, payload) = {
                let state = app.state::<AppState>();
                let (client_id, camera_enabled) = state
                    .config
                    .lock()
                    .map(|c| (c.client_id.clone(), c.camera_control_enabled))
                    .unwrap_or_default();
                // A replay is not iRacing: this client must not look like a driver in a car.
                let replaying = state.replay_active();
                let connected = !replaying
                    && matches!(*state.iracing_status.borrow(), ConnectionStatus::Connected);
                let in_car = !replaying && state.in_car.load(Ordering::Relaxed);
                (
                    presence_key(&client_id),
                    presence_payload(&client_id, connected, camera_enabled, in_car, unix_ms()),
                )
            };
            let Ok(json) = serde_json::to_string(&payload) else {
                continue;
            };
            if let Err(e) = conn
                .set_ex::<_, _, ()>(key, json, PRESENCE_TTL_SECS)
                .await
            {
                tracing::warn!(error = %e, "presence heartbeat failed — reconnecting");
                break;
            }
        }
    }))
}

/// Run the supervised presence heartbeat for the app lifetime.
pub async fn spawn_presence(app: AppHandle) {
    let url_rx = app.state::<AppState>().redis_url_watch_tx.subscribe();
    let on_auth_failed = {
        let app = app.clone();
        move || crate::account::reregister_after_auth_failure(&app)
    };
    supervise_with("presence", url_rx, on_auth_failed, move |url| start_presence(app.clone(), url)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payload_reports_platform_and_support() {
        let p = presence_payload("c1", true, true, false, 42);
        assert_eq!(p.v, 1);
        assert_eq!(p.client_id, "c1");
        assert_eq!(p.platform, std::env::consts::OS);
        assert_eq!(p.camera_supported, cfg!(target_os = "windows"));
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains(r#""cameraSupported""#) && json.contains(r#""iracingConnected":true"#));
        assert!(json.contains(r#""cameraEnabled":true"#) && json.contains(r#""inCar":false"#));
    }

    #[test]
    fn ttl_outlives_several_refreshes() {
        assert!(PRESENCE_TTL_SECS >= PRESENCE_REFRESH_SECS * 2);
    }
}
