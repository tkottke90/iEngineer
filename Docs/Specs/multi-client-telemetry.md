# Design: Multiple telemetry clients per team

**Status:** Proposal (hypothetical, not scheduled). Nothing here is implemented.
**Builds on:** `Docs/Specs/multi-driver-tracking.md` (cars, drivers and stints, already implemented). That design answers "who was in each car over time" from one client's feed. This one answers "which clients feed the hub right now, and what does each send".

## Intent

Team members race the same car in shifts. Today only the client of the driver in the car carries rich telemetry (fuel, inputs, pit service, incident counters). While a team-mate drives, the hub has the field's `CarIdx*` arrays at best, so fuel and pit analysis for the team's own car has gaps (`CarTracker` fills in lap times and pit stops from `CarIdx*`, never fuel).

If every team-mate runs the Tauri client, the hub could get the rich feed from whoever is driving, plus a client-local feed (camera) from everyone.

## Goals

- Several clients publish at once without corrupting each other's data.
- Each piece of data has exactly one source at a time: the field once, a car's rich data from the client in that car, camera state per client.
- A hand-over between drivers does not lose or corrupt fuel, lap and pit analysis for the car.
- Camera control can target one client, is **opt-in** on each client, and never moves the view of a driver who is in the car by accident.
- A single-client setup keeps working unchanged, except that camera control is now off until enabled (see "Consequences").

## Non-goals

- Authentication or authorisation on Redis. The hub and clients stay on a trusted LAN. The camera opt-in is a local guard, not access control.
- Multi-view camera UI (tiles, picture-in-picture). The contract allows it; building it is a separate issue.
- Showing several sessions live at once. The hub holds and persists them; the dashboard and overlays show the focus session only, and the user picks it (see "Concurrent sessions").
- Replaying or backfilling data from clients that were offline.

## Anti-goals

- Frames from two cars alternating in one analysis state. This is the failure of the current system if a second client publishes.
- Reading data from an idle client as if the driver were driving. A frozen or stale fuel value must never look like a measurement.
- Moving a driver's in-car view because a dashboard operator did not check who is driving.
- Per-frame work on the 60 Hz path that scales with the number of cars or clients beyond a map lookup.
- PostgreSQL on the live path, and Redis as a system of record (`AGENTS.md` invariants stay).

## How it works today (relevant parts)

Read from the code at the time of writing.

- **One shared stream per kind, no sender id.** `publisher.rs` does `XADD` to `iracing:telemetry:live` and `iracing:telemetry:session`. Entries carry `_ts` and SDK variables only. Event streams carry a `payload` JSON.
- **One latest frame.** `state/telemetry-store.ts` keeps a single `live` and a single `session` slot, overwritten by whichever frame arrives last.
- **`StrategyEngine` is one car's state machine.** One open lap, one open pit, one fuel model, driven by `onLive` and `onSession` with no car key. `HubPipeline` has a single `heroLaps` and `heroStopLaps`, and `heroIdentity()` reads the one `playerCarIdx` from the latest live frame.
- **"Hero" is a singleton elsewhere too.** `LiveProcessor` incident detection, `TireModelEngine`, `FuelModelEngine`, and `SessionProcessor`'s `isHero`.
- **Session identity is one value.** `SessionTracker` holds one base and one `SessionNum`. `CarTracker` keeps one `playerCarIdx` and `playerUserId`.
- **Camera is single-client by contract.** `camera.md` states two clients are unsupported. `camera:command` is delivered to every subscriber, and presence is one key (`iracing:client:presence`), so two clients overwrite each other.
- **Persistence is mostly ready.** `laps`, `pit_stops`, `stints`, `car_occupancy`, `car_incidents` and `car_samples` are keyed by `(session_key, car_idx, …)`. `telemetry_samples` is keyed `(session_key, ts)` and is the one table that collides with two writers.
- **`CarTracker` / `StrategyEngine` already merge two writers for the player's car** (`HubPipeline.persistCarRecord`): `StrategyEngine`'s sound laps and stops win, `CarTracker`'s fill the gaps. That is the pattern to generalise.

## Design

### Data scopes

Today fields are split by rate (live 60 Hz, session 15 Hz). Add a second split by scope. A field's scope decides who sends it.

