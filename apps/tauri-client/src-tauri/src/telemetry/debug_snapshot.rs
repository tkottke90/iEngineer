//! The Debug tab's live snapshot: a 1 Hz loop that collects a fixed telemetry
//! set, checks Redis reachability (PING), measures hub consumer lag on the
//! live stream when the hub's consumer group exists, and emits
//! `telemetry:debug-snapshot` while a session is active.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::time::Duration;
use tauri::{Emitter, Manager};
use ts_rs::TS;

use crate::iracing::types::TelemetryValue;
use crate::state::AppState;

use crate::telemetry::publisher::LIVE_STREAM;
const HUB_LIVE_GROUP: &str = "hub:live-processor";
const REDIS_OP_TIMEOUT: Duration = Duration::from_millis(800);

/// Shared observability state written by the debug loop and read by
/// `get_debug_snapshot` and the snapshot emitter.
pub struct DebugShared {
    pub redis_ok: AtomicBool,
    /// Stream lag in ms; -1 = null (caught up, no hub group, or Redis unavailable).
    pub lag_ms: AtomicI64,
}

impl Default for DebugShared {
    fn default() -> Self {
        Self {
            redis_ok: AtomicBool::new(false),
            lag_ms: AtomicI64::new(-1),
        }
    }
}

/// Options serialize to JSON null (never omitted). The frontend owns display strings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct DebugSnapshot {
    pub session_active: bool,
    pub session_id: Option<String>,
    pub fuel_remaining: Option<f64>,
    pub current_lap: Option<f64>,
    pub track_position: Option<f64>,
    pub lap_time_delta: Option<f64>,
    #[ts(type = "number | null")]
    pub redis_stream_lag_ms: Option<i64>,
    pub redis_connected: bool,
}

fn value_to_f64(value: &TelemetryValue) -> Option<f64> {
    match value {
        TelemetryValue::Float(v) => Some(*v as f64),
        TelemetryValue::Double(v) => Some(*v),
        TelemetryValue::Int(v) => Some(*v as f64),
        _ => None,
    }
}

pub fn wall_clock_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Assemble a snapshot from current app state.
pub fn build_snapshot(state: &AppState) -> DebugSnapshot {
    let session = state.current_session.lock().ok().and_then(|s| s.clone());
    let session_active = session.is_some();
    let session_id = session.map(|s| s.track_name);

    let fields = state
        .field_cache
        .lock()
        .map(|f| f.clone())
        .unwrap_or_default();
    let get = |names: &[&str]| -> Option<f64> {
        names.iter().find_map(|wanted| {
            fields
                .iter()
                .find(|f| f.name == *wanted)
                .and_then(|f| value_to_f64(&f.value))
        })
    };

    let lag = state.debug.lag_ms.load(Ordering::Relaxed);
    DebugSnapshot {
        session_active,
        session_id,
        fuel_remaining: get(&["FuelLevel"]),
        current_lap: get(&["Lap"]),
        track_position: get(&["LapDistPct"]),
        lap_time_delta: get(&["LapDeltaToBestLap", "LapDeltaToBest"]),
        redis_stream_lag_ms: if lag < 0 { None } else { Some(lag) },
        redis_connected: state.debug.redis_ok.load(Ordering::Relaxed),
    }
}

/// Parse an XPENDING summary's oldest entry id into a lag in ms.
/// `None` = nothing pending (fully caught up).
pub(crate) fn lag_from_pending(count: i64, oldest_id: Option<&str>, now_ms: u64) -> Option<i64> {
    if count == 0 {
        return None;
    }
    let entry_ms: u64 = oldest_id?
        .split('-')
        .next()
        .and_then(|ms| ms.parse().ok())
        .unwrap_or(0);
    Some(now_ms.saturating_sub(entry_ms) as i64)
}

/// XPENDING summary for the hub's live consumer group. Returns `Ok(None)` when
/// the group does not exist (hub not running yet) — that is not a Redis fault.
async fn query_stream_lag(
    conn: &mut redis::aio::MultiplexedConnection,
    now_ms: u64,
) -> redis::RedisResult<Option<i64>> {
    let result: redis::RedisResult<(
        i64,
        Option<String>,
        Option<String>,
        Option<Vec<(String, String)>>,
    )> = redis::cmd("XPENDING")
        .arg(LIVE_STREAM)
        .arg(HUB_LIVE_GROUP)
        .query_async(conn)
        .await;
    match result {
        Ok((count, start, _, _)) => Ok(lag_from_pending(count, start.as_deref(), now_ms)),
        Err(e) if e.code() == Some("NOGROUP") => Ok(None),
        Err(e) => Err(e),
    }
}

