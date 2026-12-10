//! Where the watcher and publisher get their snapshots: the active replay if
//! there is one, otherwise iRacing's shared memory.

use std::time::Instant;

use crate::iracing::sdk::IracingSDK;
use crate::state::AppState;

/// What the publisher should publish this tick.
pub enum Due {
    /// No replay: open the live shared memory as before.
    Live,
    /// The replay's records that came due, oldest first (possibly none).
    Replay(Vec<IracingSDK>),
}

/// The watcher's snapshot: the replay's current tick while one is running.
pub fn open_for_watcher(state: &AppState) -> anyhow::Result<IracingSDK> {
    if let Ok(slot) = state.replay.lock() {
        if let Some(active) = slot.as_ref() {
            return if active.running() {
                Ok(active.engine.peek())
            } else {
                Err(anyhow::anyhow!("replay is not running"))
            };
        }
    }
    IracingSDK::open()
}

/// The publisher's snapshots for this tick. A read error stops the replay and
/// is kept on it for the UI.
pub fn due_for_publisher(state: &AppState, now: Instant) -> Due {
    let Ok(mut slot) = state.replay.lock() else { return Due::Live };
    let Some(active) = slot.as_mut() else { return Due::Live };
    match active.engine.take_due(now) {
        Ok(records) => Due::Replay(records.iter().map(|r| active.engine.snapshot_of(r)).collect()),
        Err(e) => {
            active.fail(e.to_string());
            Due::Replay(Vec::new())
        }
    }
}

/// Whether iRacing itself is running, ignoring any replay.
pub fn live_connected() -> bool {
    IracingSDK::open().map(|s| s.is_connected()).unwrap_or(false)
}
