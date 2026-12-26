//! The obs-websocket 5 protocol, as far as OBS control needs it: the handshake, a few requests, and noticing that
//! something changed. One task owns a connection, so requests are answered in turn.
//! <https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md>

use std::time::Duration;

use base64::Engine;
use futures::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use crate::contracts::obs::ObsCommand;

/// Shorter than the server's wait for an ack, so a stuck OBS is reported rather than timed out.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(4);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const AUTH_FAILED_CLOSE: u16 = 4009;
const RPC_VERSION: u64 = 1;
/// General, Scenes and Transitions.
const EVENT_SUBSCRIPTIONS: u64 = 1 | 4 | 16;

#[derive(Debug, Clone, PartialEq)]
pub enum ObsError {
    /// No answer, or the connection dropped.
    Unreachable(String),
    /// OBS refused the password, or wants one and none is set.
    AuthFailed,
    /// Not obs-websocket 5.
    Incompatible,
    /// OBS answered a request with a refusal.
    Refused(String),
}

impl std::fmt::Display for ObsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ObsError::Unreachable(e) => write!(f, "OBS is unreachable: {e}"),
            ObsError::AuthFailed => write!(f, "OBS refused the password"),
            ObsError::Incompatible => write!(f, "OBS is too old: obs-websocket 5 is needed"),
            ObsError::Refused(e) => write!(f, "{e}"),
        }
    }
}

/// What OBS has on air and what it offers.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Snapshot {
    pub current_scene: Option<String>,
    /// Top first, as OBS lists them.
    pub scenes: Vec<String>,
    pub transitions: Vec<String>,
    pub current_transition: Option<String>,
    pub transition_duration_ms: Option<u32>,
}

/// `base64(sha256(base64(sha256(password + salt)) + challenge))`.
pub fn auth_response(password: &str, salt: &str, challenge: &str) -> String {
    let b64 = |text: String| base64::engine::general_purpose::STANDARD.encode(Sha256::digest(text.as_bytes()));
    b64(b64(format!("{password}{salt}")) + challenge)
}

