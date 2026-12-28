use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager, Runtime};
use tracing::{info, warn};

use crate::contracts::events::{
    ConnectionEventPayload, IracingConnectionState, SessionEventPayload, CONN_EVENT_STREAM,
    SESSION_EVENT_STREAM,
};
use crate::account::identity::CLIENT_VERSION;
use crate::iracing::sdk::IracingSDK;
use crate::iracing::watcher::refresh_session;
use crate::replay::source::{self, Due};
use crate::iracing::types::{ConnectionStatus, SessionInfo, TelemetryField, TelemetryValue};
use crate::state::{AppState, PublisherStatus};
use crate::telemetry::downsampler::Downsampler;
use crate::telemetry::publisher::RedisPublisher;
#[cfg(test)]
use crate::telemetry::publisher::{LIVE_STREAM, SESSION_STREAM};

// ── Session-rate field set (contract: Docs/Specs/contracts/redis-streams.md) ──

pub static SESSION_RATE_FIELDS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    [
        "Precipitation",
        "TrackWetness",
        "WeatherDeclaredWet",
        // Fuel
        "FuelLevel",
        "FuelLevelPct",
        "FuelUsePerHour",
        // Coolant / oil
        "WaterTemp",
        "OilTemp",
        "OilPress",
        // Tire temps LF
        "LFtempCL",
        "LFtempCM",
        "LFtempCR",
        // Tire temps RF
        "RFtempCL",
        "RFtempCM",
        "RFtempCR",
        // Tire temps LR
        "LRtempCL",
        "LRtempCM",
        "LRtempCR",
        // Tire temps RR
        "RRtempCL",
        "RRtempCM",
        "RRtempCR",
        // Tire wear LF
        "LFwearL",
        "LFwearM",
        "LFwearR",
        // Tire wear RF
        "RFwearL",
        "RFwearM",
        "RFwearR",
        // Tire wear LR
        "LRwearL",
        "LRwearM",
        "LRwearR",
        // Tire wear RR
        "RRwearL",
        "RRwearM",
        "RRwearR",
        // Lap timing
        "LapCurrentLapTime",
        "LapLastLapTime",
        "LapBestLapTime",
        "LapDeltaToBestLap",
        "LapDeltaToOptimalLap",
        // Session remaining
        "SessionTimeRemain",
        "SessionLapsRemain",
        // Hero position
        "PlayerCarClassPosition",
        "PlayerCarPosition",
        "IncidentCount",
        // All-car positions
        "CarIdxPosition",
        "CarIdxClassPosition",
        // All-car laps
        "CarIdxLap",
        "CarIdxLapCompleted",
        // All-car timing
        "CarIdxLastLapTime",
        "CarIdxBestLapTime",
        "CarIdxEstTime",
        "CarIdxF2Time",
        // All-car status
        "CarIdxOnPitRoad",
        "CarIdxTireCompound",
        "CarIdxFastRepairsUsed",
        // Per-car driver flags: the server reads the blue flag from them
        "CarIdxSessionFlags",
        // Pit service
        "PitSvFlags",
        "PitOptRepairLeft",
        "PitRepairLeft",
    ]
    .into_iter()
    .collect()
});

pub enum SnapshotReason {
    IracingDisconnected,
    RedisConnected,
}

// ── Helpers ───────────────────────────────────────────────────────────────────

pub fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn telemetry_value_to_string(v: &TelemetryValue) -> String {
    match v {
        TelemetryValue::Float(f) => format!("{}", f),
        TelemetryValue::Double(d) => format!("{}", d),
        TelemetryValue::Int(i) => format!("{}", i),
        TelemetryValue::Bool(b) => format!("{}", b),
        TelemetryValue::Bitfield(u) => format!("{}", u),
        TelemetryValue::Char(s) => s.clone(),
        TelemetryValue::FloatArray(arr) => serde_json::to_string(arr).unwrap_or_default(),
        TelemetryValue::IntArray(arr) => serde_json::to_string(arr).unwrap_or_default(),
        TelemetryValue::Unavailable => String::new(),
    }
}

