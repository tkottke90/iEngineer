//! Keeps the connection to OBS while the settings allow it, reports its state and runs switch commands. Free of Tauri
//! and Redis, so it is tested against an in-process OBS.

use std::time::Duration;

use tokio::sync::{mpsc, oneshot, watch};

use super::protocol::{Connection, ObsError, Snapshot};
use crate::contracts::obs::{ObsAck, ObsAckStatus, ObsCommand, ObsState, ObsStatus, OBS_PROTOCOL_VERSION};

pub const MIN_BACKOFF: Duration = Duration::from_secs(1);
pub const MAX_BACKOFF: Duration = Duration::from_secs(30);

#[derive(Clone, Default, PartialEq)]
pub struct Settings {
    /// The user's switch is on and the client is signed in.
    pub enabled: bool,
    pub url: String,
    /// Never logged: this type has no `Debug`.
    pub password: String,
}

/// A command and where its answer goes.
pub struct Request {
    pub command: ObsCommand,
    pub reply: oneshot::Sender<ObsAck>,
}

pub fn ack(id: impl Into<String>, result: Result<(), String>) -> ObsAck {
    let (status, reason) = match result {
        Ok(()) => (ObsAckStatus::Applied, None),
        Err(reason) => (ObsAckStatus::Rejected, Some(reason)),
    };
    ObsAck { v: OBS_PROTOCOL_VERSION, id: id.into(), status, reason }
}

struct Session {
    settings: watch::Receiver<Settings>,
    requests: mpsc::Receiver<Request>,
    state: watch::Sender<ObsState>,
    computer_name: String,
}

/// Why a wait or a connection ended: the settings changed, or the app is shutting down.
enum Interrupt {
    SettingsChanged,
    Closed,
}

impl Session {
    fn report(&self, status: ObsStatus, snapshot: Snapshot) {
        let next = ObsState {
            v: OBS_PROTOCOL_VERSION,
            status,
            computer_name: self.computer_name.clone(),
            current_scene: snapshot.current_scene,
            scenes: snapshot.scenes,
            transitions: snapshot.transitions,
            current_transition: snapshot.current_transition,
            transition_duration_ms: snapshot.transition_duration_ms,
        };
        self.state.send_if_modified(|current| {
            let modified = *current != next;
            *current = next;
            modified
        });
    }

    /// Waits for the settings to change, or for `limit`, refusing commands with the current status meanwhile.
    async fn idle(&mut self, limit: Option<Duration>) -> Option<Interrupt> {
        let status = self.state.borrow().status;
        let sleep = tokio::time::sleep(limit.unwrap_or(Duration::MAX));
        tokio::pin!(sleep);
        loop {
            tokio::select! {
                changed = self.settings.changed() => {
                    return Some(if changed.is_ok() { Interrupt::SettingsChanged } else { Interrupt::Closed });
                }
                request = self.requests.recv() => {
                    let Some(Request { command, reply }) = request else { return Some(Interrupt::Closed) };
                    let _ = reply.send(ack(command.id, Err(status.as_str().into())));
                }
                _ = &mut sleep => return None,
            }
        }
    }

    /// Serves one connection until it fails or the settings change.
    async fn serve(&mut self, mut connection: Connection) -> Result<Interrupt, ObsError> {
        let snapshot = connection.snapshot().await?;
        self.report(ObsStatus::Connected, snapshot);
        loop {
            tokio::select! {
                changed = self.settings.changed() => {
                    return Ok(if changed.is_ok() { Interrupt::SettingsChanged } else { Interrupt::Closed });
                }
                request = self.requests.recv() => {
                    let Some(Request { command, reply }) = request else { return Ok(Interrupt::Closed) };
                    let result = connection.switch(&command).await;
                    // Report what is on air before acking, so the ack never arrives ahead of the state.
                    let snapshot = match &result {
                        Err(ObsError::Unreachable(_)) => None,
                        _ => Some(connection.snapshot().await),
                    };
                    if let Some(Ok(snapshot)) = &snapshot {
                        self.report(ObsStatus::Connected, snapshot.clone());
                    }
                    let _ = reply.send(ack(command.id, result.as_ref().map(|_| ()).map_err(ToString::to_string)));
                    if let Err(e @ ObsError::Unreachable(_)) = result {
                        return Err(e);
                    }
                    if let Some(Err(e)) = snapshot {
                        return Err(e);
                    }
                }
                changed = connection.wait_for_change() => {
                    changed?;
                    let snapshot = connection.snapshot().await?;
                    self.report(ObsStatus::Connected, snapshot);
                }
            }
        }
    }