fn text(value: &Value) -> Option<String> {
    value.as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

pub struct Connection {
    socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
    next_id: u64,
    /// An event arrived while a request was waiting for its answer.
    changed: bool,
}

impl Connection {
    /// Connects and identifies. `url` is `ws://` or `wss://`; certificates are checked by the system.
    pub async fn open(url: &str, password: &str) -> Result<Self, ObsError> {
        tokio::time::timeout(CONNECT_TIMEOUT, Self::handshake(url, password))
            .await
            .map_err(|_| ObsError::Unreachable("timed out".into()))?
    }

    async fn handshake(url: &str, password: &str) -> Result<Self, ObsError> {
        let (socket, _) = tokio_tungstenite::connect_async(url)
            .await
            .map_err(|e| ObsError::Unreachable(e.to_string()))?;
        let mut connection = Self { socket, next_id: 0, changed: false };

        let (op, hello) = connection.receive().await?;
        if op != 0 {
            return Err(ObsError::Incompatible);
        }
        let mut identify = json!({ "rpcVersion": RPC_VERSION, "eventSubscriptions": EVENT_SUBSCRIPTIONS });
        if let Some(auth) = hello.get("authentication") {
            if password.is_empty() {
                return Err(ObsError::AuthFailed);
            }
            let (Some(salt), Some(challenge)) = (auth["salt"].as_str(), auth["challenge"].as_str()) else {
                return Err(ObsError::Incompatible);
            };
            identify["authentication"] = json!(auth_response(password, salt, challenge));
        }
        connection.send(1, identify).await?;
        match connection.receive().await? {
            (2, _) => Ok(connection),
            _ => Err(ObsError::Incompatible),
        }
    }

    async fn send(&mut self, op: u8, d: Value) -> Result<(), ObsError> {
        self.socket
            .send(Message::text(json!({ "op": op, "d": d }).to_string()))
            .await
            .map_err(|e| ObsError::Unreachable(e.to_string()))
    }

    /// The next protocol message. Safe to cancel: nothing is consumed until a whole message is here.
    async fn receive(&mut self) -> Result<(u64, Value), ObsError> {
        loop {
            match self.socket.next().await {
                Some(Ok(Message::Text(raw))) => {
                    let mut message: Value =
                        serde_json::from_str(raw.as_str()).map_err(|_| ObsError::Incompatible)?;
                    let op = message["op"].as_u64().ok_or(ObsError::Incompatible)?;
                    return Ok((op, message["d"].take()));
                }
                Some(Ok(Message::Close(Some(CloseFrame { code, .. }))))
                    if u16::from(code) == AUTH_FAILED_CLOSE =>
                {
                    return Err(ObsError::AuthFailed)
                }
                Some(Ok(Message::Close(_))) | None => {
                    return Err(ObsError::Unreachable("OBS closed the connection".into()))
                }
                // Pings are answered by the library.
                Some(Ok(_)) => {}
                Some(Err(e)) => return Err(ObsError::Unreachable(e.to_string())),
            }
        }
    }

    /// Returns when OBS reports a change, or the connection fails.
    pub async fn wait_for_change(&mut self) -> Result<(), ObsError> {
        while !self.changed {
            if self.receive().await?.0 == 5 {
                break;
            }
        }
        self.changed = false;
        Ok(())
    }

    async fn request(&mut self, kind: &str, data: Value) -> Result<Value, ObsError> {
        self.next_id += 1;
        let id = self.next_id.to_string();
        self.send(6, json!({ "requestType": kind, "requestId": id, "requestData": data })).await?;
        let answer = async {
            loop {
                let (op, mut d) = self.receive().await?;
                if op == 5 {
                    self.changed = true;
                }
                if op != 7 || d["requestId"].as_str() != Some(&id) {
                    continue;
                }
                let status = &d["requestStatus"];
                if status["result"].as_bool() != Some(true) {
                    let reason = text(&status["comment"])
                        .unwrap_or_else(|| format!("OBS error {}", status["code"]));
                    return Err(ObsError::Refused(reason));
                }
                return Ok(d["responseData"].take());
            }
        };
        tokio::time::timeout(REQUEST_TIMEOUT, answer)
            .await
            .map_err(|_| ObsError::Unreachable("OBS did not answer".into()))?
    }

    pub async fn snapshot(&mut self) -> Result<Snapshot, ObsError> {
        let scene_list = self.request("GetSceneList", json!({})).await?;
        let transition_list = self.request("GetSceneTransitionList", json!({})).await?;
        let current = self.request("GetCurrentSceneTransition", json!({})).await?;

        let mut scenes: Vec<(i64, String)> = scene_list["scenes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| Some((s["sceneIndex"].as_i64()?, text(&s["sceneName"])?)))
            .collect();
        // OBS numbers scenes from the bottom of its list.
        scenes.sort_by_key(|(index, _)| std::cmp::Reverse(*index));

        Ok(Snapshot {
            current_scene: text(&scene_list["currentProgramSceneName"]),
            scenes: scenes.into_iter().map(|(_, name)| name).collect(),
            transitions: transition_list["transitions"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|t| text(&t["transitionName"]))
                .collect(),
            current_transition: text(&current["transitionName"]),
            transition_duration_ms: current["transitionDuration"].as_f64().map(|d| d as u32),
        })
    }

    /// Selects the transition and its duration, then puts the scene on air. Stops at the first refusal.
    pub async fn switch(&mut self, command: &ObsCommand) -> Result<(), ObsError> {
        if let Some(name) = &command.transition {
            self.request("SetCurrentSceneTransition", json!({ "transitionName": name })).await?;
        }
        if let Some(duration) = command.duration_ms {
            self.request("SetCurrentSceneTransitionDuration", json!({ "transitionDuration": duration }))
                .await?;
        }
        self.request("SetCurrentProgramScene", json!({ "sceneName": command.scene })).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authentication_follows_the_protocols_two_hashes() {
        // Computed independently: base64(sha256(base64(sha256("pw" + "salt")) + "challenge")).
        assert_eq!(auth_response("pw", "salt", "challenge"), "u2LyppGkAjwgvCNaKsAc4tztRWLqv1i85slC7KiH71Q=");
    }
}