/// `IsOnTrack` is true while the player is in the car (the pit stall included).
/// `None` when the variable is missing or unreadable. Provisional signal: the
/// in-car gate and the camera's `in_car` both read it only through this function.
fn is_on_track(fields: &[TelemetryField]) -> Option<bool> {
    fields
        .iter()
        .find(|f| f.name == "IsOnTrack")
        .and_then(|f| match f.value {
            TelemetryValue::Bool(b) => Some(b),
            _ => None,
        })
}

fn camera_state(fields: &[TelemetryField]) -> Option<u32> {
    fields
        .iter()
        .find(|f| f.name == "CamCameraState")
        .and_then(|f| match f.value {
            TelemetryValue::Bitfield(u) => Some(u),
            _ => None,
        })
}

// ── Publish scopes (contract: Docs/Specs/contracts/redis-streams.md) ─────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// Same for every client: sent by the field-lease holder.
    Field,
    /// The player's own car: sent only while the driver is in the car.
    Car,
    /// Describes this client: always sent.
    Client,
}

/// Explicit Client-scope names. The hub reads these while the driver is out of
/// the car: `IsOnTrack` and `PlayerCarIdx` for the gate, the clock fields for
/// alignment and `SessionNum` for session identity, the incident counters for
/// `IncidentTracker` (provisional: move to Car if they freeze out of the car).
static CLIENT_SCOPE: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    [
        "IsOnTrack",
        "PlayerCarIdx",
        "SessionTime",
        "SessionNum",
        "SessionTick",
        "PlayerCarMyIncidentCount",
        "PlayerCarTeamIncidentCount",
        // A tow can take the car off the track long enough to close the in-car gate, and the hub needs it all through
        // the tow (Docs/Specs/schedule-actuals.md §2).
        "PlayerCarTowTime",
    ]
    .into_iter()
    .collect()
});

/// Session-global values, identical for every client.
static FIELD_SCOPE: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    [
        "SessionFlags",
        "SessionState",
        "SessionTimeRemain",
        "SessionLapsRemain",
        "SessionTimeTotal",
        "SessionLapsTotal",
        "SessionUniqueID",
        "AirTemp",
        "TrackTemp",
        "TrackTempCrew",
        "WeatherType",
        "RelativeHumidity",
        "WindDir",
        "WindVel",
        "Skies",
        "AirDensity",
        "AirPressure",
        "FogLevel",
        "Precipitation",
        "TrackWetness",
        "WeatherDeclaredWet",
    ]
    .into_iter()
    .collect()
});

/// Unlisted variables default to Car, so a new SDK variable is never
/// broadcast by every client.
pub fn scope_of(name: &str) -> Scope {
    if CLIENT_SCOPE.contains(name) || name.starts_with("Cam") {
        Scope::Client
    } else if name.starts_with("CarIdx") || FIELD_SCOPE.contains(name) {
        Scope::Field
    } else {
        Scope::Car
    }
}

/// How long `IsOnTrack` must stay false before Car scope stops, so a brief
/// false (a tow, a reset) does not drop a lap boundary.
const GATE_CLOSE_DEBOUNCE: Duration = Duration::from_secs(1);

/// The in-car gate. Fails open: an unreadable `IsOnTrack` sends everything.
#[derive(Debug, Default)]
pub struct InCarGate {
    false_since: Option<std::time::Instant>,
}

impl InCarGate {
    /// Feed one reading; returns whether Car scope may be sent.
    pub fn update(&mut self, reading: Option<bool>, now: std::time::Instant) -> bool {
        if reading == Some(false) {
            let since = *self.false_since.get_or_insert(now);
            now.duration_since(since) < GATE_CLOSE_DEBOUNCE
        } else {
            self.false_since = None;
            true
        }
    }
}

/// Whether this client currently publishes Field scope. Constant until the
/// field-publisher lease (WP4).
fn holds_field_lease() -> bool {
    true
}

fn session_event_payload(session: &Option<SessionInfo>, client_id: &str) -> SessionEventPayload {
    SessionEventPayload::from_session(session, unix_ms(), client_id)
}

// Returns true on the first tick where session becomes inactive (should log); false thereafter.
fn update_suppression(was_suppressed: &mut bool, session_active: bool) -> bool {
    if !session_active {
        let first = !*was_suppressed;
        *was_suppressed = true;
        return first;
    }
    *was_suppressed = false;
    false
}

// ── FR-009 snapshot ───────────────────────────────────────────────────────────