    async fn run(mut self) {
        let mut backoff = MIN_BACKOFF;
        loop {
            let settings = self.settings.borrow_and_update().clone();
            let interrupt = if !settings.enabled {
                self.report(ObsStatus::Disabled, Snapshot::default());
                self.idle(None).await
            } else {
                // A retry keeps showing why the last attempt failed.
                if !matches!(self.state.borrow().status, ObsStatus::Unreachable | ObsStatus::Incompatible) {
                    self.report(ObsStatus::Connecting, Snapshot::default());
                }
                let outcome = match Connection::open(&settings.url, &settings.password).await {
                    Ok(connection) => {
                        backoff = MIN_BACKOFF;
                        self.serve(connection).await
                    }
                    Err(e) => Err(e),
                };
                match outcome {
                    Ok(interrupt) => Some(interrupt),
                    // Retrying a refused password only fills OBS's log: wait for new settings.
                    Err(ObsError::AuthFailed) => {
                        self.report(ObsStatus::AuthFailed, Snapshot::default());
                        self.idle(None).await
                    }
                    Err(e) => {
                        let status = if e == ObsError::Incompatible {
                            ObsStatus::Incompatible
                        } else {
                            ObsStatus::Unreachable
                        };
                        tracing::warn!(error = %e, "OBS connection failed");
                        self.report(status, Snapshot::default());
                        let interrupt = self.idle(Some(backoff)).await;
                        backoff = (backoff * 2).min(MAX_BACKOFF);
                        interrupt
                    }
                }
            };
            match interrupt {
                Some(Interrupt::Closed) => return,
                Some(Interrupt::SettingsChanged) => {
                    backoff = MIN_BACKOFF;
                    // New settings start over from "connecting".
                    self.report(ObsStatus::Connecting, Snapshot::default());
                }
                None => {}
            }
        }
    }
}

