//! Replay of an iRacing `.ibt` file through the live publisher path.
//!
//! The engine owns the file, the clock and the image. The connection watcher
//! *peeks* at the current tick; the publisher *consumes* every record that has
//! come due, because the 60 Hz stream is never downsampled.

pub mod image;
pub mod source;

use std::path::Path;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::iracing::ibt::{read_scalar, IbtError, IbtFile, IbtVar};
use crate::iracing::sdk::IracingSDK;
use crate::iracing::session_yaml::parse_session_info;
use image::ReplayImage;

pub const MIN_SPEED: f64 = 0.25;
pub const MAX_SPEED: f64 = 20.0;

/// After a stall (a Redis outage, a debugger) the clock does not catch up in
/// one burst: at most this much file time is released per call.
const MAX_STEP: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayState {
    Playing,
    Paused,
    Finished,
    /// Stopped by the user, or by an error (see `ActiveReplay::error`).
    Stopped,
}

/// One file record that has come due, with the session-info update counter it
/// carries (it moves when `SessionNum` changes, so the session event is re-read).
pub struct DueRecord {
    pub data: Vec<u8>,
    pub session_update: i32,
}

/// What an `.ibt` file is, shown before the user commits to publishing it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ReplaySummary {
    pub file_name: String,
    pub track_name: String,
    pub car_name: String,
    /// The type of the session the file starts in.
    pub session_type: String,
    pub duration_s: f64,
    pub tick_rate: u32,
    #[ts(type = "number")]
    pub records: u64,
    /// Variables the hub reads that this file lacks; their fields are absent from the replay.
    pub missing_useful: Vec<String>,
}

/// Replay state for the UI. `idle` means no replay; after one ends, `error`
/// says why when it was not the user.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(rename_all = "camelCase")]
pub struct ReplayStatus {
    /// "idle" | "playing" | "paused" | "finished" | "stopped"
    pub state: String,
    pub summary: Option<ReplaySummary>,
    pub position_s: f64,
    pub duration_s: f64,
    pub speed: f64,
    pub error: Option<String>,
}

impl ReplayStatus {
    pub fn build(state: &crate::state::AppState) -> Self {
        if let Ok(slot) = state.replay.lock() {
            if let Some(active) = slot.as_ref() {
                let e = &active.engine;
                let name = match e.state() {
                    PlayState::Playing => "playing",
                    PlayState::Paused => "paused",
                    PlayState::Finished => "finished",
                    PlayState::Stopped => "stopped",
                };
                return Self {
                    state: name.into(),
                    summary: Some(e.summary().clone()),
                    position_s: e.position_s(),
                    duration_s: e.duration_s(),
                    speed: e.speed(),
                    error: active.error.clone(),
                };
            }
        }
        let error = state.replay_outcome.lock().ok().and_then(|o| o.as_ref().and_then(|o| o.error.clone()));
        Self { state: "idle".into(), summary: None, position_s: 0.0, duration_s: 0.0, speed: 1.0, error }
    }
}

/// The replay in progress, held in `AppState` from start until the publisher
/// has sent the end-of-session events.
pub struct ActiveReplay {
    pub engine: ReplayEngine,
    /// The id this replay publishes under, so it never mixes with the real client's data.
    pub client_id: String,
    /// Why the replay stopped, when it was not the user.
    pub error: Option<String>,
}

impl ActiveReplay {
    pub fn new(engine: ReplayEngine) -> Self {
        Self { engine, client_id: format!("replay-{}", uuid::Uuid::new_v4()), error: None }
    }

    /// Whether the watcher and publisher should still treat this as a live source.
    pub fn running(&self) -> bool {
        matches!(self.engine.state(), PlayState::Playing | PlayState::Paused)
    }

    pub fn fail(&mut self, why: impl Into<String>) {
        self.error = Some(why.into());
        self.engine.stop();
    }
}

/// How the last replay ended, for the UI after the replay itself is gone.
#[derive(Debug, Clone, PartialEq)]
pub struct ReplayOutcome {
    pub file_name: String,
    /// Set when it stopped for a reason other than the user.
    pub error: Option<String>,
}