| Scope      | Examples                                                                                                                                                                                                             | Sent by                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Field**  | `CarIdx*` arrays, session-level state (`SessionState`, `SessionFlags`, `SessionNum`, `SessionLapsRemain`, `SessionTimeRemain`)                                                                                       | One client at a time: the **field publisher**         |
| **Car**    | `FuelLevel`, `FuelLevelPct`, `FuelUsePerHour`, `Speed`, `Gear`, `RPM`, `Throttle`, `Brake`, `PitSv*`, `PitRepairLeft`, `Lap*` timing, `PlayerCar*IncidentCount`, `OnPitRoad`, `PlayerCarInPitStall`, `PitstopActive` | Every client, **only while its driver is in the car** |
| **Client** | `CamCarIdx`, `CamGroupNumber`, `CamCameraNumber`                                                                                                                                                                     | Every client, always                                  |

Rules:

- **Clock and lap-boundary fields.** `SessionTime`, `LapCompleted`, `Lap`, `LapDistPct` and `OnPitRoad` are needed for a car's own lap and pit analysis and are session-global at the same time. A car-scope client sends them as part of its car data. `SessionTime` is the alignment key between clients. The field publisher sends it too.
- **The exact classification is part of the contract.** It is a table in `redis-streams.md`, one row per SDK variable, replacing the single `SESSION_RATE_FIELDS` set with a rate set and a scope set. The table above is the starting point, not the final list. The builder derives the rest from `SESSION_RATE_FIELDS` and the live variable list.
- **Scope is independent of rate.** `FuelLevel` is car scope on the 15 Hz stream. `Speed` is car scope on the 60 Hz stream. Streams stay separate (`AGENTS.md` invariant).

### In-car gate

A client sends car-scope fields only while its driver is in the car. The gate uses `IsOnTrack` (true in the pit stall as well). While the gate is closed the client sends no car-scope fields; it still sends client-scope fields and, if it holds the lease, field-scope fields.

What a client's telemetry looks like when its driver is not in the car is **unverified** (`multi-driver-tracking.md`, open question 2). The gate must be validated by the recorder before this design is built. If `IsOnTrack` is not reliable out of the car, the client needs another signal, and the design should say which.

### Field publisher lease

The field arrays are identical across clients, so only one client sends them.

- A client tries `SET iracing:publisher:field:<sub_session_id> <clientId> NX EX 5` and refreshes it every 2 s while it holds it, using the same supervisor and refresh pattern as presence. The key is **scoped by subsession**, taken from the client's own session YAML, so a team-mate in a different session cannot take the lease. A client with no subsession id (an offline session) does not take part in the lease (see "Session identity and end").
- The holder publishes field-scope fields. Other clients publish car and client scope only.
- When the holder stops, the key expires within 5 s and another client takes over. The hub tolerates a gap of up to that length (field state is already allowed to be stale; freshness is by `ageMs`).
- Consumers must not assume a stable holder: the field stream's `clientId` can change mid-session. Field state is keyed by car, not by client.

Alternative considered: a static "secondary" toggle per client. Simpler, but if the primary quits the hub loses the field with no recovery. Rejected.

### Stream layout

Every entry gains a `clientId`. Two options:

|     | Layout                                                                             | Trade-off                                                                                                            |
| --- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| A   | **Shared streams** with a `_client` field on each entry (`iracing:telemetry:live`) | No change to consumer groups or stream discovery. MAXLEN is shared, so a busy client can push another's entries out. |
| B   | **Per-client streams** `iracing:telemetry:live:<clientId>`                         | Clean per-client MAXLEN and ordering. The hub must discover streams and create a group and loop for each one.        |

**Recommendation: A.** The hub already runs one loop per stream and group, and entry order only matters per client, which `_client` preserves. Revisit B if MAXLEN pressure shows up in measurement. This choice is open for the builder, so record the decision in the contract.

Event streams (`iracing:events:session`, `iracing:events:connection`) gain `client_id` in the payload. A session event from any client is valid session-wide info. The hub keeps the latest per client and uses the field publisher's for the drivers list.

### Hub: per-client and per-car state