/// Runs until the settings sender or every request sender is dropped.
pub async fn run(
    settings: watch::Receiver<Settings>,
    requests: mpsc::Receiver<Request>,
    state: watch::Sender<ObsState>,
    computer_name: String,
) {
    Session { settings, requests, state, computer_name }.run().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::obs::fake::FakeObs;

    struct Running {
        settings: watch::Sender<Settings>,
        requests: mpsc::Sender<Request>,
        state: watch::Receiver<ObsState>,
    }

    fn start(url: &str, password: &str) -> Running {
        let (settings, settings_rx) =
            watch::channel(Settings { enabled: true, url: url.into(), password: password.into() });
        let (requests, requests_rx) = mpsc::channel(4);
        let (state_tx, state) = watch::channel(ObsState::default());
        tokio::spawn(run(settings_rx, requests_rx, state_tx, "STREAM-PC".into()));
        Running { settings, requests, state }
    }

    impl Running {
        async fn until(&mut self, what: &str, ready: impl Fn(&ObsState) -> bool) -> ObsState {
            tokio::time::timeout(Duration::from_secs(10), self.state.wait_for(|s| ready(s)))
                .await
                .unwrap_or_else(|_| panic!("timed out waiting for {what}"))
                .expect("session alive")
                .clone()
        }

        async fn switch(&self, scene: &str, transition: Option<&str>, duration_ms: Option<u32>) -> ObsAck {
            let (reply, answer) = oneshot::channel();
            let command = ObsCommand {
                v: 1,
                id: "abc".into(),
                scene: scene.into(),
                transition: transition.map(Into::into),
                duration_ms,
            };
            self.requests.send(Request { command, reply }).await.ok().expect("session alive");
            answer.await.expect("an ack")
        }
    }

    #[tokio::test]
    async fn it_reports_what_obs_offers_in_obs_order() {
        let obs = FakeObs::start("secret").await;
        let mut client = start(&obs.url, "secret");
        let state = client.until("connected", |s| s.status == ObsStatus::Connected).await;
        assert_eq!(state.scenes, ["Race Cam", "Pit Lane", "Break"]);
        assert_eq!(state.current_scene.as_deref(), Some("Race Cam"));
        assert_eq!(state.transitions, ["Cut", "Fade"]);
        assert_eq!(state.current_transition.as_deref(), Some("Fade"));
        assert_eq!(state.transition_duration_ms, Some(300));
        assert_eq!(state.computer_name, "STREAM-PC");
    }

    #[tokio::test]
    async fn a_switch_selects_the_transition_first_and_reports_before_acking() {
        let obs = FakeObs::start("").await;
        let mut client = start(&obs.url, "");
        client.until("connected", |s| s.status == ObsStatus::Connected).await;
        let answer = client.switch("Pit Lane", Some("Cut"), Some(500)).await;
        assert_eq!(answer.status, ObsAckStatus::Applied);
        assert_eq!(client.state.borrow().current_scene.as_deref(), Some("Pit Lane"));
        assert_eq!(
            obs.sets(),
            ["SetCurrentSceneTransition", "SetCurrentSceneTransitionDuration", "SetCurrentProgramScene"]
        );
    }

    #[tokio::test]
    async fn a_refusal_is_passed_on_and_the_connection_stays() {
        let obs = FakeObs::start("").await;
        let mut client = start(&obs.url, "");
        client.until("connected", |s| s.status == ObsStatus::Connected).await;
        let answer = client.switch("Nope", None, None).await;
        assert_eq!((answer.status, answer.reason.as_deref()), (ObsAckStatus::Rejected, Some("No such scene")));
        assert_eq!(client.switch("Break", None, None).await.status, ObsAckStatus::Applied);
    }

    #[tokio::test]
    async fn a_change_made_in_obs_is_reported() {
        let obs = FakeObs::start("").await;
        let mut client = start(&obs.url, "");
        client.until("connected", |s| s.status == ObsStatus::Connected).await;
        obs.switch_in_obs("Break");
        client.until("Break", |s| s.current_scene.as_deref() == Some("Break")).await;
    }

    #[tokio::test]
    async fn a_wrong_password_stops_until_the_settings_change() {
        let obs = FakeObs::start("secret").await;
        let mut client = start(&obs.url, "wrong");
        client.until("auth_failed", |s| s.status == ObsStatus::AuthFailed).await;
        tokio::time::sleep(MIN_BACKOFF * 2).await;
        assert_eq!(obs.connections(), 1, "it must not retry");
        assert_eq!(client.switch("Break", None, None).await.reason.as_deref(), Some("auth_failed"));
        client.settings.send_modify(|s| s.password = "secret".into());
        client.until("connected", |s| s.status == ObsStatus::Connected).await;
    }

    #[tokio::test]
    async fn a_drop_is_reported_and_reconnected() {
        let obs = FakeObs::start("").await;
        let mut client = start(&obs.url, "");
        client.until("connected", |s| s.status == ObsStatus::Connected).await;
        obs.drop_clients();
        let state = client.until("unreachable", |s| s.status == ObsStatus::Unreachable).await;
        assert!(state.scenes.is_empty() && state.current_scene.is_none());
        client.until("reconnected", |s| s.status == ObsStatus::Connected).await;
    }

    #[tokio::test]
    async fn nothing_listening_is_unreachable_and_off_is_disabled() {
        let mut client = start("ws://127.0.0.1:1", "");
        client.until("unreachable", |s| s.status == ObsStatus::Unreachable).await;
        client.settings.send_modify(|s| s.enabled = false);
        client.until("disabled", |s| s.status == ObsStatus::Disabled).await;
        assert_eq!(client.switch("Break", None, None).await.reason.as_deref(), Some("disabled"));
    }
}