pub struct ReplayEngine {
    summary: ReplaySummary,
    ibt: IbtFile,
    image: ReplayImage,
    session_num: Option<IbtVar>,
    file_name: String,
    /// Index of the next record to hand out.
    pos: u64,
    speed: f64,
    state: PlayState,
    last_advance: Instant,
    /// Fraction of a record carried between calls.
    carry: f64,
    session_update: i32,
    last_session_num: Option<i64>,
}

pub fn yaml_text(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).into_owned()
}

impl ReplayEngine {
    /// Open the file, validate it and show record 0. Starts paused; call `play`.
    pub fn open(path: &Path, now: Instant) -> Result<Self, IbtError> {
        let mut ibt = IbtFile::open(path)?;
        let info = parse_session_info(&yaml_text(&ibt.yaml), String::new(), None);
        let mut image = ReplayImage::new(&ibt, info.player_car_idx);
        let first = ibt.read_records(0, 1)?;
        if first.len() < ibt.record_len() {
            return Err(IbtError::Truncated);
        }
        image.load_record(&first, 1);
        let session_num = ibt.var("SessionNum").cloned();
        let last_session_num = session_num.as_ref().and_then(|v| read_scalar(&first, v)).map(|n| n as i64);
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let summary = ReplaySummary {
            file_name: file_name.clone(),
            track_name: info.track_display_name.clone().unwrap_or_else(|| info.track_name.clone()),
            car_name: info.car_name.clone(),
            session_type: info.session_type.clone(),
            duration_s: ibt.records as f64 / ibt.tick_rate() as f64,
            tick_rate: ibt.tick_rate(),
            records: ibt.records,
            missing_useful: ibt.missing_useful(),
        };
        Ok(Self {
            summary,
            ibt,
            image,
            session_num,
            file_name,
            pos: 0,
            speed: 1.0,
            state: PlayState::Paused,
            last_advance: now,
            carry: 0.0,
            session_update: 1,
            last_session_num,
        })
    }

    pub fn summary(&self) -> &ReplaySummary {
        &self.summary
    }

    pub fn file_name(&self) -> &str {
        &self.file_name
    }

    pub fn state(&self) -> PlayState {
        self.state
    }

    pub fn speed(&self) -> f64 {
        self.speed
    }

    pub fn tick_rate(&self) -> u32 {
        self.ibt.tick_rate()
    }

    pub fn duration_s(&self) -> f64 {
        self.ibt.records as f64 / self.tick_rate() as f64
    }

    pub fn position_s(&self) -> f64 {
        self.pos as f64 / self.tick_rate() as f64
    }

    pub fn missing_useful(&self) -> Vec<String> {
        self.ibt.missing_useful()
    }

    pub fn play(&mut self, now: Instant) {
        if self.state == PlayState::Paused {
            self.last_advance = now;
            self.state = PlayState::Playing;
        }
    }

    pub fn stop(&mut self) {
        self.state = PlayState::Stopped;
        self.carry = 0.0;
    }

    pub fn pause(&mut self) {
        if self.state == PlayState::Playing {
            self.state = PlayState::Paused;
            self.carry = 0.0;
        }
    }

    pub fn set_speed(&mut self, speed: f64, now: Instant) {
        // Count what is owed at the old speed first.
        if self.state == PlayState::Playing {
            self.accrue(now);
        }
        self.speed = speed.clamp(MIN_SPEED, MAX_SPEED);
    }

    fn accrue(&mut self, now: Instant) {
        let elapsed = now.saturating_duration_since(self.last_advance).min(MAX_STEP);
        self.last_advance = now;
        self.carry += elapsed.as_secs_f64() * self.tick_rate() as f64 * self.speed;
    }