- **`TelemetryStore`** becomes a map: latest live and session frame per `clientId`, plus the latest field frame. Single-slot readers (dashboard, overlays, `SessionProcessor`) read the field frame and the frame of the client in the relevant car.
- **Rich-feed arbiter.** For each car, the rich source is the freshest car-scope feed whose `playerCarIdx` is that car and whose gate is open. Freshness uses the existing `MAX_LIVE_AGE_MS` idea (2 s). At a hand-over the incoming driver's client becomes the source as soon as its gate opens. If no rich feed is fresh, the car has no rich source and `CarTracker` records what `CarIdx*` gives.
- **Per-car analysis state.** `StrategyEngine`, `FuelModelEngine` and `TireModelEngine` are instantiated **per car with a rich source**, keyed by `carIdx`. A hand-over inside one car **keeps the car's engine**, so lap history, pace baselines and fuel model carry across drivers. Frames for a car go to that car's engine only.
- **Hero becomes a lookup.** `heroIdentity()`, `heroLaps`, `heroStopLaps` and `isHero` take a car index. The existing two-writer merge in `persistCarRecord` applies per car.
- **Fuel across a gap.** While no rich source exists for a car, fuel is unknown, not extrapolated. When the next driver's feed starts, the engine treats the jump as a refuel or a gap (the existing `missing_data` and `refuel` exclusions), never as continuous burn. This is the point where the original deficiency (no fuel while a team-mate drives) is reduced but not eliminated: a stint with nobody's rich feed still has no fuel.
- **Session identity.** See "Session identity and end" below. `SessionTracker` stops being fed by every client's events.
- **`CarTracker`** keeps its job for every car. Its `playerCarIdx` and `playerUserId` become per client. `onLive` takes the frame's client into account when attributing incident counters.

### Session identity and end

`SessionTracker` today ends the session on any inactive event, disconnect event, base change or `SessionNum` change, from whichever client sent it. With several clients that resets analysis in the middle of a race whenever one team-mate closes the sim, joins another session, or lags a session change. The rule below replaces it.

**Per-client session state.** The hub keeps, per `clientId`: `base`, `SessionNum`, `active` and a last-seen time. A client is **live** while its frames or presence are fresh (within a few seconds; the exact value is tuned). Liveness comes from freshness, not only from events, because a crashed client or a dropped network sends no inactive event.

**One identity source per session.** Clients are grouped by base. Each group is a **session context** with its own key, and its key comes only from that group's **field publisher's** events and frames (the lease is per subsession, so each group has one). A client's car-scope and client-scope data is recorded under its own group's session key. A client whose base differs from another group's is not ignored: it is a member of a different session context (see "Concurrent sessions").

**What ends a session.**

- A base change or `SessionNum` change reported by the group's field publisher. The group's context ends and a new one opens under the new key.
- No live client in the group reports `active` for the base, for longer than a **grace period** (start at 10 s; tune by measurement). The grace period lets a lease change, or a reconnect that re-sends its session snapshot, pass without a reset.

**What does not end a session.**

- An inactive or disconnect event from one client. It only removes that client from the live set.
- A lease handover to another client with the same base.
- A `SessionNum` seen from a lagging client that disagrees with the field publisher. It is ignored, so a session change does not flap while clients update at different times.

**Before a group's identity source exists** (hub start, or the lease is momentarily empty), the first client of that base to establish a session is the source, sticky until it is no longer live.

**Only real subsessions.** A shared session needs a `sub_session_id`, or `session_id` as the fallback. The `local-<ts>` base is per client, so two clients can never agree on it. Multi-client operation within one session requires a real session id. Offline sessions stay single-client: a second client in one forms its own context.

**Concurrent sessions.** The hub accepts data from clients in different sessions and records each under its own session key.

- **Focus session, chosen by hand.** The dashboard, overlays, the explorer's live view and camera validation show **one** session, the focus. The user picks it from a list of live sessions on the dashboard.
  - **Action.** A dashboard action `setFocus(sessionKey)`, following the existing camera action pattern (`defineAction`, uniform outcome envelope). It succeeds only for a session context that is live now; otherwise it returns `not_live` and nothing changes.
  - **Default.** With no choice made, the focus is the first context established. A single-session setup therefore works without anyone choosing. The default is marked `auto`, and the user's choice is marked `manual`.
  - **Manual choice is sticky.** It holds until that session ends. Then the focus falls back to the default rule (the first live context, marked `auto`) and the dashboard says that it changed. It never switches away from a live session on its own.
  - **List.** The dashboard feed carries the live sessions: key, track, session type, client count, and whether each is the focus.
  - **Persistence.** The focus is kept in memory and in the identity checkpoint, so a restarted hub restores a manual choice if the session is still live.
  - **Overlays follow the focus.** Changing it mid-broadcast changes what OBS overlays show. This is intended, but the dashboard action should make it explicit. Pinning an overlay to a session by URL is not in this design.
  - **No authentication.** Anyone on the LAN who can reach the dashboard can change the focus, as with the existing editor and camera action (`AGENTS.md`: trusted LAN until RBAC lands).
