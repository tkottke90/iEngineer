# Design: per-car analysis for several clients in one session

**Status:** Implemented 2026-12-17 on `feat/per-car-analysis` (results and deviations at the end).
**Scope:** `apps/server` (the session context, a per-car analysis, the car-source rule, the session lifecycle with several clients, the views, `telemetry_samples`), plus two simulator options. The Rust client and the frontend need no change.
**Builds on:**

- `Docs/Specs/concurrent-sessions.md`: `SessionContext`, `SessionRouter`, the registry;
- `Docs/Specs/live-views.md`: views, `raceView`, `dashboardView`, `eventVisible`;
- `Docs/Specs/multi-driver-tracking.md`: `CarTracker`, `OccupancyTracker`, the session info's lag after a swap;
- `Docs/Specs/multi-client-telemetry.md`: the earlier proposal (scopes, the in-car gate, the arbiter, per-car engines). Its field-publisher lease and focus session are not used.

**Part of:** User-Session Binding, sub-project 3b, the last one.

## Intent

Within one session, the first client to send drives the analysis, and every other client is only recorded. So:

- **Rivals or friends** in the same race, each on their own rig, see their own car only as field data: no fuel, inputs, strategy or pit plan.
- **Team-mates** sharing a car lose the car's fuel and lap analysis while the driving client's driver is out of the car.

This design gives **every car with a client its own analysis**, fed by the client whose driver is in the car, and keeps it with the car across a driver swap.

## Non-goals

- **The field-publisher lease** (Rust). Every client keeps sending the field arrays; the server uses one client's.
- **A real-session measurement first.** What a team-mate's client sends out of the car is unverified (`multi-driver-tracking.md`, "To verify"). This design builds on the simulator and guards against a failing gate on the server (§1). A real team race confirms it later.
- **Car data for cars without a client.** Those stay field data, as today.
- **Frontend changes.** The payloads keep their shape (§3).

## Decisions

- **Both cases:** cars of different clients, and team-mates swapping one car. One model covers both: analysis is per car, not per client.
- **The server picks the field source:** the **field client**, today's driving client renamed. Other clients' field arrays are ignored.
- **A double check on car data.** A client feeds its car's analysis only while its driver is the car's occupant, as well as the client's own in-car gate. Frozen data from a client whose driver has left the car is ignored even if the gate fails open.
- **Approach A:** a `CarAnalysis` per car inside the session's context, and a `CarSources` rule. Rejected:
  - analysis per client (B): a swap moves the car to another client's engines, losing its history;
  - extending `CarTracker` (C): it duplicates `StrategyEngine`'s logic and gives non-player cars thinner data.

## 1. Routing and the car-source rule

### The field client

Today's driving client becomes the **field client**: the first client of the session to send, until it is silent for 5 s.

- Only its entries drive field processing and session identity: `SessionProcessor`, the gap model, flags and phase, `CarTracker`, `SessionTracker` and the `SessionNum` change.
- Other clients' field arrays are ignored.

### Every client reaches its context

Today the router records a non-driving client and stops. Now every live and session frame of a client in the session goes to its context:

- it is offered to `CarSources` with the client's `PlayerCarIdx`;
- if the client is that car's source, it goes to the car's `CarAnalysis`.

The 60 Hz cost per frame is a map lookup plus that car's engines. A session with three clients does three times the car work, never "cars × clients".

### `CarSources` (`src/entities/car-sources.ts`)