async fn ping(conn: &mut redis::aio::MultiplexedConnection) -> bool {
    matches!(
        tokio::time::timeout(
            REDIS_OP_TIMEOUT,
            redis::cmd("PING").query_async::<_, String>(conn)
        )
        .await,
        Ok(Ok(ref pong)) if pong == "PONG"
    )
}

/// The 1 Hz loop: always refreshes Redis status (so the Debug tab is fresh
/// whenever it opens); emits only while a session is active, plus one final
/// `sessionActive: false` snapshot when the session ends.
pub async fn spawn_debug_loop(app: tauri::AppHandle) {
    let mut ticker = tokio::time::interval(Duration::from_secs(1));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut was_active = false;
    let mut redis_conn: Option<(String, redis::aio::MultiplexedConnection)> = None;

    loop {
        ticker.tick().await;
        let state = app.state::<AppState>();
        let debug = state.debug.clone();
        let redis_url = state.redis_url_watch_tx.borrow().clone();

        // Drop a cached connection to a URL that is no longer the issued one.
        if matches!(&redis_conn, Some((url, _)) if *url != redis_url) {
            redis_conn = None;
        }
        // Signed out: nothing to check, and redis_ok stays false.
        if redis_conn.is_none() && !redis_url.is_empty() {
            redis_conn = match redis::Client::open(redis_url.as_str()) {
                Ok(client) => tokio::time::timeout(
                    REDIS_OP_TIMEOUT,
                    client.get_multiplexed_async_connection(),
                )
                .await
                .ok()
                .and_then(|r| r.ok())
                .map(|c| (redis_url.clone(), c)),
                Err(_) => None,
            };
        }

        let mut ok = false;
        let mut lag = -1;
        if let Some((_, conn)) = redis_conn.as_mut() {
            ok = ping(conn).await;
            if ok {
                if let Ok(Ok(l)) = tokio::time::timeout(
                    REDIS_OP_TIMEOUT,
                    query_stream_lag(conn, wall_clock_ms()),
                )
                .await
                {
                    lag = l.unwrap_or(-1);
                }
            }
        }
        if !ok {
            redis_conn = None; // reconnect next tick
        }
        debug.redis_ok.store(ok, Ordering::Relaxed);
        debug.lag_ms.store(lag, Ordering::Relaxed);

        let snapshot = build_snapshot(&state);
        let active = snapshot.session_active;
        if active || was_active {
            let _ = app.emit("telemetry:debug-snapshot", snapshot);
        }
        was_active = active;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_serde_round_trip_with_nulls() {
        let snapshot = DebugSnapshot {
            session_active: true,
            session_id: Some("Okayama".into()),
            fuel_remaining: Some(18.4),
            current_lap: Some(12.0),
            track_position: Some(0.42),
            lap_time_delta: None,
            redis_stream_lag_ms: None,
            redis_connected: true,
        };
        let json = serde_json::to_string(&snapshot).unwrap();
        assert!(json.contains("\"redisStreamLagMs\":null"));
        assert!(json.contains("\"lapTimeDelta\":null"));
        let back: DebugSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot, back);
    }

    #[test]
    fn build_snapshot_no_session_defaults() {
        let state = AppState::default();
        let snapshot = build_snapshot(&state);
        assert!(!snapshot.session_active);
        assert_eq!(snapshot.session_id, None);
        assert_eq!(snapshot.fuel_remaining, None);
        assert_eq!(snapshot.redis_stream_lag_ms, None, "-1 sentinel maps to null");
        assert!(!snapshot.redis_connected);
    }

    #[test]
    fn lag_from_pending_cases() {
        assert_eq!(lag_from_pending(0, Some("100-0"), 500), None);
        assert_eq!(lag_from_pending(3, Some("100-0"), 500), Some(400));
        assert_eq!(lag_from_pending(3, None, 500), None);
    }
}
