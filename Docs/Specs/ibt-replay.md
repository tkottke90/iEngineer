# Design: `.ibt` replay in the Tauri client

**Status:** Implemented (2026-12-10). Verified end to end with a synthetic three-session file against Redis and the hub's decoder; a run on a real `.ibt` with the full hub is still to do (see "Done means").
**Touches:** `apps/tauri-client` (Rust + webview). The hub and the Redis contracts are unchanged.

## Why

Building overlays and testing metrics needs a session with data flowing, which today means driving iRacing, or someone else feeding the system. The developer wants to work offline, against real data, and accepts that it is only their own car.

iRacing writes an `.ibt` disk-telemetry file for every session the player drives. Replaying it through the client's real publisher gives the hub the same stream a live session would, so the pipeline, explorer, metrics and overlays can all be exercised with no iRacing running.

## Goals

- Import an `.ibt` from the client UI and publish it to Redis as if it were a live session, through the existing publisher path (field split, scope gating, wire encoding). Rust stays the single source of truth for the wire format.
- The whole hub works on it: pipeline, persistence, dashboard, explorer, metrics, overlays.
- A normal, supported feature. Bad input produces clear errors, never a panic or a half-started session.
- The session type the hub sees is the type of the session actually running (practice, qualifying or race), for live sessions and replays alike. Today the client reports the event type (see "Session type fix").
- Runs on any platform the client builds on (macOS dev machines included). Replay needs no iRacing and no Windows APIs.

## Non-goals

- Other cars. An `.ibt` holds only the player's car (see "What the file lacks").
- Team-mate stints. The file records only while the player is in the car.
- Seeking. Time going backwards would break the hub's per-session analysis.
- Replaying recorded Redis streams (a possible later feature that could share the transport controls).
- Any hub change, unless the hub tolerance check (below) fails.

## Anti-goals

- A second encoder. If replay duplicates field splitting or encoding, it will drift from the live path. That is the failure this design exists to avoid.
- Replay data mixing with live data: one client id, one session at a time.

## What the file lacks, and what replay must do about it

An `.ibt` has the shared-memory layout (header, variable table, per-tick records, one session-YAML snapshot) but only the player's variables. Verified in the hub: `CarTracker.onSession` iterates the `CarIdx*` arrays of the 15 Hz frame. With no `CarIdx*` arrays it records no laps, stints, pit stops or `car_samples`, so the replayed session would produce no per-car history and no metrics.

Therefore replay **synthesises the `CarIdx*` arrays** for the player's car index from the player's own variables, with every other slot unset:

