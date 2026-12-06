//! `camera:command` subscriber: validates each command against the protocol
//! and the current iRacing session, drives `CameraController`, and publishes a
//! `camera:ack` for every command it receives.

use futures::StreamExt;
use redis::AsyncCommands;
use tauri::{AppHandle, Manager};
use tokio::task::JoinHandle;

use crate::camera::commands::{CameraController, CameraError, CAMERA_SUPPORTED};
use crate::contracts::camera::{
    parse_command, CameraAck, CameraAckStatus, CameraCommand, CAMERA_ACK_CHANNEL,
    CAMERA_COMMAND_CHANNEL, CAMERA_PROTOCOL_VERSION,
};
use crate::iracing::types::{ConnectionStatus, SessionInfo};
use crate::redis::supervisor::supervise;
use crate::state::AppState;
use crate::telemetry::publisher_task::unix_ms;

/// Everything the decision needs, captured at the moment a command arrives.
pub struct CameraContext<'a> {
    pub camera_supported: bool,
    pub iracing_connected: bool,
    pub session: Option<&'a SessionInfo>,
}

#[derive(Debug, PartialEq)]
pub enum Decision {
    /// Answer without touching iRacing.
    Ack {
        id: String,
        status: CameraAckStatus,
        reason: Option<String>,
    },
    /// Valid for this session: send the broadcast.
    Switch(CameraCommand),
}

fn ack(id: impl Into<String>, status: CameraAckStatus, reason: impl Into<String>) -> Decision {
    Decision::Ack {
        id: id.into(),
        status,
        reason: Some(reason.into()),
    }
}

/// Validate a raw command. Order: protocol shape → platform support →
/// iRacing/session state → car and group exist in this session.
pub fn decide(raw: &str, ctx: &CameraContext) -> Decision {
    let cmd = match parse_command(raw) {
        Ok(c) => c,
        Err(r) => return ack(r.id.unwrap_or_default(), CameraAckStatus::Rejected, r.reason),
    };
    if !ctx.camera_supported {
        return ack(
            cmd.id,
            CameraAckStatus::Unsupported,
            "camera control is only supported on Windows",
        );
    }
    let session = match (ctx.iracing_connected, ctx.session) {
        (true, Some(s)) => s,
        _ => return ack(cmd.id, CameraAckStatus::Rejected, "no active iRacing session"),
    };
    if !session.drivers.iter().any(|d| d.car_number == cmd.car_number) {
        return ack(
            cmd.id.clone(),
            CameraAckStatus::Rejected,
            format!("car #{} is not in this session", cmd.car_number),
        );
    }
    if !session.camera_groups.iter().any(|g| g.group_num == cmd.group) {
        return ack(
            cmd.id.clone(),
            CameraAckStatus::Rejected,
            format!("camera group {} is not in this session", cmd.group),
        );
    }
    Decision::Switch(cmd)
}

/// Map the controller result to an ack status.
pub fn switch_outcome(result: Result<(), CameraError>) -> (CameraAckStatus, Option<String>) {
    match result {
        Ok(()) => (CameraAckStatus::Applied, None),
        Err(CameraError::Unsupported) => (
            CameraAckStatus::Unsupported,
            Some(CameraError::Unsupported.to_string()),
        ),
        Err(CameraError::InvalidCarNumber) => (
            CameraAckStatus::Rejected,
            Some(CameraError::InvalidCarNumber.to_string()),
        ),
        Err(e @ CameraError::Send(_)) => (CameraAckStatus::Error, Some(e.to_string())),
    }
}