- **Candidate.** A client is a candidate for car X when its `PlayerCarIdx` is X and its last frame carried car data (the in-car gate was open) within the last 2 s.
- **Source.** The candidate whose driver (the client's `player_user_id`) is X's occupant. With no such candidate the car has no source, and its car data is unknown (`null`), never carried forward.
- **Occupant.** `OccupancyTracker`, extended to several clients:
  - A client whose gate opens **claims** the car for its driver from that frame. This generalises today's rule that the player is the occupant from their first live frame.
  - The newest claim holds the car.
  - The session info's `Drivers` entry corrects a claim once it names the car's driver. A wrong claim therefore lasts at most the session info's lag after a swap (under a minute).
- **Frozen data after a swap.** A team-mate's client that keeps sending stale car data after its driver left claimed the car earlier. The new driver's claim takes the car from it. If both gates stay open, the session info settles it.

### Swaps

The car's `CarAnalysis` stays with the car, so lap history, fuel per lap and the tyre model carry over to the next driver. A refuel, or a gap while no one fed the car, is excluded from the fuel figures by `StrategyEngine`'s existing `refuel` and `missing_data` rules.

Offline sessions stay single-client, since their base carries the client id.

## 2. `CarAnalysis`: what moves per car

Everything that today means "the player car" moves into a `CarAnalysis` (`src/entities/car-analysis.ts`), one per car that has had a source this session.

| Today (one per session)                                                                                            | Per car                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `StrategyEngine`, `FuelModelEngine`, `TireModelEngine`                                                             | one each per `CarAnalysis`                                                                               |
| Tank capacity, fuel settings (car + track)                                                                         | from the source client's session event: its car's tank and model, so multiclass works                    |
| `heroLaps`, `heroStopLaps`, pending hero stops (the merge in `persistCarRecord`)                                   | per car. `StrategyEngine`'s sound laps and stops win for that car; `CarTracker` fills the gaps, as today |
| `LiveProcessor`'s incident check; `hero:*` events (pit window, pace, fuel critical, incidents, pit entry and exit) | from that car's analysis                                                                                 |
| `RaceState.hero`                                                                                                   | `RaceState.cars[carIdx]`: a `HeroState` per analysed car                                                 |

**Shared and unchanged:**

- field processing: positions, gaps, flags, phase, `competitor:*` events and every car's status;
- `CarTracker`: laps, stints, occupancy and samples for every car;
- session identity.

**Events.** `RaceEvent` gains `carIdx: number | null` in its envelope (`packages/types/src/events.ts`). The `race_events` table already has `car_idx`. A `hero:*` event is about its car.

**Lifetime.** A `CarAnalysis` is created when its car first gets a source. It is kept until the session ends, through gaps and swaps, and reset at a `SessionNum` change, as the engines are today.

**Recovery.** The car checkpoints already hold per-car state. A restarted server recreates a car's analysis from its next fresh frames, as `StrategyEngine` does now. The identity checkpoint keeps the field client.

### Persistence

- Laps and pit stops are already keyed by car.
- **`telemetry_samples`** gains `car_idx`. Its primary key becomes `(session_key, car_idx, ts)`. A new migration backfills existing rows with `-1`: the sessions table does not record the player car, and `-1` already marks rows from before per-car keys (as `laps.car_idx` does).
- The sampler samples each car with a source, from that source's frames, with `driver_id` from the car's occupant.

## 3. What viewers see

The rule changes from "car data for the player car only" to **"car data for any car with analysis"**. Which car a view shows is unchanged: a member sees their car, an admin their pick within their session.

| Consumer                                       | Change                                                                                                                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Race feed (`raceView`)                         | `hero` is `race.cars[view.carIdx]` when that car has analysis, else its field entry with car data `null`, as today for non-player cars                                                                             |
| Dashboard (`dashboardView`)                    | A view of an analysed car gets the full snapshot: that car's strategy, and live telemetry (speed, gear, inputs) from its source client's latest frames (`ClientFrames`). Other views keep today's field-only shape |
| Events (`eventVisible`)                        | A `hero:*` event reaches the views of its own car (`event.carIdx`)                                                                                                                                                 |
| REST `/strategy`, `/fuel-model`, `/tire-model` | The view's car's analysis. A car without analysis answers as a non-player car does today                                                                                                                           |
| Overlays                                       | `heroIdx` gets car data when the view's car has analysis                                                                                                                                                           |
| Explorer, metrics, session access              | No change. Car data was already limited to the caller's cars; rows now exist for more cars                                                                                                                         |
| Camera                                         | No change: `clientsIn(sessionKey, carIdx)` already targets every client of a car, team-mates included                                                                                                              |

**"Player car" in the payloads.** `DashboardDTO.session.playerCarIdx` keeps its meaning for the browser, "the car with telemetry": for a view of an analysed car it is that car, otherwise the field client's car. So the "Car #11" tag shows only on a field-only view, and the frontend needs no change. An admin's default car, with no pick and no car of their own, stays the field client's car.

**Feeds** stay one build per view. A `CarAnalysis` change notifies through the session's notifier with its car, so only that car's views and field-level changes rebuild. There is still no per-frame publish.

## 4. Session lifecycle, failures and testing

### Several clients in one session

Today the driving client alone can end its session, which would end a team race when one team-mate closes the sim.

- **A client leaving** (an inactive or disconnect event, or moving to another base) leaves the session; it does not end it. If it was the field client, the next client of the session to send becomes the field client, with no reset of field state.
- **A session ends** when its last client leaves, or after `pipeline.idleSessionMs` with no entry from any client, as now.
- **`SessionNum` changes** come from the field client only. A lagging client's old `SessionNum` is ignored, so practice to qualifying to race is one transition, with no flapping back.

### Failures

- A `CarAnalysis` handler that throws is logged with the session key and car. It counts toward the context's quarantine (50 in a row), so one car cannot fail silently forever.
- A car whose source vanishes keeps its analysis, with car data `null` until a source returns.

### Tests (Mocha, tagged)

- `CarSources`:
  - candidates and freshness;
  - the occupant pick;
  - a newer claim taking the car;
  - the session info correcting a claim;
  - frozen data after a swap ignored.
- `CarAnalysis`:
  - per-car engines;
  - a swap keeping lap history;
  - a refuel across a gap excluded from fuel per lap.
- `SessionContext` and `SessionRouter`:
  - every client's frames routed;
  - the field client handing over without a reset;
  - the session ending only with its last client;
  - `SessionNum` from the field client only.
- Views: car data for an analysed car, `null` for the others; `hero:*` events per car.
- The sampler and the migration: two cars sampling in the same second are both kept.

### End to end

The simulator gains:

- `--player-car N`: the client's player car index;
- `--in-car-from-lap N`: the client's driver is out of the car (the lean stream) until lap N.

With the stub provider, the real server, a throwaway Redis and a disposable database:

1. **Two cars.** Jane and John each drive their own car in sub-session 601. Each sees their own strategy and inputs; neither sees the other's fuel.
2. **One car, a swap.** Jane drives laps 1 to 5 and John laps 6 to 10 of the same car. The car's lap history and fuel per lap carry across the swap; each sees the car's data, being bound to it.
3. **A client quits.** Jane's client stops mid-race while John's runs: the session goes on and the field client hands over.
4. A server restart mid-run, and no page errors.

### Gates

- the server's typecheck and tests;
- the frontend's tests (unchanged behaviour);
- the root lint;
- `scripts/pipeline-parity.mts`: a single client still matches the hub.

## 5. Rollout

Branch `feat/per-car-analysis`, one green commit per step:

1. **Extract `CarAnalysis`**, with one car: the field client's player car. A pure refactor.
2. **`CarSources` and every client routed:**
   - occupant claims;
   - `RaceState.cars`;
   - `RaceEvent.carIdx`;
   - the session lifecycle with several clients.
3. **Views per analysed car:** dashboard, race, events, REST and overlays.
4. **`telemetry_samples.car_idx`:** the migration and the per-car sampler.
5. **Docs:**
   - `contracts/redis-streams.md`: several clients in one session;
   - `browser-feed.md` and `overlays.md`: car data per analysed car;
   - AGENTS.md;
   - the notes;
   - this spec's results.

## Results

Commits on `feat/per-car-analysis`: `7346a28` (`CarAnalysis` extracted), `36a88ca` (`CarSources`, every client routed, the lifecycle), `07c4000` (views per analysed car), `993dad6` (`telemetry_samples.car_idx`), `3ba7c96` (simulator options), and the docs.

**End to end.** The stub OIDC provider, the real server, Vite, Chrome, a throwaway Redis and the disposable database `iracing_engineer_percar_test`, with simulators as Jane's and John's registered clients:

| Check                                                                       | Result                                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two cars in sub-session 701 (Jane car 0 at 2 L a lap, John car 1 at 3 L)    | Each user's dashboard, `/strategy` and race state show their own car: `playerCarIdx` 0 and 1, fuel 28.4 and 22.6 L, 2 and 3 L a lap; John's race control shows his car with no "Car #" tag |
| Samples and laps                                                            | `telemetry_samples` holds rows for car 0 and car 1; each car's laps carry its own fuel use and driver (1000, 1100)                                                                         |
| Server restart mid-run                                                      | Both cars' analysis is back, with the same figures                                                                                                                                         |
| Jane's client quits                                                         | The session stays live and not ended; John's car is still analysed; once John's client goes quiet too, the session ends                                                                    |
| One car, a swap in sub-session 702 (Jane laps 1 to 3, pit, John from lap 4) | Laps 1 to 3 recorded under driver 1000 and 4 to 7 under 2000, all on car 0; fuel per lap 2.00 before and after the swap; both users see car 0's data                                       |
| Hero events                                                                 | `hero:*` events stored with their own car (`race_events.car_idx` 0 and 1)                                                                                                                  |
| Page errors                                                                 | none                                                                                                                                                                                       |

**Gates.**

- Server: typecheck, 2846 Mocha tests passing.
- Frontend: 1130 tests passing.
- Root lint: clean (5 warnings, all in `apps/hub-server`).
- `scripts/pipeline-parity.mts`: the same checks agree and differ as before this work, after steps 1 and 2.
- Redis round-trip integration test: 3 of 3, stable across repeated runs.
- The migration applied to a fresh database, and to one with old samples (both rows got `car_idx` -1, primary key `(session_key, car_idx, ts)`).
- PostgreSQL integration tests: 81 passing and 8 failing, the same 8 as on the code before step 4 (the explorer setup's `TRUNCATE` refused by a foreign key, five metrics HTTP API tests, a session id compared as a string, and race-event paging). They predate this work.

## Deviations from the design

- **Each car's analysis takes its feeder's frames, not only the source's.** The feeder is the source when there is one, else the car's last feeder, else any of its clients. A car whose driver has no client keeps getting its client's lean stream, so the fuel estimate (`Docs/Specs/pit-plan-fuel-estimate.md`) goes on as it did with one client. A `CarAnalysis` is therefore made when its car first has a client, not when it first has a source.
- **The claimed occupant** applies only while the claimant's driver is in the car (`CarSources.claimedOccupant`, the source's driver); otherwise occupancy follows the session YAML, as it did for the one player. The YAML settles between two candidates and never takes a car from a lone one.
- **Incident counters are kept per client.** Each client's counters are its own driver's. The team counter's share above them counts as a team-mate's only while the car has a single client; with two, each team-mate's client records its own.
- **A field-client hand-over replays the new field client's last session event**, so the session's player car, drivers and tank follow it.
- **`RaceEvent.carIdx` is optional**: the hub builds the same type, and ring entries from before have none. `eventVisible` treats a `hero:*` event without a car as the player car's. Session-wide events carry `null`.
- **A field-only view's pit window is closed.** It used to show the player car's.
- **Removed and renamed:** `SessionRegistry.ofClient` (no caller), `onAcceptedChange` (now `onFieldClientChange`), `requirePlayerView` (now `requireAnalysedView`).
- **Simulator.** Its options are a step of their own (5), so the docs are step 6. Rivals' driver ids are fixed at `1000 + 100 × index` so two clients publish the same field, and `--teammate-id` names the car's other driver.
- **Integration tests.** The Redis round trip raced between its stream loops: a frame read before its client's session event has no session yet. It now waits for the event, and the restart test checks the router's record of the backlog. Both failures predate this work.