| Synthesised                                                                                                                                                                                                        | From                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CarIdxLapDistPct`, `CarIdxLapCompleted`, `CarIdxLap`, `CarIdxOnPitRoad`, `CarIdxLastLapTime`, `CarIdxBestLapTime`, `CarIdxPosition`, `CarIdxClassPosition`, `CarIdxTrackSurface`, `CarIdxEstTime`, `CarIdxF2Time` | `LapDistPct`, `LapCompleted`, `Lap`, `OnPitRoad`, `LapLastLapTime`, `LapBestLapTime`, `PlayerCarPosition`, `PlayerCarClassPosition`, track surface, etc. |

Slots for other cars use the "not in the world" encoding the hub already understands (`CarIdxLapCompleted` -1). The exact variable-to-array mapping and the unset encoding for each array are left to the builder, checked against `decode.ts` and `car-tracker.ts`.

**Missing variables.** A variable the file does not carry is omitted from the frame, never published as 0 or a default. This is the contract's existing rule ("absent is `null`"). Only the seven variables listed under error handling are required; the rest degrade the hub's output (for example no pit service data) without failing the replay. The import screen lists what is absent so the developer is not surprised by empty fields.

The session YAML is the logging-start snapshot. It names the drivers listed at that moment. That is acceptable: replay shows the player as the occupant of their car.

## Hub tolerance check (first task)

Before building the UI, prove the hub accepts what replay will publish. Publish a hand-made stream (the simulator, trimmed to the shape below) to a development hub and confirm the pipeline, `CarTracker`, explorer and an overlay all run:

- 59 or more `CarIdx*` slots unset, with only the player's slot filled;
- a session event with `sub_session_id` and `session_id` of 0 and one `Drivers` entry;
- optional variables absent from the frames;
- the live stream at up to 20x real time.

**Result (2026-12-10).** The hub could not be run in the build container (its private npm scope needs a token), so this was checked two ways. By reading `decode.ts` and `car-tracker.ts`: absent arrays decode to `[]`, and `CarTracker` skips any slot whose `CarIdxLapCompleted` is missing or below 0. And by running the hub's real decoder over the entries a replay wrote to Redis: 180 live and 45 session frames decode, the only car in the world is the player's, and the `SessionNum` values are 0, 1, 2. The full-hub run (explorer, metrics, overlay) is still for the developer.

If this fails in the hub's decoder or `CarTracker` (a crash, or the player's car not recorded), a small, targeted hub fix is in scope: tolerate the shape, never special-case replay. Any other hub change, or any contract change, stops the work and goes back to the developer.

## Design

### The seam

The `.ibt` record layout matches iRacing's shared-memory layout, and `IracingSDK` is a parser over a byte image (`data: Vec<u8>`). Both the connection watcher and the publisher get their snapshot by calling `IracingSDK::open()` every tick. The seam is one function: open a snapshot from the live source, or from the active replay.

- **Live:** unchanged (Windows shared memory; other platforms report unavailable).
- **Replay:** a snapshot assembled from the file: the header with the connected status, the variable table, the session YAML, and the current record in the buffer slot, plus the synthesised `CarIdx*` variables appended to the table and record. The watcher then sees "connected", the YAML and the session-update counter exactly as live, and the publisher publishes as live.

Everything downstream of the snapshot (watcher events, `current_session`, the in-car gate, scope gating, the 60/15 Hz split, `RedisPublisher`) is untouched, so the UI and the wire format cannot diverge from the live path.

### Replay engine

A new module owns a replay session: the open file, parsed header and variable table, the YAML, and a playback clock.

- **Parsing:** a Rust port of `scripts/ibt-extract.mjs` (header, variable table, YAML decode as windows-1252, fixed-size records). Records are streamed from disk in chunks, never loaded whole. The file can be hundreds of MB.
- **Clock:** advances through records at `tickRate × speed`. Speed is selectable from 1x to about 20x. At high speeds several records pass per publisher tick. The 60 Hz live stream is not downsampled: every record is published, as the hub's analysis consumes live at full rate. The 15 Hz session stream publishes every fourth record.
- **Transport:** play, pause, stop. Stop ends the session cleanly (inactive session event). The end of the file does the same.
- **Timestamps:** `_ts` is stamped at publish time, not taken from the file, because the hub computes freshness from it.
- **Session identity:** the session event is built from the file's YAML with `sub_session_id` and `session_id` forced to 0. The hub then keys the session as `local-<ts>`, so each replay is a new session and repeated replays never merge. `SessionNum` comes from the records as usual.
- **Client id:** replay publishes under its own `client_id`, separate from the persisted real one. The real client's presence and camera opt-in are not affected, and replay never answers camera commands.

### Session type fix (in scope)

`session_yaml.rs` fills `session_type` from `WeekendInfo.EventType`, which describes the whole event. The session actually running is `SessionInfo.Sessions[n].SessionType`, where `n` is the current session number. Without the fix, practice and qualifying in a race weekend are labelled "Race" in the hub's `sessions` table, the dashboard and overlays.

- `parse_session_info` picks the `Sessions` entry whose `SessionNum` matches the current session number and reports its `SessionType`. The caller supplies that number: live reads it from the YAML's `CurrentSessionNum` (iRacing keeps it current); replay passes the `SessionNum` of the current record, because the file's YAML is a logging-start snapshot.
- If no entry matches, or the YAML lacks `Sessions`, fall back to `EventType`, then to `unknown` as today. Never fail the parse over it.
- The wire field `session_type` keeps its name and shape. Only its meaning is corrected. Update the `session_type` description in `Docs/Specs/contracts/redis-streams.md` and note that older clients sent the event type. No hub change is needed, since nothing in the hub branches on it.
- Unverified until checked against a real file: that `Sessions[].SessionType` in an actual YAML reads as expected (the `session.yaml` that `ibt-extract` writes). Check this first and adjust if the field names differ.

### Several sessions in one file

An `.ibt` can span sessions. When the record's `SessionNum` changes, replay bumps the snapshot's session-info update counter so the watcher and publisher re-read the YAML, re-parse it for the new session number and publish a fresh session event. The hub then closes one session and opens the next, as it does live, and each carries the right type. Track, car and drivers come from the same snapshot YAML and stay unchanged.

### Where it publishes

Replay publishes to the client's saved Redis URL. Because that can be a real hub, every start shows a confirmation naming the URL ("Replay will publish to redis://..."), and the status line shows it while running. There is no separate stream namespace, since the contract does not change.

### Exclusivity

Replay and a live iRacing connection are mutually exclusive. Import is disabled while iRacing is connected. Starting a replay while one is running asks to stop the current one. If iRacing connects during a replay, the replay stops.

### UI

An "Import replay" control in the client's webview, with the native file picker (the `rfd` crate, called from a Rust command, because every release of the Tauri dialog plugin pulled the locked `tauri` forward past 2.11.3). While a replay is active: file name, track, car, session type, elapsed and total time, a progress bar, play/pause/stop and a speed control. The Live view shows replay mode clearly, so replayed data is never mistaken for a live session.

The picker opens in iRacing's default telemetry folder, `<Documents>/iRacing/telemetry`, with Documents resolved by the OS known-folder lookup (`dirs::document_dir`) so a OneDrive-redirected Documents works. If the folder does not exist, the picker opens where the OS chooses.

Rust commands: open a file, play, pause, stop, set speed, and a status event for the webview.

### Error handling (requirement)

Every failure is reported in the UI with a plain message, and leaves the client in its prior state with nothing published:

- not a file, unreadable, or permission denied;
- too small, or header values implausible (as `ibt-extract` checks), so not an `.ibt`;
- truncated variable table, or missing session YAML;
- zero telemetry records;
- required variables missing (`SessionTime`, `Lap`, `LapCompleted`, `LapDistPct`, `FuelLevel`, `OnPitRoad`, `IsOnTrack`): the message names what is missing;
- a file still being written (header `recordCount` 0 or stale): use the records actually available, as the extractor does;
- a read error mid-playback, Redis unreachable or lost during playback, and the file disappearing: stop with a clear error. A lost Redis connection follows the existing supervisor reconnect behaviour, and replay pauses while disconnected so records are not silently dropped.

Parsing is validated before the session event is published.

## Constraints

- AGENTS.md: comment only non-obvious whys; delete rather than shim; edit existing files in preference to creating new ones.
- Rust is the source of truth for Redis payloads. This feature adds no new Redis payload and no contract change. If one becomes necessary, `npm run types:generate` and the contract docs apply.
- Gate Rust changes with `cargo check --lib --target x86_64-pc-windows-gnu` and `cargo test --lib -- --test-threads=1` with Redis.
- Do not publish to the hub's production streams from tests.

## Approaches considered

1. **Script that publishes to Redis (`scripts/ibt-replay.mjs`).** Fast to build, but it duplicates the wire format and field splitting in JS, as `simulate-session.mjs` already does, and can drift. It is also not a feature a user can reach. Rejected by the developer.
2. **Import straight into PostgreSQL.** Metrics and the explorer would work, but overlays read the in-memory race state and would show nothing. Misses half the goal.
3. **Replay inside the Tauri client through the real publisher (chosen).** More work (a Rust parser, a source seam, UI), and it can only be run end to end on a machine that builds the app, but it reuses the real publisher so the wire format cannot drift.

## Decided in conversation

- Replay lives in the Tauri client, using its Redis integration and publisher mechanics.
- A normal feature with proper error handling for bad files.
- Real data, the player's own car only, offline.

## Done means

Status of each item is in the parentheses.

- (done) Unit tests cover the session type fix: a YAML with practice, qualifying and race entries yields the right type for each session number, and each fallback.
- (done) Unit tests pass for the parser (against a small synthetic `.ibt` built in the test), the snapshot assembly and each error case.
- (to do, developer) With the hub tolerance check passed and a real `.ibt` supplied by the developer (none is committed, since they are large), a replay on a development stack shows the player's laps and stints in the explorer, a metric returning data, and an overlay rendering from it.
- (done) `cargo check --lib --target x86_64-pc-windows-gnu` and the existing publisher tests still pass. An end-to-end Rust test runs a three-session file through the real watcher and publisher against Redis and checks the streams (`replay::end_to_end`).

## Known limitation found while building

The live SDK reader (`sdk.rs`, `read_value_at`) reads only the first element of a bool array, so `CarIdxOnPitRoad` reaches Redis as `true` or `false`, not a JSON array, and the hub decodes it to `[]`. Replay uses the same reader, so it behaves like a live session: `CarTracker` sees no pit entries or exits. It is a separate fix (queued as its own task) and replay benefits automatically once it lands.

## My calls (not yet agreed)

- Own `client_id` for replay; no camera command handling during replay.
- Play, pause, stop and speed; no seeking.
- `sub_session_id`/`session_id` forced to 0 so each replay is a fresh `local-<ts>` session.
- Replay disabled while iRacing is connected.
- Synthesised `CarIdx*` arrays for the player's slot only.
- Missing optional variables are omitted, not defaulted.
- A multi-session file plays straight through; at each `SessionNum` change replay re-emits the session event with that session's type.
- The `session_type` correction ships with this work, as a client-only change.
- A confirmation naming the Redis URL on every replay start.
- A small hub tolerance fix is in scope; any other hub change is not.

## Open for the builder

- The exact variable mapping and unset encoding for each synthesised `CarIdx*` array, validated against `decode.ts` and `car-tracker.ts`.
- Snapshot assembly: build the image once and swap only the record per tick, or rebuild per tick.
- Chunk size, and how playback paces itself when the clock outruns Redis.
- Speed-control granularity and UI layout.
- How to wipe replayed sessions from a development database (a separate issue, not required for this feature).
- Test strategy: parser unit tests against a small synthetic `.ibt` built in the test, and publisher tests against the existing test Redis.