    /// The records that have come due since the last call, oldest first.
    pub fn take_due(&mut self, now: Instant) -> Result<Vec<DueRecord>, IbtError> {
        if self.state != PlayState::Playing {
            return Ok(Vec::new());
        }
        self.accrue(now);
        let remaining = self.ibt.records - self.pos;
        // The tolerance keeps 10 × 0.6 records from flooring to 5.
        let n = ((self.carry + 1e-9).floor() as u64).min(remaining);
        self.carry = (self.carry - n as f64).max(0.0);
        if n == 0 {
            return Ok(Vec::new());
        }

        let len = self.ibt.record_len();
        let bytes = self.ibt.read_records(self.pos, n)?;
        if bytes.len() < n as usize * len {
            return Err(IbtError::Truncated);
        }
        let mut due = Vec::with_capacity(n as usize);
        for rec in bytes.chunks_exact(len) {
            let num = self.session_num.as_ref().and_then(|v| read_scalar(rec, v)).map(|n| n as i64);
            if num != self.last_session_num {
                self.last_session_num = num;
                self.session_update += 1;
            }
            due.push(DueRecord { data: rec.to_vec(), session_update: self.session_update });
        }
        self.pos += n;
        if self.pos >= self.ibt.records {
            self.state = PlayState::Finished;
        }
        Ok(due)
    }

    /// Make `rec` the current tick and return a snapshot of it.
    pub fn snapshot_of(&mut self, rec: &DueRecord) -> IracingSDK {
        self.image.load_record(&rec.data, rec.session_update);
        self.image.snapshot()
    }