/// Handle one raw message end to end and build the ack.
fn handle_message(app: &AppHandle, raw: &str) -> CameraAck {
    let state = app.state::<AppState>();
    let client_id = state
        .config
        .lock()
        .map(|c| c.client_id.clone())
        .unwrap_or_default();
    let iracing_connected = matches!(*state.iracing_status.borrow(), ConnectionStatus::Connected);
    let session = state.current_session.lock().ok().and_then(|s| s.clone());
    let decision = decide(
        raw,
        &CameraContext {
            camera_supported: CAMERA_SUPPORTED,
            iracing_connected,
            session: session.as_ref(),
        },
    );

    let (id, status, reason) = match decision {
        Decision::Ack { id, status, reason } => (id, status, reason),
        Decision::Switch(cmd) => {
            let result = CameraController.switch_camera(
                &cmd.car_number,
                cmd.group as u16,
                cmd.camera as u16,
            );
            let (status, reason) = switch_outcome(result);
            tracing::info!(
                id = %cmd.id, car = %cmd.car_number, group = cmd.group, camera = cmd.camera,
                ?status, "camera command handled"
            );
            (cmd.id, status, reason)
        }
    };
    if status != CameraAckStatus::Applied {
        tracing::warn!(%id, ?status, reason = reason.as_deref().unwrap_or(""), "camera command not applied");
    }
    CameraAck {
        v: CAMERA_PROTOCOL_VERSION,
        id,
        status,
        reason,
        client_id,
        ts: unix_ms(),
    }
}

/// Subscribe to `camera:command` at `url` and answer every message on
/// `camera:ack` with `handler`'s ack. The returned task ends when the
/// connection drops (the supervisor then reconnects).
pub(crate) async fn start_listener_with<H>(url: String, handler: H) -> anyhow::Result<JoinHandle<()>>
where
    H: Fn(&str) -> CameraAck + Send + 'static,
{
    let client = redis::Client::open(url)?;
    let mut pubsub = client.get_async_pubsub().await?;
    pubsub.subscribe(CAMERA_COMMAND_CHANNEL).await?;
    let mut ack_conn = client.get_multiplexed_async_connection().await?;

    Ok(tokio::spawn(async move {
        let mut messages = pubsub.into_on_message();
        while let Some(msg) = messages.next().await {
            let Ok(raw) = msg.get_payload::<String>() else {
                continue;
            };
            let ack = handler(&raw);
            let json = match serde_json::to_string(&ack) {
                Ok(j) => j,
                Err(e) => {
                    tracing::error!(error = %e, "camera ack serialization failed");
                    continue;
                }
            };
            if let Err(e) = ack_conn.publish::<_, _, ()>(CAMERA_ACK_CHANNEL, json).await {
                tracing::warn!(error = %e, "camera ack publish failed — reconnecting");
                break;
            }
        }
    }))
}