- **Non-focus sessions are recorded, not displayed live.** Their laps, pit stops, stints, occupancy, incidents and `car_samples` are persisted under their own key. They have their own field publisher, per-car engines and car trackers, so the analysis is complete; only the live views skip them. They remain browsable afterwards through the explorer.
- **Camera.** Camera commands validate against the target client's own session (its groups come from its own session context), not the focus.
- **Cost.** Today the hub holds one session: `SessionTracker`, `CarTracker`, `SessionProcessor`, `StrategyEngine`, `raceState` and the `TelemetryStore` are singletons, and `hub:session-identity` in Redis is one value. All of them become per-context, keyed by session key, and the identity checkpoint becomes one entry per live context. This is the largest refactor in the document. Phase it: keep a single context at first (the focus), where other bases are held in the live set and not processed, then add contexts.

**Contract.** `redis-streams.md` documents the per-client state, the identity source, the grace period and the subsession-scoped lease. `SessionTransition` gains the session key it applies to, since several can be live. Consumers that show the focus session filter on it.

### Persistence

- No change to `laps`, `pit_stops`, `stints`, `car_occupancy`, `car_incidents` or `car_samples`.
- `telemetry_samples`: primary key `(session_key, ts)` collides when two clients sample in the same second. New migration adds `car_idx` to the key (backfill `-1`, as `006_multi_driver.sql` did for laps). Applied migrations are not edited.
- Recovery checkpoints (`hub:car-state:<key>`) already store per-car state. Per-car engine state is rebuilt from the first fresh frames, as `StrategyEngine` is today.

### Camera

Camera state is client scope and is always sent. Camera control is separate and opt-in.

**Client configuration**

- `camera_control_enabled` in `config.json`, **default `false`**, with a toggle in the client UI.
- The listener reads the flag per command, so a change applies immediately without a restart.
- When disabled, the client acks `rejected` with `reason: "disabled"`. **The client enforces this, not the hub.** The hub is not a trust boundary: anything that can write to `camera:command` reaches every subscribed client.
- Optional second setting, **refuse while driving**, default on, using the in-car gate. It stops a mid-stint driver's view being moved. If only one setting is kept, keep the opt-in.

**Contract changes (`camera.md`)**

- `camera:command` gains `targetClientId`. Clients ignore commands addressed to another client. The Pub/Sub channel stays shared. A command without a target is rejected by the hub (a broadcast to all clients is not wanted any more).
- Presence becomes one key per client, `iracing:client:presence:<clientId>`, `EX 6`, written every 2 s. The hub lists them with `SCAN`. Presence gains `cameraEnabled` and `inCar` (the gate).
- Hub outcomes become per-target and gain `disabled` (presence says `cameraEnabled: false`; nothing published). `not_connected`, `unsupported` and `not_delivered` describe the chosen client.
- Acks already carry `clientId`; they need no change beyond the new `reason`.
- Camera groups are session-wide, so validation uses the session event, as today. Each client still validates before sending anything to iRacing.
- The dashboard confirms a switch from that client's own `CamCarIdx`, which needs the per-client store.

**Hub behaviour**

- A command to a client with `inCar: true` is refused or needs explicit confirmation from the operator. Default: refuse.
- Rust is the source of truth for the structs. Edit `contracts/camera.rs`, run `npm run types:generate`, commit `packages/types/src/generated/`, and update the mirrored constants in `packages/types/src/camera.ts` (a Rust test fails on drift).

### Rust client changes

- `clientId` stamped on every telemetry entry and event payload (already generated once and stored in `config.json` for presence).
- A scope table next to `SESSION_RATE_FIELDS` and filtering in `publisher_task.rs` by gate and lease.
- Lease task under `redis/supervisor.rs`, so it reconnects with backoff.
- `camera_control_enabled` and the optional driving guard in `camera/listener.rs`; presence extended.
- Windows-only code is gated with `cargo check --lib --target x86_64-pc-windows-gnu`, as before.

## Contract changes (summary)

- `redis-streams.md`: `_client` on telemetry entries, `client_id` on event payloads, the scope classification table, the field-publisher lease key, the in-car gate, and the session-end rule for multiple clients.
- `camera.md`: `targetClientId`, per-client presence keys, `cameraEnabled` and `inCar` on presence, the `disabled` reason and outcome, and the removal of the single-client assumption.
- `browser-feed.md`: per-target camera action, the per-client camera state in `DashboardDTO`, the live-session list with the focus and its `auto`/`manual` mark, and the `setFocus` action with its outcomes (`applied`, `not_live`). Shapes are the builder's decision.
- `decode.ts` stays the only wire decoder and gains `_client`.

## Consequences