    /// The most recently loaded tick, for the connection watcher.
    pub fn peek(&self) -> IracingSDK {
        self.image.snapshot()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::iracing::ibt::testutil::*;

    /// `n` records at 60 Hz; `Lap` carries the record index and `SessionNum`
    /// comes from `session_of`.
    fn file(tag: &str, n: usize, session_of: impl Fn(usize) -> f64) -> std::path::PathBuf {
        let t = TestIbt::new(&[("SessionNum", 2)]);
        let recs: Vec<Vec<u8>> = (0..n)
            .map(|i| t.record(&[("Lap", i as f64), ("SessionNum", session_of(i))]))
            .collect();
        write_temp(tag, &t.bytes(&recs))
    }

    fn laps(engine: &ReplayEngine, due: &[DueRecord]) -> Vec<i64> {
        due.iter().map(|d| engine.ibt.read_f64(&d.data, "Lap").unwrap() as i64).collect()
    }

    #[test]
    fn nothing_is_due_until_playing() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("idle", 120, |_| 0.0), t0).unwrap();
        assert_eq!(e.state(), PlayState::Paused);
        assert!(e.take_due(t0 + Duration::from_millis(100)).unwrap().is_empty());
        assert_eq!(e.position_s(), 0.0);
        assert!((e.duration_s() - 2.0).abs() < 1e-9);
    }

    #[test]
    fn records_come_due_at_the_tick_rate_times_speed() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("rate", 600, |_| 0.0), t0).unwrap();
        e.play(t0);
        let due = e.take_due(t0 + Duration::from_millis(100)).unwrap();
        assert_eq!(laps(&e, &due), (0..6).collect::<Vec<_>>());

        e.set_speed(10.0, t0 + Duration::from_millis(100));
        let due = e.take_due(t0 + Duration::from_millis(200)).unwrap();
        assert_eq!(due.len(), 60, "100 ms at 10x is 60 records");
        assert_eq!(laps(&e, &due)[0], 6, "no record skipped or repeated");
    }

    #[test]
    fn a_fraction_of_a_record_is_carried_not_lost() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("carry", 600, |_| 0.0), t0).unwrap();
        e.play(t0);
        // 60 Hz: 10 ms is 0.6 of a record. Ten of them are 6 records, not 0.
        let mut got = 0;
        for i in 1..=10 {
            got += e.take_due(t0 + Duration::from_millis(10 * i)).unwrap().len();
        }
        assert_eq!(got, 6);
    }

    #[test]
    fn pause_holds_the_position_and_resume_does_not_jump() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("pause", 600, |_| 0.0), t0).unwrap();
        e.play(t0);
        e.take_due(t0 + Duration::from_millis(100)).unwrap();
        e.pause();
        let paused_at = e.position_s();
        assert!(e.take_due(t0 + Duration::from_secs(5)).unwrap().is_empty());
        assert_eq!(e.position_s(), paused_at);
        e.play(t0 + Duration::from_secs(5));
        let due = e.take_due(t0 + Duration::from_secs(5) + Duration::from_millis(100)).unwrap();
        assert_eq!(due.len(), 6, "time spent paused is not owed");
    }

    #[test]
    fn a_long_stall_is_not_released_in_one_burst() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("stall", 6000, |_| 0.0), t0).unwrap();
        e.play(t0);
        let due = e.take_due(t0 + Duration::from_secs(30)).unwrap();
        assert_eq!(due.len(), 15, "250 ms of 60 Hz");
    }

    #[test]
    fn the_last_record_finishes_the_replay() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("end", 30, |_| 0.0), t0).unwrap();
        e.play(t0);
        let mut all = 0;
        for i in 1..=10 {
            all += e.take_due(t0 + Duration::from_millis(100 * i)).unwrap().len();
        }
        assert_eq!(all, 30);
        assert_eq!(e.state(), PlayState::Finished);
        assert!(e.take_due(t0 + Duration::from_secs(60)).unwrap().is_empty());
    }

    #[test]
    fn a_session_num_change_moves_the_session_update_counter() {
        let t0 = Instant::now();
        // Practice (0) for 10 records, then qualifying (1), then race (2).
        let path = file("sessions", 30, |i| (i / 10) as f64);
        let mut e = ReplayEngine::open(&path, t0).unwrap();
        e.play(t0);
        let due = e.take_due(t0 + Duration::from_millis(250)).unwrap();
        let counters: Vec<i32> = due.iter().map(|d| d.session_update).collect();
        assert_eq!(&counters[..10], &[1; 10]);
        assert_eq!(counters[10], 2, "the first record of session 1");
        assert!(counters[..15].iter().skip(10).all(|c| *c == 2));
        // The snapshot carries the counter, so the watcher and publisher re-read the YAML.
        let sdk = e.snapshot_of(&due[10]);
        assert_eq!(sdk.session_info_update(), 2);
        assert_eq!(sdk.read_var_int("SessionNum"), None, "offsets are filled by enumerate_vars");
    }

    #[test]
    fn speed_is_clamped() {
        let t0 = Instant::now();
        let mut e = ReplayEngine::open(&file("clamp", 10, |_| 0.0), t0).unwrap();
        e.set_speed(500.0, t0);
        assert_eq!(e.speed(), MAX_SPEED);
        e.set_speed(0.0, t0);
        assert_eq!(e.speed(), MIN_SPEED);
    }

    #[test]
    fn a_bad_file_is_refused_before_anything_starts() {
        let path = write_temp("bad", b"not an ibt at all, just some text ".repeat(20).as_slice());
        assert!(matches!(ReplayEngine::open(&path, Instant::now()), Err(IbtError::NotAnIbt)));
    }

    #[test]
    fn the_summary_describes_the_file() {
        let e = ReplayEngine::open(&file("summary", 120, |_| 0.0), Instant::now()).unwrap();
        let sum = e.summary();
        assert_eq!(sum.file_name, "t.ibt");
        assert_eq!(sum.track_name, "test track", "the id, when the file gives no display name");
        assert_eq!((sum.records, sum.tick_rate), (120, 60));
        assert!((sum.duration_s - 2.0).abs() < 1e-9);
        assert!(sum.missing_useful.contains(&"PitSvFlags".to_string()));
        assert!(!sum.missing_useful.contains(&"SessionNum".to_string()));
    }

    #[test]
    fn the_summary_names_the_track_as_people_know_it() {
        let mut t = TestIbt::new(&[("SessionNum", 2)]);
        t.yaml = "WeekendInfo:\n TrackName: test track\n TrackDisplayName: Test Track Raceway\n".into();
        let path = write_temp("named", &t.bytes(&[t.record(&[])]));
        let e = ReplayEngine::open(&path, Instant::now()).unwrap();
        assert_eq!(e.summary().track_name, "Test Track Raceway");
    }

    #[test]
    fn status_follows_the_replay_and_remembers_how_it_ended() {
        let state = crate::state::AppState::default();
        assert_eq!(ReplayStatus::build(&state).state, "idle");

        let t0 = Instant::now();
        let mut engine = ReplayEngine::open(&file("status", 120, |_| 0.0), t0).unwrap();
        engine.play(t0);
        *state.replay.lock().unwrap() = Some(ActiveReplay::new(engine));
        let status = ReplayStatus::build(&state);
        assert_eq!(status.state, "playing");
        assert_eq!(status.summary.as_ref().unwrap().file_name, "t.ibt");
        assert!(state.replay_active());
        assert!(state.publisher_client_id().starts_with("replay-"));

        state.replay.lock().unwrap().as_mut().unwrap().fail("iRacing started");
        let status = ReplayStatus::build(&state);
        assert_eq!((status.state.as_str(), status.error.as_deref()), ("stopped", Some("iRacing started")));

        // Once wound down, the outcome keeps the reason for the UI.
        let ended = state.replay.lock().unwrap().take().unwrap();
        *state.replay_outcome.lock().unwrap() =
            Some(ReplayOutcome { file_name: "t.ibt".into(), error: ended.error.clone() });
        let status = ReplayStatus::build(&state);
        assert_eq!((status.state.as_str(), status.error.as_deref()), ("idle", Some("iRacing started")));
        assert!(!state.replay_active());
        assert!(!state.publisher_client_id().starts_with("replay-"));
    }
}