pub async fn publish_snapshot(
    publisher: &mut RedisPublisher,
    status: &ConnectionStatus,
    current_session: &Option<SessionInfo>,
    reason: SnapshotReason,
) -> anyhow::Result<()> {
    match reason {
        // Path (a): iRacing disconnected — always emit BOTH events
        SnapshotReason::IracingDisconnected => {
            let conn_payload = ConnectionEventPayload {
                status: IracingConnectionState::Disconnected,
                ts: unix_ms(),
                client_id: publisher.client_id().to_string(),
            };
            let conn_json = serde_json::to_string(&conn_payload)?;
            publisher
                .publish_event(CONN_EVENT_STREAM, &conn_json)
                .await?;

            let sess_payload = session_event_payload(&None, publisher.client_id());
            let sess_json = serde_json::to_string(&sess_payload)?;
            publisher
                .publish_event(SESSION_EVENT_STREAM, &sess_json)
                .await?;
        }

        // Paths (b) and (c): Redis (re)connected
        SnapshotReason::RedisConnected => {
            match status {
                // Path (b): Redis reconnected, iRacing still disconnected — ConnectionEvent only
                ConnectionStatus::Disconnected => {
                    let conn_payload = ConnectionEventPayload {
                        status: IracingConnectionState::Disconnected,
                        ts: unix_ms(),
                        client_id: publisher.client_id().to_string(),
                    };
                    let conn_json = serde_json::to_string(&conn_payload)?;
                    publisher
                        .publish_event(CONN_EVENT_STREAM, &conn_json)
                        .await?;
                }

                // Path (c): Redis reconnected, iRacing connected — both events
                ConnectionStatus::Connected | ConnectionStatus::Connecting => {
                    let conn_payload = ConnectionEventPayload {
                        status: IracingConnectionState::Connected,
                        ts: unix_ms(),
                        client_id: publisher.client_id().to_string(),
                    };
                    let conn_json = serde_json::to_string(&conn_payload)?;
                    publisher
                        .publish_event(CONN_EVENT_STREAM, &conn_json)
                        .await?;

                    let sess_payload = session_event_payload(current_session, publisher.client_id());
                    let sess_json = serde_json::to_string(&sess_payload)?;
                    publisher
                        .publish_event(SESSION_EVENT_STREAM, &sess_json)
                        .await?;
                }
            }
        }
    }
    Ok(())
}

// ── Publisher task ────────────────────────────────────────────────────────────

fn set_status<R: Runtime>(
    handle: &AppHandle<R>,
    state: &str,
    url: &str,
    attempt: u32,
    last_error: Option<String>,
) {
    let status = PublisherStatus {
        state: state.into(),
        redis_target: crate::redis::credentials::target_of_url(url),
        last_error,
        attempt,
        since_ms: unix_ms(),
    };
    if let Ok(mut slot) = handle.state::<AppState>().publisher_status.lock() {
        *slot = status.clone();
    }
    let _ = handle.emit("redis://publisher-status", status);
}

/// Per-connection publishing state that lives across ticks.
#[derive(Default)]
struct TickState {
    downsampler: Downsampler,
    was_suppressed: bool,
    gate: InCarGate,
    last_sdk_session_update: Option<i32>,
}

