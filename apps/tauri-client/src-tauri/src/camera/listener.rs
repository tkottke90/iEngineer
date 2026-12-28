//! `camera:command` subscriber: validates each command against the protocol
//! and the current iRacing session, drives `CameraController`, and publishes a
//! `camera:ack` for every command addressed to this client. A command for
//! another client is dropped without an ack.

use futures::StreamExt;
use redis::AsyncCommands;
use tauri::{AppHandle, Manager};
use tokio::task::JoinHandle;

use crate::camera::commands::{CameraController, CameraError, CAMERA_SUPPORTED};
use crate::contracts::camera::{
    parse_command, CameraAck, CameraAckStatus, CameraAction, CameraCommand, CameraTarget, CAMERA_ACK_CHANNEL,
    CAMERA_COMMAND_CHANNEL, CAMERA_PROTOCOL_VERSION, REASON_DISABLED, REASON_DRIVING,
};
use crate::iracing::types::{ConnectionStatus, SessionInfo};
use crate::redis::supervisor::supervise_with;
use crate::state::AppState;
use crate::telemetry::publisher_task::unix_ms;

/// Everything the decision needs, captured at the moment a command arrives.
pub struct CameraContext<'a> {
    pub client_id: &'a str,
    /// The user opted in to camera control on this client.
    pub camera_enabled: bool,
    /// Refuse while the driver is in the car, even when enabled.
    pub refuse_while_driving: bool,
    pub in_car: bool,
    pub camera_supported: bool,
    pub iracing_connected: bool,
    pub session: Option<&'a SessionInfo>,
    /// iRacing's `CamCameraState`, needed to change its interface.
    pub camera_state: Option<u32>,
}

#[derive(Debug, PartialEq)]
pub enum Decision {
    /// Addressed to another client: no ack.
    Ignore,
    /// Answer without touching iRacing.
    Ack {
        id: String,
        status: CameraAckStatus,
        reason: Option<String>,
    },
    /// Valid for this session: send the broadcast.
    Switch(CameraCommand),
    /// Show or hide iRacing's interface, from the camera state it reports now.
    SetUi { id: String, state: u32, visible: bool },
    /// Follow the car iRacing picks.
    Follow { id: String, target: CameraTarget, group: u32, camera: u32 },
}

fn ack(id: impl Into<String>, status: CameraAckStatus, reason: impl Into<String>) -> Decision {
    Decision::Ack {
        id: id.into(),
        status,
        reason: Some(reason.into()),
    }
}

/// True when the command names a different client. A command that does not
/// name one at all is not "for someone else": it is answered with a rejection.
fn addressed_elsewhere(raw: &str, client_id: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|v| v.get("targetClientId")?.as_str().map(|t| t != client_id))
        .unwrap_or(false)
}