/// A replay through the real watcher and publisher, read back from Redis.
/// Needs the Redis the other publisher tests use.
#[cfg(test)]
mod end_to_end {
    use super::*;
    use crate::iracing::ibt::testutil::*;
    use crate::state::AppState;
    use redis::AsyncCommands;
    use std::sync::Arc;
    use tauri::Manager;

    const YAML: &str = "\
WeekendInfo:
 TrackName: test track
 EventType: Race
 SessionID: 99
 SubSessionID: 4242
SessionInfo:
 CurrentSessionNum: 0
 Sessions:
 - SessionNum: 0
   SessionType: Practice
 - SessionNum: 1
   SessionType: Open Qualify
 - SessionNum: 2
   SessionType: Race
DriverInfo:
 DriverCarIdx: 2
 Drivers:
 - CarIdx: 2
   UserName: Test Driver
   CarNumber: \"7\"
   CarScreenNameShort: Test Car
";

    async fn entries(conn: &mut redis::aio::MultiplexedConnection, key: &str) -> Vec<std::collections::HashMap<String, String>> {
        let reply: redis::streams::StreamRangeReply = conn.xrange_all(key).await.unwrap();
        reply
            .ids
            .into_iter()
            .map(|id| {
                id.map
                    .into_iter()
                    .map(|(k, v)| (k, redis::from_redis_value::<String>(&v).unwrap_or_default()))
                    .collect()
            })
            .collect()
    }

