//! An in-process obs-websocket 5 server for the tests.

use std::sync::{Arc, Mutex};

use futures::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;

use super::protocol::auth_response;

const SCENES: [&str; 3] = ["Race Cam", "Pit Lane", "Break"];

#[derive(Clone)]
enum Push {
    Event,
    Drop,
}

struct Shared {
    password: String,
    scene: Mutex<String>,
    sets: Mutex<Vec<String>>,
    connections: Mutex<usize>,
    push: broadcast::Sender<Push>,
}

pub struct FakeObs {
    pub url: String,
    shared: Arc<Shared>,
}

impl Shared {
    fn answer(&self, kind: &str, data: &Value) -> Result<Value, &'static str> {
        if kind.starts_with("Set") {
            self.sets.lock().unwrap().push(kind.to_string());
        }
        Ok(match kind {
            "GetSceneList" => json!({
                "currentProgramSceneName": *self.scene.lock().unwrap(),
                // Sent bottom first, as OBS does.
                "scenes": SCENES.iter().rev().enumerate()
                    .map(|(i, name)| json!({ "sceneName": name, "sceneIndex": i }))
                    .collect::<Vec<_>>(),
            }),
            "GetSceneTransitionList" => {
                json!({ "transitions": [{ "transitionName": "Cut" }, { "transitionName": "Fade" }] })
            }
            "GetCurrentSceneTransition" => json!({ "transitionName": "Fade", "transitionDuration": 300 }),
            "SetCurrentProgramScene" => {
                let name = data["sceneName"].as_str().unwrap_or("");
                if !SCENES.contains(&name) {
                    return Err("No such scene");
                }
                *self.scene.lock().unwrap() = name.to_string();
                Value::Null
            }
            _ => Value::Null,
        })
    }
}

impl FakeObs {
    pub async fn start(password: &str) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let url = format!("ws://{}", listener.local_addr().expect("addr"));
        let shared = Arc::new(Shared {
            password: password.into(),
            scene: Mutex::new(SCENES[0].into()),
            sets: Mutex::default(),
            connections: Mutex::default(),
            push: broadcast::channel(8).0,
        });
        let accepting = shared.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let shared = accepting.clone();
                let mut pushes = shared.push.subscribe();
                tokio::spawn(async move {
                    let Ok(mut ws) = tokio_tungstenite::accept_async(stream).await else { return };
                    *shared.connections.lock().unwrap() += 1;
                    let mut hello = json!({ "rpcVersion": 1 });
                    if !shared.password.is_empty() {
                        hello["authentication"] = json!({ "salt": "s", "challenge": "c" });
                    }
                    let message = |op: u8, d: Value| Message::text(json!({ "op": op, "d": d }).to_string());
                    let _ = ws.send(message(0, hello)).await;
                    loop {
                        tokio::select! {
                            incoming = ws.next() => {
                                let Some(Ok(Message::Text(raw))) = incoming else { return };
                                let request: Value = serde_json::from_str(raw.as_str()).expect("json");
                                let d = &request["d"];
                                if request["op"] == 1 {
                                    let expected = auth_response(&shared.password, "s", "c");
                                    if !shared.password.is_empty() && d["authentication"] != json!(expected) {
                                        let close = CloseFrame { code: CloseCode::from(4009), reason: "auth".into() };
                                        let _ = ws.close(Some(close)).await;
                                        return;
                                    }
                                    let _ = ws.send(message(2, json!({ "negotiatedRpcVersion": 1 }))).await;
                                    continue;
                                }
                                let kind = d["requestType"].as_str().unwrap_or("");
                                let (status, data) = match shared.answer(kind, &d["requestData"]) {
                                    Ok(data) => (json!({ "result": true, "code": 100 }), data),
                                    Err(why) => (json!({ "result": false, "code": 600, "comment": why }), Value::Null),
                                };
                                let response = json!({
                                    "requestId": d["requestId"], "requestStatus": status, "responseData": data
                                });
                                let _ = ws.send(message(7, response)).await;
                            }
                            push = pushes.recv() => match push {
                                Ok(Push::Event) => {
                                    let _ = ws.send(message(5, json!({ "eventType": "CurrentProgramSceneChanged" }))).await;
                                }
                                _ => return,
                            }
                        }
                    }
                });
            }
        });
        Self { url, shared }
    }

    /// The `Set…` requests received, in order.
    pub fn sets(&self) -> Vec<String> {
        self.shared.sets.lock().unwrap().clone()
    }

    pub fn connections(&self) -> usize {
        *self.shared.connections.lock().unwrap()
    }

    /// As if the user clicked a scene in OBS.
    pub fn switch_in_obs(&self, scene: &str) {
        *self.shared.scene.lock().unwrap() = scene.into();
        let _ = self.shared.push.send(Push::Event);
    }

    pub fn drop_clients(&self) {
        let _ = self.shared.push.send(Push::Drop);
    }
}