/// Validate a raw command. Order: addressed to this client → protocol shape →
/// opt-in → driver not in the car → platform support → iRacing/session state →
/// car and group exist in this session.
pub fn decide(raw: &str, ctx: &CameraContext) -> Decision {
    if addressed_elsewhere(raw, ctx.client_id) {
        return Decision::Ignore;
    }
    let cmd = match parse_command(raw) {
        Ok(c) => c,
        Err(r) => return ack(r.id.unwrap_or_default(), CameraAckStatus::Rejected, r.reason),
    };
    if !ctx.camera_enabled {
        return ack(cmd.id, CameraAckStatus::Rejected, REASON_DISABLED);
    }
    if ctx.refuse_while_driving && ctx.in_car {
        return ack(cmd.id, CameraAckStatus::Rejected, REASON_DRIVING);
    }    if !ctx.camera_supported {
        return ack(
            cmd.id,
            CameraAckStatus::Unsupported,
            "camera control is only supported on Windows",
        );
    }
    if matches!(cmd.action, CameraAction::ShowUi | CameraAction::HideUi) {
        return match ctx.camera_state.filter(|_| ctx.iracing_connected) {
            Some(state) => Decision::SetUi {
                visible: cmd.action == CameraAction::ShowUi,
                id: cmd.id,
                state,
            },
            None => ack(cmd.id, CameraAckStatus::Rejected, "iRacing is not running"),
        };
    }
    let session = match (ctx.iracing_connected, ctx.session) {
        (true, Some(s)) => s,
        _ => return ack(cmd.id, CameraAckStatus::Rejected, "no active iRacing session"),
    };
    let car = cmd.car_number.as_deref().unwrap_or_default();
    let group = cmd.group.unwrap_or_default();
    let target = cmd.follow.filter(|_| cmd.action == CameraAction::Follow);
    if target.is_none() && !session.drivers.iter().any(|d| d.car_number == car) {
        return ack(
            cmd.id.clone(),
            CameraAckStatus::Rejected,
            format!("car #{car} is not in this session"),
        );
    }
    if !session.camera_groups.iter().any(|g| g.group_num == group) {
        return ack(
            cmd.id.clone(),
            CameraAckStatus::Rejected,
            format!("camera group {group} is not in this session"),
        );
    }
    match target {
        Some(target) => Decision::Follow {
            id: cmd.id,
            target,
            group,
            camera: cmd.camera.unwrap_or_default(),
        },
        None => Decision::Switch(cmd),
    }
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

/// Handle one raw message end to end and build the ack (none for a command
/// addressed to another client).
fn handle_message(app: &AppHandle, raw: &str) -> Option<CameraAck> {
    let state = app.state::<AppState>();
    let (client_id, camera_enabled, refuse_while_driving) = state
        .config
        .lock()
        .map(|c| (c.client_id.clone(), c.camera_control_enabled, c.camera_refuse_while_driving))
        .unwrap_or_default();
    let in_car = state.in_car.load(std::sync::atomic::Ordering::Relaxed);
    // A replay is not iRacing, so a camera command is answered "no active iRacing session".
    let iracing_connected = !state.replay_active()
        && matches!(*state.iracing_status.borrow(), ConnectionStatus::Connected);
    let session = state.current_session.lock().ok().and_then(|s| s.clone());
    let decision = decide(
        raw,
        &CameraContext {
            client_id: &client_id,
            camera_enabled,
            refuse_while_driving,
            in_car,
            camera_supported: CAMERA_SUPPORTED,
            iracing_connected,
            session: session.as_ref(),
            camera_state: state.camera_state.lock().ok().and_then(|s| *s),
        },
    );

    let (id, status, reason) = match decision {
        Decision::Ignore => return None,
        Decision::Ack { id, status, reason } => (id, status, reason),
        Decision::SetUi { id, state, visible } => {
            let (status, reason) = switch_outcome(CameraController.set_ui_visible(state, visible));
            tracing::info!(%id, visible, ?status, "iRacing interface command handled");
            (id, status, reason)
        }
        Decision::Follow { id, target, group, camera } => {
            let result = CameraController.follow(target, group as u16, camera as u16);
            let (status, reason) = switch_outcome(result);
            tracing::info!(%id, ?target, group, camera, ?status, "camera follow handled");
            (id, status, reason)
        }
        Decision::Switch(cmd) => {
            let car = cmd.car_number.as_deref().unwrap_or_default();
            let (group, camera) = (cmd.group.unwrap_or_default(), cmd.camera.unwrap_or_default());
            let result = CameraController.switch_camera(car, group as u16, camera as u16);
            let (status, reason) = switch_outcome(result);
            tracing::info!(
                id = %cmd.id, %car, group, camera,
                ?status, "camera command handled"
            );
            (cmd.id, status, reason)
        }
    };
    if status != CameraAckStatus::Applied {
        tracing::warn!(%id, ?status, reason = reason.as_deref().unwrap_or(""), "camera command not applied");
    }
    Some(CameraAck {
        v: CAMERA_PROTOCOL_VERSION,
        id,
        status,
        reason,
        client_id,
        ts: unix_ms(),
    })
}

/// Subscribe to `camera:command` at `url` and answer every message on
/// `camera:ack` with `handler`'s ack (none: no answer). The returned task ends when the
/// connection drops (the supervisor then reconnects).
pub(crate) async fn start_listener_with<H>(url: String, handler: H) -> anyhow::Result<JoinHandle<()>>
where
    H: Fn(&str) -> Option<CameraAck> + Send + 'static,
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
            let Some(ack) = handler(&raw) else {
                continue;
            };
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
    let on_auth_failed = {
        let app = app.clone();
        move || crate::account::reregister_after_auth_failure(&app)
    };
    supervise_with("camera-listener", url_rx, on_auth_failed, move |url| {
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
            session_num: Some(2),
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
            tire_compounds: vec![],
        }
    }

    const ME: &str = "me";

    fn raw(car: &str, group: u32) -> String {
        raw_for(ME, car, group)
    }

    fn raw_for(target: &str, car: &str, group: u32) -> String {
        serde_json::json!({
            "v": 1, "id": "abc", "targetClientId": target, "issuedAt": 1, "action": "switch_num",
            "carNumber": car, "group": group, "camera": 0
        })
        .to_string()
    }

    /// An opted-in, supported, connected client whose driver is out of the car.
    fn ok_ctx(s: &SessionInfo) -> CameraContext<'_> {
        CameraContext {
            client_id: ME,
            camera_enabled: true,
            refuse_while_driving: true,
            in_car: false,
            camera_supported: true,
            iracing_connected: true,
            camera_state: Some(0x0001),
            session: Some(s),
        }
    }

    fn status_of(d: &Decision) -> (Option<CameraAckStatus>, Option<&str>) {
        match d {
            Decision::Ack { status, reason, .. } => (Some(*status), reason.as_deref()),
            Decision::Switch(_)
            | Decision::SetUi { .. }
            | Decision::Follow { .. }
            | Decision::Ignore => (None, None),
        }
    }

    #[test]
    fn decision_table() {
        let s = session();
        // Valid → switch.
        assert!(matches!(decide(&raw("007", 9), &ok_ctx(&s)), Decision::Switch(_)));

        // Protocol errors are rejected before anything else.
        let d = decide("{bad", &ok_ctx(&s));
        assert_eq!(status_of(&d), (Some(CameraAckStatus::Rejected), Some("invalid JSON")));

        // Unsupported platform.
        let ctx = CameraContext { camera_supported: false, ..ok_ctx(&s) };
        assert_eq!(status_of(&decide(&raw("007", 9), &ctx)).0, Some(CameraAckStatus::Unsupported));

        // iRacing disconnected / no session.
        let ctx = CameraContext { iracing_connected: false, ..ok_ctx(&s) };
        assert_eq!(
            status_of(&decide(&raw("007", 9), &ctx)),
            (Some(CameraAckStatus::Rejected), Some("no active iRacing session"))
        );
        let ctx = CameraContext { session: None, ..ok_ctx(&s) };
        assert_eq!(status_of(&decide(&raw("007", 9), &ctx)).0, Some(CameraAckStatus::Rejected));

        // Unknown car (leading zeros matter) and unknown group.
        assert_eq!(
            status_of(&decide(&raw("7", 9), &ok_ctx(&s))),
            (Some(CameraAckStatus::Rejected), Some("car #7 is not in this session"))
        );
        assert_eq!(
            status_of(&decide(&raw("007", 3), &ok_ctx(&s))),
            (Some(CameraAckStatus::Rejected), Some("camera group 3 is not in this session"))
        );
    }

    #[test]
    fn a_command_for_another_client_is_dropped_without_an_ack() {
        let s = session();
        assert_eq!(decide(&raw_for("someone-else", "007", 9), &ok_ctx(&s)), Decision::Ignore);
        // Even when this client would have rejected it.
        let ctx = CameraContext { camera_enabled: false, ..ok_ctx(&s) };
        assert_eq!(decide(&raw_for("someone-else", "007", 9), &ctx), Decision::Ignore);
    }

    #[test]
    fn a_command_naming_no_target_is_rejected_not_ignored() {
        let s = session();
        let raw = serde_json::json!({
            "v": 1, "id": "abc", "issuedAt": 1, "action": "switch_num",
            "carNumber": "007", "group": 9, "camera": 0
        })
        .to_string();
        assert_eq!(status_of(&decide(&raw, &ok_ctx(&s))).0, Some(CameraAckStatus::Rejected));
    }

    #[test]
    fn camera_control_is_opt_in() {
        let s = session();
        let ctx = CameraContext { camera_enabled: false, ..ok_ctx(&s) };
        assert_eq!(
            status_of(&decide(&raw("007", 9), &ctx)),
            (Some(CameraAckStatus::Rejected), Some("disabled"))
        );
        // Disabled wins over unsupported: the user's choice is the first answer.
        let ctx = CameraContext { camera_enabled: false, camera_supported: false, ..ok_ctx(&s) };
        assert_eq!(status_of(&decide(&raw("007", 9), &ctx)).1, Some("disabled"));
    }

    #[test]
    fn a_driver_in_the_car_is_not_moved_unless_the_guard_is_off() {
        let s = session();
        let ctx = CameraContext { in_car: true, ..ok_ctx(&s) };
        assert_eq!(
            status_of(&decide(&raw("007", 9), &ctx)),
            (Some(CameraAckStatus::Rejected), Some("driving"))
        );
        let ctx = CameraContext { in_car: true, refuse_while_driving: false, ..ok_ctx(&s) };
        assert!(matches!(decide(&raw("007", 9), &ctx), Decision::Switch(_)));
    }

    #[test]
    fn rejected_ack_keeps_command_id() {
        let s = session();
        let ctx = CameraContext { camera_supported: false, session: None, ..ok_ctx(&s) };
        match decide(&raw("007", 9), &ctx) {
            Decision::Ack { id, .. } => assert_eq!(id, "abc"),
            other => panic!("expected ack, got {other:?}"),
        }
    }

    /// Round trip over a real Redis (REDIS_URL, default localhost): a command
    /// published on camera:command produces an ack on camera:ack, and a command
    /// for another client produces none.
    #[tokio::test]
    async fn redis_round_trip_command_to_ack() {
        let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into());
        let s = session();
        let handle = start_listener_with(url.clone(), move |raw| {
            let ctx = CameraContext { camera_supported: false, ..ok_ctx(&s) };
            let (id, status, reason) = match decide(raw, &ctx) {
                Decision::Ignore => return None,
                Decision::Ack { id, status, reason } => (id, status, reason),
                Decision::Switch(c) => (c.id, CameraAckStatus::Applied, None),
                Decision::SetUi { id, .. } | Decision::Follow { id, .. } => {
                    (id, CameraAckStatus::Applied, None)
                }
            };
            Some(CameraAck { v: 1, id, status, reason, client_id: ME.into(), ts: 0 })
        })
        .await
        .expect("listener subscribes");

        let client = redis::Client::open(url).unwrap();
        let mut acks = client.get_async_pubsub().await.unwrap();
        acks.subscribe(CAMERA_ACK_CHANNEL).await.unwrap();
        let mut conn = client.get_multiplexed_async_connection().await.unwrap();
        for command in [raw_for("someone-else", "007", 9), raw("007", 9)] {
            let receivers: i64 = redis::cmd("PUBLISH")
                .arg(CAMERA_COMMAND_CHANNEL)
                .arg(command)
                .query_async(&mut conn)
                .await
                .unwrap();
            assert!(receivers >= 1, "listener is subscribed");
        }

        // The first ack is for the second command: the first was not answered.
        let mut stream = acks.into_on_message();
        let msg = tokio::time::timeout(std::time::Duration::from_secs(3), stream.next())
            .await
            .expect("ack within 3 s")
            .unwrap();
        let ack: CameraAck = serde_json::from_str(&msg.get_payload::<String>().unwrap()).unwrap();
        assert_eq!(ack.id, "abc");
        assert_eq!(ack.client_id, ME);
        assert_eq!(ack.status, CameraAckStatus::Unsupported);
        let more = tokio::time::timeout(std::time::Duration::from_millis(300), stream.next()).await;
        assert!(more.is_err(), "no second ack");
        handle.abort();
    }

    #[test]
    fn ui_command_needs_a_reported_camera_state() {
        let s = session();
        let raw = r#"{"v":1,"id":"u","targetClientId":"ME","issuedAt":1,"action":"hide_ui"}"#.replace("ME", ME);
        assert_eq!(
            decide(&raw, &ok_ctx(&s)),
            Decision::SetUi { id: "u".into(), state: 0x0001, visible: false }
        );
        let ctx = CameraContext { camera_state: None, ..ok_ctx(&s) };
        assert!(matches!(decide(&raw, &ctx), Decision::Ack { status: CameraAckStatus::Rejected, .. }));
        let ctx = CameraContext { in_car: true, ..ok_ctx(&s) };
        assert!(matches!(decide(&raw, &ctx), Decision::Ack { status: CameraAckStatus::Rejected, .. }));
    }

    #[test]
    fn follow_checks_the_group_but_no_car() {
        let s = session();
        let raw = r#"{"v":1,"id":"f","targetClientId":"ME","issuedAt":1,"action":"follow","follow":"exciting","group":9}"#
            .replace("ME", ME);
        assert_eq!(
            decide(&raw, &ok_ctx(&s)),
            Decision::Follow { id: "f".into(), target: CameraTarget::Exciting, group: 9, camera: 0 }
        );
    }

    #[test]
    fn switch_outcomes() {
        assert_eq!(switch_outcome(Ok(())), (CameraAckStatus::Applied, None));
        assert_eq!(switch_outcome(Err(CameraError::Unsupported)).0, CameraAckStatus::Unsupported);
        assert_eq!(switch_outcome(Err(CameraError::Send("x".into()))).0, CameraAckStatus::Error);
    }
}