    #[test]
    fn a_three_session_file_reaches_redis_as_three_typed_sessions() {
        let streams = [
            "iracing:events:connection",
            "iracing:events:session",
            "iracing:telemetry:live",
            "iracing:telemetry:session",
        ];
        let rt = tauri::async_runtime::handle();
        let mut conn = rt.block_on(async {
            let c = redis::Client::open(crate::redis::test_redis_url()).unwrap();
            let mut conn = c.get_multiplexed_async_connection().await.unwrap();
            let _: () = redis::cmd("DEL").arg(&streams[..]).query_async(&mut conn).await.unwrap();
            conn
        });

        // 3 sessions of 60 records (1 s each at 60 Hz): practice, qualifying, race.
        let mut t = TestIbt::new(&[("SessionNum", 2), ("LapLastLapTime", 4)]);
        t.yaml = YAML.into();
        let recs: Vec<Vec<u8>> = (0..180)
            .map(|i| {
                t.record(&[
                    ("SessionNum", (i / 60) as f64),
                    ("LapCompleted", (i / 30) as f64),
                    ("Lap", (i / 30 + 1) as f64),
                    ("LapDistPct", (i % 30) as f64 / 30.0),
                    ("FuelLevel", 50.0 - i as f64 * 0.1),
                    ("IsOnTrack", 1.0),
                    ("LapLastLapTime", 90.0),
                ])
            })
            .collect();
        let path = write_temp("e2e", &t.bytes(&recs));

        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        // Stands in for sign-in, which hands the publisher its Redis connection.
        let _ = app.state::<AppState>().redis_url_watch_tx.send(crate::redis::test_redis_url());
        let handle = app.handle().clone();
        let real_id = handle.state::<AppState>().config.lock().unwrap().client_id.clone();

        crate::iracing::spawn_connection_watcher(handle.clone());
        tauri::async_runtime::spawn(crate::telemetry::spawn_publisher_task(handle.clone()));

        let now = Instant::now();
        let mut engine = ReplayEngine::open(&path, now).unwrap();
        engine.set_speed(MAX_SPEED, now);
        engine.play(now);
        *handle.state::<AppState>().replay.lock().unwrap() = Some(ActiveReplay::new(engine));
        handle.state::<AppState>().bump_replay_watch();

        // The publisher hands itself back to the real client once the replay is over.
        let done = Arc::new(handle.clone());
        let deadline = Instant::now() + Duration::from_secs(20);
        while done.state::<AppState>().replay_active() {
            assert!(Instant::now() < deadline, "the replay did not finish in time");
            std::thread::sleep(Duration::from_millis(50));
        }
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(handle.state::<AppState>().publisher_client_id(), real_id);

        let (conn_ev, sess_ev, live, session) = tauri::async_runtime::block_on(async {
            (
                entries(&mut conn, streams[0]).await,
                entries(&mut conn, streams[1]).await,
                entries(&mut conn, streams[2]).await,
                entries(&mut conn, streams[3]).await,
            )
        });

        // Every record reached the 60 Hz stream; a quarter reached the 15 Hz one.
        assert_eq!(live.len(), 180, "the 60 Hz stream is never downsampled");
        assert_eq!(session.len(), 45);
        assert!(live.iter().all(|e| e["_client"].starts_with("replay-")));
        assert!(live.iter().all(|e| e["_client"] == live[0]["_client"]));
        assert!(live[0].contains_key("LapCompleted") && live[0].contains_key("SessionNum"));

        // The player's slot is filled, every other slot is "not in the world".
        let done_arr: Vec<i64> = serde_json::from_str(&session[40]["CarIdxLapCompleted"]).unwrap();
        assert_eq!(done_arr.len(), 64);
        assert_eq!(done_arr[2], 5);
        assert!(done_arr.iter().enumerate().all(|(i, v)| i == 2 || *v == -1));

        // One typed session event per session, in order, none carrying the real ids.
        let payloads: Vec<serde_json::Value> =
            sess_ev.iter().map(|e| serde_json::from_str(&e["payload"]).unwrap()).collect();
        let active: Vec<&serde_json::Value> = payloads.iter().filter(|p| p["active"] == true).collect();
        let types: Vec<&str> = active.iter().map(|p| p["session_type"].as_str().unwrap()).collect();
        let mut distinct = types.clone();
        distinct.dedup();
        assert_eq!(distinct, ["Practice", "Open Qualify", "Race"], "all events: {types:?}");
        assert!(active.iter().all(|p| p["client_id"].as_str().unwrap().starts_with("replay-")));
        assert!(active.iter().all(|p| p.get("sub_session_id").map_or(true, |v| v == 0)));
        assert!(active.iter().all(|p| p.get("session_id").map_or(true, |v| v == 0)));
        let last = payloads.last().unwrap();
        assert_eq!(last["active"], false, "the replay ends its session");
        assert!(last["client_id"].as_str().unwrap().starts_with("replay-"));

        // And the connection events close under the replay's id too.
        let last_conn: serde_json::Value = serde_json::from_str(&conn_ev.last().unwrap()["payload"]).unwrap();
        assert!(last_conn["client_id"].as_str().is_some());
    }
}