- **Camera control stops working for existing users after upgrade** until they enable it. Per `AGENTS.md` there are no compatibility shims: do not auto-enable for existing configs. State this in the release notes and show the setting's state in the UI.
- **`npm run sim:camera-client`** stands in for the Windows client and must default to enabled, or its tests fail with `disabled`.
- **`npm run sim`** gains a second simulated client on the same car, to test hand-over (as `multi-driver-tracking.md` already asks).
- The existing multi-driver stint and occupancy logic is unchanged. It still derives occupants from the session YAML and the player's own identity.

## Build order

1. **Recorder, at a real team session.** Settle open question 2 in `multi-driver-tracking.md`: what a client publishes when its driver is not in the car, what `IsOnTrack` reads, and whether `PlayerCar*IncidentCount` updates for team-mates. This decides whether the in-car gate works.
2. **`clientId` end to end and a per-client `TelemetryStore`.** Until the full rule lands, the hub follows the first client to establish a session and does not process clients in another base (see "Session identity and end"). This makes the two-client case safe on its own.
3. **Camera targeting and opt-in.** Per-client presence, `targetClientId`, `camera_control_enabled`, the `disabled` outcome. Smallest, most visible change, and it forces the per-client work needed later.
4. **Scope split and in-car gate in Rust.** Car-scope fields only while in the car.
5. **Field-publisher lease.**
6. **Per-car engines and the arbiter**, and the `telemetry_samples` migration. The session identity and end rule is implemented with step 5, because it depends on the field publisher. Concurrent session contexts (see "Concurrent sessions") are the last part of this step and can ship after it: until then a client in a base other than the focus is held in the live set and not processed.

Steps 2 and 3 are shippable on their own. Step 6 is the bulk of the work.

## Risks and open questions

- **In-car gate reliability** (step 1). If a client keeps publishing believable but stale car data out of the car, the arbiter cannot tell. The mitigation is a client-side gate plus hub-side freshness, and a measurement.
- **Grace period** is a guess until measured. Too short resets analysis on a lease change; too long delays a real session end.
- **Concurrent sessions multiply per-session state** (engines, trackers, Redis checkpoints, persistence queue pressure). The queue is bounded and shared, so a busy second session can crowd out the focus session's samples. Boundary records keep priority, as in `multi-driver-tracking.md`; measure before trusting the sample path.
- **Focus switching on air.** A manual change takes effect for every overlay at once. Mitigated by making the action explicit; pinning per overlay is deferred.
- **`SessionNum` from a client out of the car.** Trusted from the field publisher only. Unverified for other clients (see the recorder in step 1).
- **Two clients in the same car with both gates open** (for example during a swap in the pit stall). The arbiter needs a tie-break: prefer the client whose `playerUserId` matches the occupant, then the freshest frame.
- **Clock alignment.** `_ts` is each publisher's wall clock, and clocks may differ across PCs (the camera contract already says so). `SessionTime` aligns frames within a session; `_ts` is for freshness only, and hub receive time is the freshness fallback.
- **Field-publisher gaps.** Up to about 5 s without field arrays at a lease change. Lap boundaries for the car come from the car's own `LapCompleted`, so analysis is unaffected. The field view is stale for that period.
- **Stream layout A or B.** Decide with measurement of MAXLEN pressure under two or three clients.
- **Opt-in discoverability.** A user who does not know camera control is off will see `disabled` on the dashboard. The dashboard must say why.

## Left to the builder

- The full per-variable scope table.
- The exact in-car signal, once measured.
- Table and index details for the `telemetry_samples` migration and its number.
- Arbiter tie-break details and the staleness threshold.
- Dashboard shape for per-client camera state.
- Test strategy: extend the session simulator to run two clients on one car, and test lease failover, hand-over fuel continuity and the opt-in rejection path.
- Session identity and end scenarios, each a simulator or unit test:
  1. One client sends `active: false` while another is live: no reset.
  2. A client in a different subsession: its data is recorded under its own session key, the focus session does not flip, and ending the focus moves the focus to the other live session.
  3. `SessionNum` change with clients lagging each other: one transition, no flap back.
  4. A client stops with no inactive event: it leaves the live set after the freshness window.
  5. A team-mate holds the lease for another subsession: the lease key does not collide.
  6. Offline (`local-`) session with a second client: the second client cannot share the base, so it forms its own context.
  7. Lease handover and a reconnect snapshot inside the grace period: no reset.
  8. All clients inactive past the grace period: the session ends once.
  9. `setFocus` to a live session moves every consumer of the focus; to a session that is not live returns `not_live` and changes nothing.
  10. The manual focus ends: the focus falls back to the default and is marked `auto`. A hub restart with a live manual focus restores it.