/// Publish one snapshot: a session event if the session changed, the live
/// entry, and every fourth call the session-rate entry. `Err` means a Redis
/// write failed and the caller should reconnect.
async fn publish_tick<R: Runtime>(
    handle: &AppHandle<R>,
    publisher: &mut RedisPublisher,
    tick: &mut TickState,
    mut sdk: IracingSDK,
) -> Result<(), ()> {
    if !sdk.is_connected() {
        return Ok(());
    }

    // T015: counter-based session change detection
    let session_update = sdk.session_info_update();
    if tick.last_sdk_session_update != Some(session_update) {
        tick.last_sdk_session_update = Some(session_update);
        // A replay can cross a session boundary within one tick's batch, before
        // the watcher has looked, so read the new session here rather than publish the old one.
        if handle.state::<AppState>().replay_active() {
            refresh_session(handle, &mut sdk);
        }
        let current_session = handle.state::<AppState>().current_session.lock().unwrap().clone();
        let payload = session_event_payload(&current_session, publisher.client_id());
        match serde_json::to_string(&payload) {
            Ok(json) => {
                if let Err(e) = publisher.publish_event(SESSION_EVENT_STREAM, &json).await {
                    warn!("redis publish session event error: {}", e);
                    return Err(());
                }
            }
            Err(e) => warn!("session event serialization error: {}", e),
        }
    }

    // Read field cache
    sdk.populate_var_offsets();
    let fields = sdk.enumerate_vars();
    let on_track = is_on_track(&fields);
    let car_open = tick.gate.update(on_track, std::time::Instant::now());
    let field_open = holds_field_lease();
    handle
        .state::<AppState>()
        .in_car
        .store(on_track == Some(true), Ordering::Relaxed);
    if let Ok(mut state) = handle.state::<AppState>().camera_state.lock() {
        *state = camera_state(&fields);
    }

    // T020: session suppression gate
    let current_session = handle.state::<AppState>().current_session.lock().unwrap().clone();
    if update_suppression(&mut tick.was_suppressed, current_session.is_some()) {
        info!("telemetry publish suppressed — no active session");
        return Ok(());
    }
    if tick.was_suppressed {
        return Ok(());
    }

    // Build live + session-rate vecs
    let ts_str = unix_ms().to_string();
    let client_str = publisher.client_id().to_string();
    let mut live_fields: Vec<(String, String)> = vec![
        ("_ts".to_string(), ts_str.clone()),
        ("_client".to_string(), client_str.clone()),
        ("_client_version".to_string(), CLIENT_VERSION.to_string()),
    ];
    let mut session_fields: Vec<(String, String)> = vec![
        ("_ts".to_string(), ts_str),
        ("_client".to_string(), client_str),
        ("_client_version".to_string(), CLIENT_VERSION.to_string()),
    ];

    for f in &fields {
        let allowed = match scope_of(&f.name) {
            Scope::Client => true,
            Scope::Car => car_open,
            Scope::Field => field_open,
        };
        if !allowed {
            continue;
        }
        let val = telemetry_value_to_string(&f.value);
        if SESSION_RATE_FIELDS.contains(f.name.as_str()) {
            session_fields.push((f.name.clone(), val));
        } else {
            live_fields.push((f.name.clone(), val));
        }
    }

    // T019: publish live at 60 Hz
    let live_refs: Vec<(&str, &str)> =
        live_fields.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    if let Err(e) = publisher.publish_live(live_refs).await {
        warn!("redis publish_live error: {}", e);
        return Err(());
    }

    // T023: publish session-rate at 15 Hz (every 4th tick)
    if tick.downsampler.should_emit_session() {
        let sess_refs: Vec<(&str, &str)> =
            session_fields.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        if let Err(e) = publisher.publish_session(sess_refs).await {
            warn!("redis publish_session error: {}", e);
            return Err(());
        }
    }
    Ok(())
}

/// When a replay has stopped, finished or failed, and its end-of-session
/// events have been published under its id, remove it so the publisher returns
/// to the real client id. Returns true when it did.
fn finish_replay_if_over<R: Runtime>(handle: &AppHandle<R>) -> bool {
    let state = handle.state::<AppState>();
    let ended = {
        let Ok(mut slot) = state.replay.lock() else { return false };
        match slot.as_ref() {
            Some(active) if !active.running() => slot.take(),
            _ => None,
        }
    };
    let Some(ended) = ended else { return false };
    crate::commands::record_replay_outcome(handle, &ended);
    state.bump_replay_watch();
    true
}

