//! The Redis side of OBS control (Docs/Specs/contracts/obs.md): publishes this client's state, and passes its commands
//! to the session and their acks back. Runs under the Redis supervisor.

use std::time::Duration;

use futures::StreamExt;
use redis::AsyncCommands;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::task::JoinHandle;

use super::session::{ack, Request};
use crate::contracts::obs::{
    ack_channel, command_channel, parse_command, state_channel, ObsAck, ObsState, OBS_STATE_REFRESH_SECS,
};

async fn answer(requests: &mpsc::Sender<Request>, raw: &str) -> Option<ObsAck> {
    let command = match parse_command(raw) {
        Ok(command) => command,
        Err(r) => return Some(ack(r.id, Err(r.reason))),
    };
    let (reply, answered) = oneshot::channel();
    requests.send(Request { command, reply }).await.ok()?;
    answered.await.ok()
}

/// Connects and serves until the connection drops. Ends the task so the supervisor reconnects.
pub async fn start(
    url: String,
    client_id: String,
    requests: mpsc::Sender<Request>,
    mut state: watch::Receiver<ObsState>,
) -> anyhow::Result<JoinHandle<()>> {
    let client = redis::Client::open(url)?;
    let mut pubsub = client.get_async_pubsub().await?;
    pubsub.subscribe(command_channel(&client_id)).await?;
    let mut conn = client.get_multiplexed_async_connection().await?;

    Ok(tokio::spawn(async move {
        let mut messages = pubsub.into_on_message();
        let mut ticker = tokio::time::interval(Duration::from_secs(OBS_STATE_REFRESH_SECS));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            // Acks and state share this loop, so the state a switch produced is published before its ack.
            let outgoing = tokio::select! {
                biased;
                changed = state.changed() => {
                    if changed.is_err() { return }
                    None
                }
                _ = ticker.tick() => None,
                message = messages.next() => {
                    let Some(message) = message else { return };
                    let Ok(raw) = message.get_payload::<String>() else { continue };
                    let Some(reply) = answer(&requests, &raw).await else { continue };
                    Some(reply)
                }
            };
            let current = serde_json::to_string(&*state.borrow_and_update());
            let mut publish = vec![(state_channel(&client_id), current)];
            if let Some(reply) = outgoing {
                publish.push((ack_channel(&client_id), serde_json::to_string(&reply)));
            }
            for (channel, payload) in publish {
                let Ok(payload) = payload else { continue };
                if let Err(e) = conn.publish::<_, _, ()>(channel, payload).await {
                    tracing::warn!(error = %e, "OBS publish failed — reconnecting");
                    return;
                }
            }
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contracts::obs::{ObsAckStatus, ObsStatus};

    #[tokio::test]
    async fn it_publishes_state_and_answers_its_own_commands() {
        let client_id = uuid::Uuid::new_v4().to_string();
        let redis = redis::Client::open(crate::redis::test_redis_url()).unwrap();
        let mut watcher = redis.get_async_pubsub().await.expect("Redis is required");
        watcher.subscribe(state_channel(&client_id)).await.unwrap();
        watcher.subscribe(ack_channel(&client_id)).await.unwrap();
        let mut seen = watcher.into_on_message();

        let (requests, mut incoming) = mpsc::channel::<Request>(1);
        let (state_tx, state_rx) = watch::channel(ObsState { v: 1, ..Default::default() });
        tokio::spawn(async move {
            while let Some(Request { command, reply }) = incoming.recv().await {
                let _ = reply.send(ack(command.id, Ok(())));
            }
        });
        let handle =
            start(crate::redis::test_redis_url(), client_id.clone(), requests, state_rx).await.unwrap();

        let first = seen.next().await.unwrap();
        assert_eq!(first.get_channel_name(), state_channel(&client_id));

        state_tx.send_modify(|s| s.status = ObsStatus::Connected);
        let mut publisher = redis.get_multiplexed_async_connection().await.unwrap();
        let command = r#"{"v":1,"id":"abc","scene":"Break"}"#;
        let _: () = publisher.publish(command_channel(&client_id), command).await.unwrap();

        let reply = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let message = seen.next().await.unwrap();
                if message.get_channel_name() == ack_channel(&client_id) {
                    return message.get_payload::<String>().unwrap();
                }
            }
        })
        .await
        .expect("an ack");
        let reply: ObsAck = serde_json::from_str(&reply).unwrap();
        assert_eq!((reply.id.as_str(), reply.status), ("abc", ObsAckStatus::Applied));
        handle.abort();
    }
}
