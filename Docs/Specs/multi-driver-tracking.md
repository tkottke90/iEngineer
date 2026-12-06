# Design: Multi-driver tracking (issue #6)

**Status:** Draft, awaiting approval (2026-12-06).
**Issue:** #6. It is the foundation for #7 (configurable metrics), #8 (D3 explorer), #10 (endurance driver schedule) and #9 (participation and forecasts).

## Intent

The user races endurance events with a team. They want to analyse the team's drivers and the cars they compete against, both live and after the race. The Python PoC (`tkottke90/poc-ir-py-sdk`) already showed who is driving, their incidents and their contribution live. It gave no aggregates, no projections and no driver comparison.

Today the hub assumes one driver per session. `laps`, `pit_stops` and `telemetry_samples` are keyed by `session_key` alone. Per-car data for the rest of the field lives only in the in-memory `RaceState`, so it is gone after the session. Nothing can be attributed to a driver, and nothing about other cars can be inspected later.

This work gives the hub a model of **cars, drivers and stints**, and stores laps, pit stops and series per car and per driver. Everything else in the endurance-analysis work builds on it.

## Goals

- Know, for every car in a session, which driver was in it over time, and keep the timeline current as the occupant changes.
- Identify drivers stably, even if display names change or collide.
- Divide each car's session into stints (bounded by pit stops) and attribute each stint to a driver.
- Store laps, pit stops and stints for every car in the field, not only the player's car, attributed to the driver.
- Store a lower-rate per-car series of the fields every car provides, so a data point can be inspected across a session later (#8).
- Attribute the player's rich telemetry (throttle, brake, fuel) to the driver in the car.
- Give driving time per driver per car, and per-driver incidents where the data allows.
- Survive a hub restart mid-race without losing the in-progress stints or the session identity.

## Non-goals

- Charts or any UI (#8). Metric definitions (#7). Schedules (#10). Participation rules and forecasts (#9).
- Manual driver tagging. Unknown stays unknown (see anti-goals).
- Exposing the new fields to overlays. Doing so means updating `packages/types/src/overlay-fields.ts` and running `npm run overlays:fields-doc`, so it is a separate change.
- Driver history across sessions. `driver_id` makes it possible later.
- Backfilling sessions recorded before this change.

## Anti-goals

These would make the work a failure even if it technically runs.

- Silently crediting a lap to the wrong driver. When the occupant is unknown or ambiguous, the data is attributed to "unknown", never guessed.
- PostgreSQL on the live path. A database outage must leave ingestion, analysis and the dashboard running (`AGENTS.md` invariant).
- Heavy per-frame work. The 60 Hz live stream must not gain per-car processing.
- Redis becoming the system of record. It holds recovery checkpoints only.

## Constraints

From `AGENTS.md` and the contracts:

- Rust is the source of truth for Redis-bound payloads. Edit the struct, run `npm run types:generate`, commit `packages/types/src/generated/`. Update `Docs/Specs/contracts/redis-streams.md`.
- Wire decoding lives only in `apps/hub-server/src/telemetry/decode.ts`.
- Shared in-memory state is anchored on `globalThis`.
- Writes go through the bounded `PersistenceQueue`. Boundary records (laps, stops, stints) are never dropped before samples.
- Migrations are new files in `apps/hub-server/migrations/`. Applied ones are never edited. No foreign keys between telemetry tables (see `004_telemetry.sql`).
- Telemetry comes from a single source. Rich telemetry exists only for the player's car. Every car has the `CarIdx*` arrays (lap distance, position, lap times, pit road).
- Freshness: any value carries its age (`now − _ts`).

## How it works today (relevant parts)

- `StrategyEngine` produces `LapRecord` and `PitStopRecord` for the **hero car only**, from the 60 Hz live stream. Laps carry fuel and validity (`exclusions`, `valid_for_pace`).
- `SessionProcessor` (15 Hz) already tracks every car's pit entry and exit, lap count, position and last lap time in `RaceState.field`, and emits `competitor:pit_entry` and `competitor:pit_exit` events. None of it is persisted.
- Session events carry `drivers[]` for every car, with `user_name` and no id. `parse_session_info` (Rust) maps every `DriverInfo.Drivers` entry. If iRacing lists several entries for one `car_idx`, the hub's `seedFieldState` keeps the last. That is arbitrary.
- `SessionTracker` and `RaceState` are in memory only. The session key is derived from session events. After a restart it stays unknown until the next session event arrives. The consumer groups resume from where they stopped, so events published while the hub was down are delivered, but a restart in a quiet period leaves the key unset.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | **Event records only.** Laps, stints and pit stops per car and driver. | Small and fits the hub today. Inspection stops at lap or stint resolution. |
| B | **Generic time series for everything.** One `(session, car, driver, ts, field, value)` table at about 1 Hz for all cars. | Most flexible. About 5M rows per 24 h for a full field, most of low value. |
| C | **Hybrid (chosen).** A as the durable base, plus a lower-rate per-car series of the `CarIdx*` fields. | More work than A. Gives the rival tracking and in-session inspection that A can't. |

**Correction to the earlier summary.** C was first described with a 1 Hz series for all cars. At 60 cars that is the same ~5M rows per 24 h as B. This design keeps C's shape but samples **non-player cars every 5 seconds** (about 1M rows per 24 h) and the player's car at 1 Hz as today. The interval is configurable. See "Series".

## Design

### Driver identity

`driver_id` is iRacing's `user_id` as text. If `user_id` is absent or 0, it falls back to `name:<user_name>`. Display name is kept alongside it and updates when it changes. This needs `user_id` added to `SessionDriver` (contract change, below).

### Occupancy timeline

For each car, the hub keeps a timeline of `(driver_id, from, to)`, built from the `drivers[]` of each session event.

- A change in the occupant of a `car_idx` between two session events closes the open entry and opens a new one.
- **Every car, the player's included, is read the same way.** The occupant of a car is its `drivers[]` entry for that `car_idx`. The PoC relied on exactly this for the player's car, including while a team-mate drives. The player's car is special only in how much telemetry it has.
- **Swap timing.** A swap happens at a pit stop, but the YAML may update some time later. A change first observed while the car is on pit road takes effect at that pit exit. A change first observed on track within one lap of a pit exit is also treated as taking effect at that pit exit. To avoid rewriting stored laps, the **first lap completed after a pit exit is held back** (not persisted) until the occupant is known or the window closes. Then it is written once, with the right driver. A change observed on track after the window is recorded at the observed time and flagged `mid_stint`. The window (one lap) is a tuning constant until the real lag is measured (see "To verify").
- **Ambiguity.** If the YAML lists several entries for one `car_idx`, the list is a roster, not the occupant, and the occupant is unknown (`driver_id` null) for every car. For the player's car only, the contract then adds `player_user_id` and the hub decodes `IsOnTrack`: the occupant is the player while `IsOnTrack` is true, and unknown otherwise.
- Spectators and pace cars are excluded, as `seedFieldState` already does.
- **Session types.** Practice, qualifying and race are handled identically. A new session key, as today, starts a new set of stints, and the first stint opens at session start.

### Stints

A stint is the stretch of a car's session between pit exits. It opens at the first frame after a pit exit (or at session start) and closes at the next pit entry. It carries `driver_id`, start and end time, start and end lap, and the lap count.

A pit stop with no occupant change still ends one stint and starts the next. Drive-throughs and repair stops are pit stops. Stints are the unit #9 and #10 will compare with the schedule.

### Per-car records

- **Laps.** Extend `laps` with `car_idx` and `driver_id`. The player's laps still come from `StrategyEngine` (richer: fuel, exclusions) and get the player's `car_idx` and the occupant at the lap boundary. Other cars' laps come from the 15 Hz stream: a lap completes when `CarIdxLapCompleted` increases, and `lap_time` is `CarIdxLastLapTime` (iRacing's own timing; a value of zero or less is "no time"). Fuel columns are null for other cars. Validity (`valid_for_pace`, `exclusions`) reuses the existing rules where the data allows: in-lap and out-lap from pit road, outlier from the lap-time distribution.
- **Pit stops.** Extend `pit_stops` with `car_idx` and `driver_id`. Rich columns (fuel, repair) are null for other cars. Duration comes from entry and exit times, as `SessionProcessor` computes them.
- **Stints and occupancy.** New tables.
- **Incidents.** New table of incident events: `(session_key, car_idx, driver_id, ts, lap, delta, source)`. For the player's car, the hub decodes `PlayerCarMyIncidentCount`, `PlayerCarTeamIncidentCount` and `PlayerCarDriverIncidentCount` from the live stream. A team-count increase while the player isn't driving is attributed to the occupant of that car. Other teams' incidents are not available and read as "no data".
- **Series.** New `car_samples` table: `(session_key, car_idx, ts, driver_id, lap, lap_dist_pct, position, class_position, gap_to_leader, on_pit_road, track_surface)`. Non-player cars every 5 s; the player's car is covered by `telemetry_samples` at 1 Hz, which gains a nullable `driver_id`. Provisional size: ~1M rows per 24 h, about 120 MB including the primary key index. To be measured. Retention reuses `TELEMETRY_RETENTION_DAYS`; laps, stints, pit stops, occupancy and incidents are kept.
- Existing `laps` rows have no `car_idx`. The migration backfills `-1` (legacy, hero) and changes the primary key to `(session_key, car_idx, lap)`. `pit_stops` gets `car_idx` the same way, with its unique key becoming `(session_key, car_idx, entered_at)`. Only the writer and one integration test touch these tables today, so nothing else needs changing. Readers added later (#7) treat `-1` as the player's car.
- **`CarTracker` skips the player's car** for laps, pit stops and `car_samples`, because `StrategyEngine` and `telemetry_samples` already cover it with richer data. It only supplies `driver_id` and `car_idx` for those records.
- **Driving time** is delivered as a server-side query function (`cars/queries.ts`: driving time per driver for a car, from the stints and occupancy tables). There is no new dashboard DTO or browser contract in this issue.

### Where it lives

A new `apps/hub-server/src/cars/` module (a `CarTracker`) consumes session events and the 15 Hz frames and emits persistence records and `CarState` updates. Its in-memory state is anchored on `globalThis`. `CarState` gains `driverId`, `stintNo` and `stintStartedAt`. It adds no work to the 60 Hz path. `hub-pipeline.ts` wires it in next to `SessionProcessor`.

### Persistence and recovery

- Records go through the existing `PersistenceQueue`. New boundary kinds: `occupancy`, `stint` (open and close are upserts on `(session_key, car_idx, stint_no)`), `incident`. New sample kind: `car_sample`. Laps and pit stops get the new columns.
- A stint is written to PostgreSQL when it **opens** (with `ended_at` null) and updated when it closes. Each lap is written as it completes. Nothing waits for the stint to end.
- **Redis checkpoints** hold only in-progress state: `hub:session-identity` (base, `SessionNum`, key) and `hub:car-state:<sessionKey>` (a hash, field per `car_idx`: occupant, stint number and start, lap count, running sums). They are rewritten on change, and have no TTL while the session is active, then a TTL of 24 h after it ends.
- On startup the hub reloads the identity and the car state, then reconciles with the first fresh frames. A stint left open while the hub was down is closed as `closed_on_recovery`. Detailed rules are left to the builder.

### Contract changes

- `SessionDriver` gains `user_id` (additive, optional). Update `redis-streams.md` (v1.2).
- `decode.ts` gains the three `PlayerCar*IncidentCount` fields.
- If the first verification step shows duplicate entries per car, `SessionEventPayload` also gains `player_user_id` and `decode.ts` gains `IsOnTrack`. If it shows `CurDriverIncidentCount` is useful, `SessionDriver` gains it and `TeamIncidentCount`.

### What #7 needs from this

#7 defines metrics over these tables. This design fixes the shape they query: laps, stints, pit stops and incidents keyed by `(session_key, car_idx, driver_id)`, and `car_samples`. The metric definition format is #7's own design.

## Build order

1. **Recorder.** A small script in `scripts/` that logs each `iracing:events:session` payload and `CarIdxOnPitRoad` changes with timestamps during a team session or practice. Run it at the next team session.
2. **Identity-independent work.** Migration, per-car laps, pit stops, stints and `car_samples`, with `driver_id` null. This needs no verification and can proceed while waiting for recordings.
3. **Occupancy and attribution.** Built once the recordings answer the questions below. If the YAML turns out to be a roster with no way to tell the occupant, the fallback applies: team cars stay `unknown`, except the player's car (see "Ambiguity"). If a recording shows something else, this step is re-planned. It does not proceed on the assumptions.
4. **Recovery and incidents.**

## To verify against real data

These are assumptions I have not confirmed.

1. Whether the YAML lists the current occupant of a team car, or every team driver under one `car_idx`.
2. How long after a pit exit the occupant changes in the YAML. This sets the swap window.
3. Whether `PlayerCar*IncidentCount` keeps updating while the player is out of the car. (The variables exist, confirmed from a sample `.ibt`.)
4. Whether `CurDriverIncidentCount` in the YAML updates for other cars during a session. (The field exists on every `Drivers` entry, confirmed from the same file, with `TeamIncidentCount`.)

A solo `.ibt` (BMW M4 GT3, Daytona, 2026-01-16) already confirmed that every `Drivers` entry has its own `UserID`, and that `DriverInfo` carries `DriverUserID` (the source for `player_user_id`). AI drivers get synthetic ids (9700 and up). It cannot answer 1 or 2: it is not a team session, the file holds one YAML snapshot (`sessionInfoUpdate` is 0), and it has no `CarIdx*` arrays, only the player's car.

## Left to the builder

- Exact table and column types, indexes, and the migration number.
- Reconciliation rules on recovery.
- The lap-boundary read for `CarIdxLastLapTime` (same frame or next).
- Series interval default and queue limits, once measured.
- How `valid_for_pace` rules extend to cars without fuel data.
- Test strategy. Use the session simulator (`npm run sim`) extended with a second driver on the same car.