pub async fn spawn_publisher_task<R: Runtime>(handle: AppHandle<R>) {
    let mut backoff = Duration::from_millis(100);
    let max_backoff = Duration::from_secs(8);
    let mut attempt = 0u32;
    let mut url_rx = handle.state::<AppState>().redis_url_watch_tx.subscribe();
    let mut replay_rx = handle.state::<AppState>().replay_watch_tx.subscribe();
    let mut last_error: Option<String> = None;

    loop {
        // Read the URL fresh on each (re)connect; mark the watch as seen so only
        // a change saved after this point triggers a reconnect.
        let url = url_rx.borrow_and_update().clone();
        replay_rx.borrow_and_update();
        // Signed out: no Redis credentials, so idle until sign-in issues them.
        if url.is_empty() {
            set_status(&handle, "idle", &url, 0, None);
            if url_rx.changed().await.is_err() {
                return;
            }
            continue;
        }
        set_status(&handle, "connecting", &url, attempt, last_error.clone());

        // The replay's own id while one is active, so its entries never mix with this client's.
        let client_id = handle.state::<AppState>().publisher_client_id();
        let mut publisher = match RedisPublisher::new(&url, client_id).await {
            Ok(p) => {
                info!("redis publisher connected to {}", crate::redis::credentials::target_of_url(&url));
                attempt = 0;
                backoff = Duration::from_millis(100);
                last_error = None;
                set_status(&handle, "connected", &url, 0, None);
                p
            }
            Err(e) => {
                warn!("redis connect attempt {} failed: {}", attempt, e);
                attempt += 1;
                last_error = Some(e.to_string());
                set_status(&handle, "backoff", &url, attempt, last_error.clone());
                // Wake early if a new URL is saved.
                tokio::select! {
                    _ = tokio::time::sleep(backoff) => {
                        backoff = (backoff * 2).min(max_backoff);
                    }
                    changed = url_rx.changed() => {
                        if changed.is_err() { return; }
                        backoff = Duration::from_millis(100);
                        attempt = 0;
                    }
                }
                continue;
            }
        };

        // FR-009: snapshot current state immediately on connect (paths b/c)
        {
            let state = handle.state::<AppState>();
            let current_status = state.iracing_status.borrow().clone();
            let current_session = state.current_session.lock().unwrap().clone();
            if let Err(e) = publish_snapshot(
                &mut publisher,
                &current_status,
                &current_session,
                SnapshotReason::RedisConnected,
            )
            .await
            {
                warn!("redis publish_snapshot on connect failed: {}", e);
                last_error = Some(e.to_string());
                continue;
            }
        }

        // ── Inner loop ────────────────────────────────────────────────────────
        let mut status_rx = handle.state::<AppState>().iracing_status.subscribe();
        let mut interval = tokio::time::interval(Duration::from_millis(16));
        let mut tick = TickState::default();

        'inner: loop {
            tokio::select! {
                _ = interval.tick() => {
                    let current_status = status_rx.borrow().clone();
                    if !matches!(current_status, ConnectionStatus::Connected) {
                        handle.state::<AppState>().in_car.store(false, Ordering::Relaxed);
                        if let Ok(mut state) = handle.state::<AppState>().camera_state.lock() {
                            *state = None;
                        }
                        continue 'inner;
                    }

                    // Live: one fresh shared-memory snapshot (Windows only; no-op on Linux CI).
                    // Replay: every record that has come due since the last tick.
                    let due = source::due_for_publisher(&handle.state::<AppState>(), std::time::Instant::now());
                    let snapshots = match due {
                        Due::Live => match IracingSDK::open() {
                            Ok(s) => vec![s],
                            Err(_) => continue 'inner,
                        },
                        Due::Replay(snapshots) => snapshots,
                    };
                    for sdk in snapshots {
                        if publish_tick(&handle, &mut publisher, &mut tick, sdk).await.is_err() {
                            break 'inner;
                        }
                    }
                }

                changed = url_rx.changed() => {
                    if changed.is_err() { return; }
                    info!("redis url changed — reconnecting publisher");
                    break 'inner;
                }

                changed = replay_rx.changed() => {
                    if changed.is_err() { return; }
                    info!("replay started or ended — reconnecting publisher under the right client id");
                    break 'inner;
                }

                result = status_rx.changed() => {
                    match result {
                        Err(_) => break 'inner, // AppState dropped (app shutting down)
                        Ok(()) => {
                            let new_status = status_rx.borrow().clone();
                            let reason = match new_status {
                                ConnectionStatus::Disconnected => SnapshotReason::IracingDisconnected,
                                ConnectionStatus::Connected | ConnectionStatus::Connecting => {
                                    SnapshotReason::RedisConnected
                                }
                            };
                            let current_session = handle.state::<AppState>().current_session.lock().unwrap().clone();
                            if let Err(e) = publish_snapshot(&mut publisher, &new_status, &current_session, reason).await {
                                warn!("redis publish_snapshot error: {}", e);
                                break 'inner;
                            }
                            // The replay's end-of-session events are out under its id; now hand
                            // the publisher back to the real client.
                            if finish_replay_if_over(&handle) {
                                break 'inner;
                            }
                        }
                    }
                }
            }
        }

        info!("redis publisher disconnected — reconnecting");
        set_status(&handle, "connecting", &url, attempt, last_error.clone());
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bool_array_goes_out_as_json_array() {
        assert_eq!(telemetry_value_to_string(&TelemetryValue::IntArray(vec![0, 1])), "[0,1]");
    }


    async fn test_publisher() -> (RedisPublisher, redis::aio::MultiplexedConnection) {
        let pub_ = RedisPublisher::new(crate::redis::test_redis_url().as_str(), "test-client".into())
            .await
            .expect("Redis must be running for integration tests");
        let client = redis::Client::open(crate::redis::test_redis_url().as_str()).unwrap();
        let conn = client.get_multiplexed_async_connection().await.unwrap();
        (pub_, conn)
    }

    async fn del(conn: &mut redis::aio::MultiplexedConnection, keys: &[&str]) {
        for k in keys {
            let _: redis::RedisResult<()> = redis::cmd("DEL").arg(k).query_async(conn).await;
        }
    }

    async fn xrange_payloads(
        conn: &mut redis::aio::MultiplexedConnection,
        stream: &str,
    ) -> Vec<serde_json::Value> {
        let reply: redis::streams::StreamRangeReply = redis::cmd("XRANGE")
            .arg(stream)
            .arg("-")
            .arg("+")
            .query_async(conn)
            .await
            .unwrap();
        reply
            .ids
            .iter()
            .filter_map(|id| {
                let v = id.map.get("payload")?;
                let s: String = redis::from_redis_value(v).ok()?;
                serde_json::from_str(&s).ok()
            })
            .collect()
    }

    // ── T011: connection event round-trip ─────────────────────────────────────

    #[tokio::test]
    async fn test_connection_event_roundtrip() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[CONN_EVENT_STREAM]).await;

        let payload = ConnectionEventPayload {
            status: IracingConnectionState::Connected,
            ts: 1719619200000,
            client_id: "test-client".into(),
        };
        let json = serde_json::to_string(&payload).unwrap();
        pub_.publish_event(CONN_EVENT_STREAM, &json).await.unwrap();

        let entries = xrange_payloads(&mut conn, CONN_EVENT_STREAM).await;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0]["status"], "Connected");
        assert!(entries[0]["ts"].is_number());
        assert_eq!(entries[0]["client_id"], "test-client");
    }

    // ── T011: FR-009 path (a) — iRacing disconnects → both events ────────────

    #[tokio::test]
    async fn test_fr009_path_a_dual_event() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[CONN_EVENT_STREAM, SESSION_EVENT_STREAM]).await;

        publish_snapshot(
            &mut pub_,
            &ConnectionStatus::Disconnected,
            &None,
            SnapshotReason::IracingDisconnected,
        )
        .await
        .unwrap();

        let conn_entries = xrange_payloads(&mut conn, CONN_EVENT_STREAM).await;
        let sess_entries = xrange_payloads(&mut conn, SESSION_EVENT_STREAM).await;

        assert_eq!(
            conn_entries.len(),
            1,
            "path (a) must emit exactly one ConnectionEvent"
        );
        assert_eq!(conn_entries[0]["status"], "Disconnected");

        assert_eq!(
            sess_entries.len(),
            1,
            "path (a) must emit exactly one SessionEvent"
        );
        assert_eq!(sess_entries[0]["active"], false);
    }

    // ── T011: FR-009 path (c) — Redis reconnect, iRacing connected, no session ─

    #[tokio::test]
    async fn test_fr009_path_c_none() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[CONN_EVENT_STREAM, SESSION_EVENT_STREAM]).await;

        publish_snapshot(
            &mut pub_,
            &ConnectionStatus::Connected,
            &None,
            SnapshotReason::RedisConnected,
        )
        .await
        .unwrap();

        let conn_entries = xrange_payloads(&mut conn, CONN_EVENT_STREAM).await;
        let sess_entries = xrange_payloads(&mut conn, SESSION_EVENT_STREAM).await;

        assert_eq!(conn_entries.len(), 1);
        assert_eq!(conn_entries[0]["status"], "Connected");
        assert_eq!(sess_entries.len(), 1);
        assert_eq!(sess_entries[0]["active"], false);
    }

    // ── T011: FR-009 path (c) — Redis reconnect, iRacing connected, active session ─

    #[tokio::test]
    async fn test_fr009_path_c_some() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[CONN_EVENT_STREAM, SESSION_EVENT_STREAM]).await;

        let session = SessionInfo {
            track_name: "Watkins Glen Boot".into(),
            track_display_name: None,
            track_config_name: None,
            session_type: "Race".into(),
            session_num: Some(2),
            car_name: "BMW M4 GT3".into(),
            wall_clock_time: "14:32:07".into(),
            player_car_idx: 3,
            session_id: 111,
            sub_session_id: 222,
            fuel_max_ltr: Some(120.0),
            max_fuel_pct: None,
            player_user_id: None,
            drivers: vec![],
            camera_groups: vec![],
            tire_compounds: vec![],
        };

        publish_snapshot(
            &mut pub_,
            &ConnectionStatus::Connected,
            &Some(session),
            SnapshotReason::RedisConnected,
        )
        .await
        .unwrap();

        let conn_entries = xrange_payloads(&mut conn, CONN_EVENT_STREAM).await;
        let sess_entries = xrange_payloads(&mut conn, SESSION_EVENT_STREAM).await;

        assert_eq!(conn_entries.len(), 1);
        assert_eq!(conn_entries[0]["status"], "Connected");
        assert_eq!(sess_entries.len(), 1);
        assert_eq!(sess_entries[0]["active"], true);
        assert_eq!(sess_entries[0]["track_name"], "Watkins Glen Boot");
        assert_eq!(sess_entries[0]["player_car_idx"], 3);
    }

    // ── T017: live frame round-trip ───────────────────────────────────────────

    #[tokio::test]
    async fn test_live_frame_roundtrip() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[LIVE_STREAM]).await;

        let fields = vec![
            ("_ts", "1719619200123"),
            ("Speed", "42.37"),
            ("RPM", "6800"),
            ("Gear", "4"),
            ("Throttle", "0.82"),
            ("Brake", "0.0"),
            ("SessionFlags", "0"),
        ];
        pub_.publish_live(fields).await.unwrap();

        let reply: redis::streams::StreamRangeReply = redis::cmd("XRANGE")
            .arg(LIVE_STREAM)
            .arg("-")
            .arg("+")
            .query_async(&mut conn)
            .await
            .unwrap();

        assert_eq!(reply.ids.len(), 1);
        let entry = &reply.ids[0];
        let speed: String = redis::from_redis_value(entry.map.get("Speed").unwrap()).unwrap();
        let ts: String = redis::from_redis_value(entry.map.get("_ts").unwrap()).unwrap();
        assert_eq!(speed, "42.37");
        assert_eq!(ts, "1719619200123");
    }

    // ── T020: suppression flag state machine ──────────────────────────────────

    fn field(name: &str, value: TelemetryValue) -> TelemetryField {
        TelemetryField {
            name: name.into(),
            description: String::new(),
            unit: String::new(),
            var_type: crate::iracing::types::VarType::Bool,
            value,
        }
    }

    #[test]
    fn is_on_track_reads_the_flag_and_is_none_when_unreadable() {
        assert_eq!(is_on_track(&[field("IsOnTrack", TelemetryValue::Bool(true))]), Some(true));
        assert_eq!(is_on_track(&[field("IsOnTrack", TelemetryValue::Bool(false))]), Some(false));
        assert_eq!(is_on_track(&[field("IsOnTrack", TelemetryValue::Unavailable)]), None);
        assert_eq!(is_on_track(&[field("Speed", TelemetryValue::Bool(true))]), None);
        assert_eq!(is_on_track(&[]), None);
    }

    #[test]
    fn scope_classifier() {
        for n in ["IsOnTrack", "PlayerCarIdx", "SessionTime", "SessionNum", "PlayerCarTowTime", "CamCarIdx", "CamGroupNumber"] {
            assert_eq!(scope_of(n), Scope::Client, "{n}");
        }
        for n in ["CarIdxLapCompleted", "CarIdxPosition", "SessionFlags", "TrackTemp", "Precipitation", "TrackWetness", "WeatherDeclaredWet"] {
            assert_eq!(scope_of(n), Scope::Field, "{n}");
        }
        for n in ["FuelLevel", "LapCompleted", "OnPitRoad", "Speed", "SomeNewSdkVar"] {
            assert_eq!(scope_of(n), Scope::Car, "{n}");
        }
    }

    #[test]
    fn gate_fails_open_debounces_close_and_opens_at_once() {
        use std::time::Instant;
        let t0 = Instant::now();
        let mut g = InCarGate::default();
        assert!(g.update(None, t0));
        assert!(g.update(Some(true), t0));
        assert!(g.update(Some(false), t0));
        assert!(g.update(Some(false), t0 + Duration::from_millis(900)));
        assert!(!g.update(Some(false), t0 + Duration::from_millis(1000)));
        assert!(g.update(None, t0 + Duration::from_millis(1100)), "unreadable fails open");
        assert!(g.update(Some(false), t0 + Duration::from_millis(1200)), "debounce restarts");
        assert!(!g.update(Some(false), t0 + Duration::from_millis(2300)));
        assert!(g.update(Some(true), t0 + Duration::from_millis(2400)));
    }

    #[test]
    fn test_was_suppressed_flag_logic() {
        let mut flag = false;

        // First tick with no session → should log (returns true), flag → true
        assert!(
            update_suppression(&mut flag, false),
            "first suppression tick must return true (triggers log)"
        );
        assert!(flag, "flag must be true after first suppression");

        // Second tick with no session → should NOT log (returns false), flag stays true
        assert!(
            !update_suppression(&mut flag, false),
            "subsequent suppression tick must return false"
        );
        assert!(flag, "flag must remain true");

        // Session becomes active → flag resets, returns false
        assert!(
            !update_suppression(&mut flag, true),
            "active session tick must return false"
        );
        assert!(!flag, "flag must reset to false when session is active");
    }

    // ── T021: session-rate frame round-trip ───────────────────────────────────

    #[tokio::test]
    async fn test_session_rate_frame_roundtrip() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[SESSION_STREAM]).await;

        // Verify SESSION_RATE_FIELDS contains expected field
        assert!(
            SESSION_RATE_FIELDS.contains("FuelLevel"),
            "FuelLevel missing from SESSION_RATE_FIELDS — verify field name capitalization against sdk.enumerate_vars()"
        );

        let fields = vec![
            ("_ts", "1719619200456"),
            ("FuelLevel", "28.5"),
            ("LapLastLapTime", "92.341"),
            ("CarIdxPosition", "[1,3,2,4]"),
        ];
        pub_.publish_session(fields).await.unwrap();

        let reply: redis::streams::StreamRangeReply = redis::cmd("XRANGE")
            .arg(SESSION_STREAM)
            .arg("-")
            .arg("+")
            .query_async(&mut conn)
            .await
            .unwrap();

        assert_eq!(reply.ids.len(), 1);
        let entry = &reply.ids[0];
        let fuel: String = redis::from_redis_value(entry.map.get("FuelLevel").unwrap()).unwrap();
        let positions: String =
            redis::from_redis_value(entry.map.get("CarIdxPosition").unwrap()).unwrap();
        assert_eq!(fuel, "28.5");
        assert_eq!(positions, "[1,3,2,4]");
    }

    // ── T024: FR-009 path (b) negative test ──────────────────────────────────

    #[tokio::test]
    async fn test_fr009_path_b_negative() {
        let (mut pub_, mut conn) = test_publisher().await;
        del(&mut conn, &[CONN_EVENT_STREAM, SESSION_EVENT_STREAM]).await;

        // Path (b): Redis reconnected while iRacing Disconnected → ConnectionEvent only
        publish_snapshot(
            &mut pub_,
            &ConnectionStatus::Disconnected,
            &None,
            SnapshotReason::RedisConnected,
        )
        .await
        .unwrap();

        let conn_entries = xrange_payloads(&mut conn, CONN_EVENT_STREAM).await;
        let sess_entries = xrange_payloads(&mut conn, SESSION_EVENT_STREAM).await;

        assert_eq!(
            conn_entries.len(),
            1,
            "path (b) must emit exactly one ConnectionEvent"
        );
        assert_eq!(conn_entries[0]["status"], "Disconnected");
        assert_eq!(
            sess_entries.len(),
            0,
            "path (b) must NOT emit a SessionEvent"
        );
    }
}