/// Run the supervised `camera:command` subscriber for the app lifetime.
pub async fn spawn_camera_listener(app: AppHandle) {
    let url_rx = app.state::<AppState>().redis_url_watch_tx.subscribe();
    supervise("camera-listener", url_rx, move |url| {
        let app = app.clone();
        start_listener_with(url, move |raw| handle_message(&app, raw))
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::iracing::types::{CameraGroup, SessionDriver};

    fn session() -> SessionInfo {
        SessionInfo {
            track_name: "Okayama".into(),
            track_display_name: None,
            track_config_name: None,
            session_type: "Race".into(),
            car_name: "MX-5".into(),
            wall_clock_time: "12:00:00".into(),
            player_car_idx: 1,
            session_id: 1,
            sub_session_id: 2,
            fuel_max_ltr: None,
            max_fuel_pct: None,
            player_user_id: None,
            drivers: vec![SessionDriver {
                car_idx: 1,
                user_name: "Jane".into(),
                car_number: "007".into(),
                team_name: "Jane".into(),
                car_class_id: 1,
                car_class_short_name: "MX5".into(),
                car_screen_name: "MX-5".into(),
                is_spectator: false,
                is_pace_car: false,
                ..Default::default()
            }],
            camera_groups: vec![CameraGroup {
                group_num: 9,
                group_name: "TV1".into(),
            }],
        }
    }

    fn raw(car: &str, group: u32) -> String {
        serde_json::json!({
            "v": 1, "id": "abc", "issuedAt": 1, "action": "switch_num",
            "carNumber": car, "group": group, "camera": 0
        })
        .to_string()
    }

    fn status_of(d: &Decision) -> (Option<CameraAckStatus>, Option<&str>) {
        match d {
            Decision::Ack { status, reason, .. } => (Some(*status), reason.as_deref()),
            Decision::Switch(_) => (None, None),
        }
    }

    #[test]
    fn decision_table() {
        let s = session();
        let ok_ctx = CameraContext {
            camera_supported: true,
            iracing_connected: true,
            session: Some(&s),
        };
        // Valid → switch.
        assert!(matches!(decide(&raw("007", 9), &ok_ctx), Decision::Switch(_)));

        // Protocol errors are rejected before anything else.
        let d = decide("{bad", &ok_ctx);
        assert_eq!(status_of(&d), (Some(CameraAckStatus::Rejected), Some("invalid JSON")));

        // Unsupported platform.
        let ctx = CameraContext { camera_supported: false, ..ok_ctx };
        assert_eq!(status_of(&decide(&raw("007", 9), &ctx)).0, Some(CameraAckStatus::Unsupported));

        // iRacing disconnected / no session.
        let ctx = CameraContext { camera_supported: true, iracing_connected: false, session: Some(&s) };
        assert_eq!(
            status_of(&decide(&raw("007", 9), &ctx)),
            (Some(CameraAckStatus::Rejected), Some("no active iRacing session"))
        );
        let ctx = CameraContext { camera_supported: true, iracing_connected: true, session: None };
        assert_eq!(status_of(&decide(&raw("007", 9), &ctx)).0, Some(CameraAckStatus::Rejected));

        // Unknown car (leading zeros matter) and unknown group.
        let ok_ctx = CameraContext { camera_supported: true, iracing_connected: true, session: Some(&s) };
        assert_eq!(
            status_of(&decide(&raw("7", 9), &ok_ctx)),
            (Some(CameraAckStatus::Rejected), Some("car #7 is not in this session"))
        );
        assert_eq!(
            status_of(&decide(&raw("007", 3), &ok_ctx)),
            (Some(CameraAckStatus::Rejected), Some("camera group 3 is not in this session"))
        );
    }

    #[test]
    fn rejected_ack_keeps_command_id() {
        let ctx = CameraContext { camera_supported: false, iracing_connected: true, session: None };
        match decide(&raw("007", 9), &ctx) {
            Decision::Ack { id, .. } => assert_eq!(id, "abc"),
            other => panic!("expected ack, got {other:?}"),
        }
    }

    /// Round trip over a real Redis (REDIS_URL, default localhost): a command
    /// published on camera:command produces an ack on camera:ack.
    #[tokio::test]
    async fn redis_round_trip_command_to_ack() {
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into());
        let s = session();
        let handle = start_listener_with(url.clone(), move |raw| {
            let ctx = CameraContext { camera_supported: false, iracing_connected: true, session: Some(&s) };
            let (id, status, reason) = match decide(raw, &ctx) {
                Decision::Ack { id, status, reason } => (id, status, reason),
                Decision::Switch(c) => (c.id, CameraAckStatus::Applied, None),
            };
            CameraAck { v: 1, id, status, reason, client_id: "test".into(), ts: 0 }
        })
        .await
        .expect("listener subscribes");

        let client = redis::Client::open(url).unwrap();
        let mut acks = client.get_async_pubsub().await.unwrap();
        acks.subscribe(CAMERA_ACK_CHANNEL).await.unwrap();
        let mut conn = client.get_multiplexed_async_connection().await.unwrap();
        let receivers: i64 = redis::cmd("PUBLISH")
            .arg(CAMERA_COMMAND_CHANNEL)
            .arg(raw("007", 9))
            .query_async(&mut conn)
            .await
            .unwrap();
        assert!(receivers >= 1, "listener is subscribed");

        let mut stream = acks.into_on_message();
        let msg = tokio::time::timeout(std::time::Duration::from_secs(3), stream.next())
            .await
            .expect("ack within 3 s")
            .unwrap();
        let ack: CameraAck = serde_json::from_str(&msg.get_payload::<String>().unwrap()).unwrap();
        assert_eq!(ack.id, "abc");
        assert_eq!(ack.status, CameraAckStatus::Unsupported);
        handle.abort();
    }

    #[test]
    fn switch_outcomes() {
        assert_eq!(switch_outcome(Ok(())), (CameraAckStatus::Applied, None));
        assert_eq!(switch_outcome(Err(CameraError::Unsupported)).0, CameraAckStatus::Unsupported);
        assert_eq!(switch_outcome(Err(CameraError::Send("x".into()))).0, CameraAckStatus::Error);
    }
}
