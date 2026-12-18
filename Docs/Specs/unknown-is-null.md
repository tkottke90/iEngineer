# Design: unknown is null in the server's pipeline outputs

**Status:** Implemented 2026-12-13 on `fix/unknown-is-null`. Extended to car samples (bug #4) the same day on `fix/car-samples-fresh-live`; see "Car samples" below.
**Origin:** bug #1 in `Docs/plans/pipeline-flagged-bugs.md` (unknown hero values stored as 0), widened to the race-event envelope and the fuel model.
**Scope:** `apps/server` behaviour, the shared types in `packages/types`, type-only edits in `apps/hub-server` and `packages/ui`, and the parity script. No schema or migration changes.

## Intent

The pipeline turns missing values into 0 in three outputs:

- the hero state;
- the envelope of every race event;
- the fuel model snapshot.

A consumer cannot tell "no data" from a real zero. It shows an empty tank, a stopped car or an event at the start/finish line when the value was never measured. This breaks the project rule that no data is `null`, never 0, which `.ibt` replay depends on. A variable the file cannot supply is left out, and the pipeline then turns it back into 0.

The decoded frames already carry `null` for missing values (`LiveFrame` and `SessionFrame` use `number | null`). The zeros are introduced afterwards, by `?? 0` defaults in the pipeline.

The fix lands in `apps/server` only. The hub is being replaced, and nothing in it reads these values in a way that matters: the dashboard takes hero values from telemetry state, and overlays read only `race.session`, `field` and `signals`. The hub gets the type-only edits it needs to compile, and its behaviour does not change.

## The rule

In the server's pipeline outputs, a value the pipeline did not measure is `null`. "Not measured" means one of three things:

1. the frame does not carry the field;
2. there is no frame;
3. the only live frame is stale.

**Stale** means the newest live frame arrived more than 2,000 ms before the session frame being processed. It is `LIVE_STALE_MS` in `telemetry-store.ts`, the browser-feed contract's definition of stale. Exactly 2,000 ms is fresh.

## Type changes (`packages/types`)

| Type        | File            | Fields that become `number \| null`                                                                                                                                                          |
| ----------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HeroState` | `race-state.ts` | Its own 13 fields: `fuelLevel`, `fuelUsePerHour`, `brake`, `throttle`, `latAccel`, `longAccel`, `speed`, `gear`, `waterTemp`, `oilTemp`, `incidentCount`, `lapDeltaToBest`, `lapCurrentTime` |
| `RaceEvent` | `events.ts`     | `sessionTime`, `lapNumber`, `lapDistPct`                                                                                                                                                     |
| `FuelModel` | `models.ts`     | `burnRatePerLap`, `fuelRemaining`, `fuelToFinish`, `fuelDeficit`                                                                                                                             |

These stay as they are:

- **The `CarState` fields `HeroState` inherits.** The field-car state seeds them with 0 (`emptyCarState`). Fixing that touches every car and is a separate change.
- **`FuelModel.lapsRemaining` and `timeRemaining`.** They are already nullable.
- **`FuelModel.burnRateConfidence` and `lapsSinceCalibration`.** Each is a count or ratio that really is 0 at the start, not an unknown.

## Stale live frames

`TelemetryStore` (`apps/server/src/entities/telemetry-store.ts`) gains:

```ts
/** The latest live frame if it arrived at most 2,000 ms before `now`, else null. */
freshLive(now: number): LiveFrame | null
```

`AnalysisPipeline.session` passes `t.freshLive(receivedAt)` to `SessionProcessor.onSessionFrame` in place of `t.live`, where `receivedAt` is the session frame's receive time. Everything `SessionProcessor` takes from the live frame then becomes unknown together:

- the hero's live-only fields;
- `sessionTime`;
- per-car `lapDistPct` and track surface.

Flags are the exception: they already fall back to the last known flags when there is no live frame, and keep doing so. For a field car, `lapDistPct` and `trackSurface` keep their previous value (`?? car.lapDistPct`), because `CarState` is out of scope.

`CarTracker` gets the same fresh frame; see "Car samples".

## Producers

### Hero state

In `SessionProcessor.process`, `setHeroState` takes each value directly, with no `?? 0` default:

| Fields                                                                                                                                                 | Source                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| `fuelLevel`, `fuelUsePerHour`, `waterTemp`, `oilTemp`, `incidentCount`, `lapDeltaToBest` (`lapDeltaToBestLap`), `lapCurrentTime` (`lapCurrentLapTime`) | The session frame                 |
| `brake`, `throttle`, `latAccel`, `longAccel`, `speed`, `gear`                                                                                          | The fresh live frame, else `null` |

### Event envelope

`lapDistPct` is the car's position, read from a fresh live frame when the event was detected, or `null`. A lap completion arguably happens at 0, but nothing measured it there, so it is `null` too.

| Producer                | Event                                                                                     | `sessionTime`              | `lapNumber`                                                                   | `lapDistPct`                                       |
| ----------------------- | ----------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------- |
| `SessionProcessor`      | `*:pit_entry`, `*:pit_exit`, `*:position_change`                                          | Fresh live, else `null`    | The car's lap (unchanged)                                                     | Fresh live `carIdxLapDistPct[carIdx]`, else `null` |
| `SessionProcessor`      | `session:phase_change`, `session:flag_*`, `hero:pit_window_open`, `hero:pace_degradation` | Fresh live, else `null`    | The player's `carIdxLapCompleted`; `null` when there is no player or no value | `null`                                             |
| `SessionProcessor`      | `gap:*`                                                                                   | Fresh live, else `null`    | `null` (the event is about two other cars)                                    | `null`                                             |
| `SessionEventProcessor` | `session:phase_change` at session end                                                     | `null`                     | `null`                                                                        | `null`                                             |
| `LiveProcessor`         | `hero:incident`                                                                           | Unchanged (from the frame) | `frame.lapCompleted ?? null`                                                  | `frame.lapDistPct ?? null`                         |
| `AnalysisPipeline`      | `hero:lap_complete`, `hero:fuel_critical`                                                 | `null`                     | `lap.lap` (unchanged)                                                         | `null`                                             |

`SessionProcessor`'s internal `emit` helper takes `lapNumber: number | null` and `lapDistPct: number | null`.

### Effects on car state

With `sessionTime` unknown:

- a car's `pitEntryTime` and `pitExitTime` are `null` (both are already nullable);
- `estimatedPitDuration` is `null` unless both ends of the stop are known;
- the `*:pit_exit` payload's `estimatedPitDuration` follows the same rule.

Today a stop that starts during a gap in the live frames gets an entry time of 0. Its duration then comes out as most of the session.

## Fuel model (`FuelModelEngine`)

`currentFuel` starts at `null` and becomes known on the first reading (`setCurrentFuel`, `onLapCompletion` or `onPitExit`). `reset()` sets it back to `null`. `StrategyEngine` calls `setCurrentFuel` only when a frame carries a fuel level, so it needs no change.

The race length is known when `lapsRemaining` is known, or when both `timeRemaining` and the reference lap time are known.

`_liveSnapshot` fields:

| Field                              | Known when                                           | Otherwise |
| ---------------------------------- | ---------------------------------------------------- | --------- |
| `burnRatePerLap`                   | At least one valid lap burn                          | `null`    |
| `fuelRemaining`                    | A fuel reading exists                                | `null`    |
| `fuelToFinish`                     | Burn rate and race length are both known             | `null`    |
| `fuelDeficit`                      | `fuelToFinish` and `fuelRemaining` are both known    | `null`    |
| `lapsRemaining` (lap-based races)  | Burn rate and fuel are both known                    | `null`    |
| `timeRemaining` (time-based races) | Burn rate, fuel and reference lap time are all known | `null`    |

Summary messages: the first unknown in this order decides the message.

| Unknown      | Message                                             |
| ------------ | --------------------------------------------------- |
| Burn rate    | `Fuel status unknown — no lap data yet` (unchanged) |
| Fuel reading | `Fuel status unknown — no fuel reading`             |
| Race length  | `Fuel status unknown — race length unknown`         |

When everything is known, the messages are unchanged. Today an unknown race length gives "Fuel tight — 0-minute buffer". This change fixes the other-items entries "FuelModelEngine reports unknowns as 0" and "Fuel tight when the race length is unknown".

`_observerSnapshot` returns `fuelToFinish` and `fuelDeficit` as `null`. Nothing uses observer mode outside its tests, but it must fit the type.

Not in scope: the fuel-critical summary's laps figure being one too high, and the unused `fuelAtLapStart`.

## Readers

| Reader                                                | Change                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SessionProcessor.evaluatePitWindow`                  | `fuelDeficit !== null && fuelDeficit <= 0 && (tire condition)`. A bare `<= 0` would accept `null`, because `null <= 0` is `true`. The pit window cannot open until a fuel reading, a burn rate and the race length are all known. The `hero:pit_window_open` payload's `fuelDeficit` is therefore always a number. |
| `hero:fuel_critical` (`AnalysisPipeline.onLap`)       | None. It reads the strategy snapshot's `lapsOfFuel`, which already handles `null`.                                                                                                                                                                                                                                 |
| `/api/v1/race-state`, `/fuel-model`, `/events/recent` | None. They return the values as they are, so `null` reaches the client.                                                                                                                                                                                                                                            |
| `FuelGauge` (`packages/ui`)                           | Each `null` value shows "—". The bar is empty when `fuelRemaining` or `fuelToFinish` is `null`. The deficit line shows only when `fuelDeficit` is a number above 0. Nothing imports `FuelGauge` today, but it must type-check.                                                                                     |

## Hub (type-only)

The hub keeps producing numbers, which fit the nullable types, so its writers do not change. Two kinds of reader need narrowing:

- `apps/hub-server/src/pipeline/session-processor.ts:98` becomes `(fuel.fuelDeficit ?? 0) <= 0`. The hub's fuel model never yields `null`, so the result is unchanged.
- Any hub test doing arithmetic on a now-nullable field gets the same narrowing. Assertions do not change.

Gates: the root `npm run typecheck`, and the hub's tests passing unchanged.

## Car samples

Bug #4: `CarTracker` set `inCar` from the live frame's age (its own `MAX_LIVE_AGE_MS`, also 2,000 ms), but built each `car_sample`'s `lapDistPct` and `trackSurface` from the newest live frame however old it was. While the live stream is stopped and session frames keep coming, every car's samples repeat the last track position and surface.

Under the publish scopes in `Docs/Specs/contracts/redis-streams.md`, the real client keeps sending live frames while the player is out of the car. `CarIdxLapDistPct` and `CarIdxTrackSurface` are field-scoped, so they continue too. The freeze therefore needs the live stream itself to stop (an outage, a stalled live consumer, or the simulator's `--player-out-lap`), not just a driver leaving the car.

The fix:

- **`CarTracker.onSession(frame, live, now = Date.now())`.** `liveReceivedAt` is removed. `live` is the fresh live frame from `TelemetryStore.freshLive`, or `null`.
- **`inCar`** is `live !== null && live.isOnTrack !== false`. The result is the same as before, because `freshLive` now applies the 2 s check. `MAX_LIVE_AGE_MS` is deleted, so staleness is defined only by `LIVE_STALE_MS`.
- **Unchanged:** the `playerCarIdx` update from `live?.playerCarIdx`, and how samples are built. With `live` null, a sample's `lapDistPct` and `trackSurface` are `null`; lap, position, class position, gap and pit road still come from the session frame.
- **`AnalysisPipeline.session`** computes `t.freshLive(receivedAt)` once and passes the same value to `SessionProcessor.onSessionFrame` and `CarTracker.onSession`.

The hub's session explorer reads `car_samples` and already treats a `null` `lapDistPct` as a gap (`Docs/Specs/contracts/explorer-feed.md`).

Tests:

- **`car-tracker.test.ts`.** Every `onSession` call drops its `liveReceivedAt` argument; a call that was stale on purpose passes `null` instead. New cases:
  - `inCar` is false with no frame, false when `isOnTrack` is false, and true otherwise;
  - a sample taken without a frame has `lapDistPct` and `trackSurface` `null` and keeps lap and position;
  - a sample taken with a frame copies both from it.
- **`analysis-pipeline.test.ts`.** `cars.onSession` receives the live frame at 2,000 ms and `null` at 2,001 ms.

The parity script also blanks `sample.lapDistPct` and `sample.trackSurface` in persisted `car_sample` records. Every other persisted field is still compared exactly, including occupancy and stints, which depend on `inCar`.

## Parity script

`scripts/pipeline-parity.mts` gets a named list of fields where the two pipelines now differ on purpose. Its comment points to this spec. The script blanks these fields on both sides before comparing:

- `race.hero`: the 13 fields listed above;
- every published event, every ring entry and every snapshot write: `sessionTime`, `lapNumber`, `lapDistPct`;
- `race.field[*]`: `pitEntryTime`, `pitExitTime`, `estimatedPitDuration`;
- the `*:pit_exit` payload: `estimatedPitDuration`;
- the fuel snapshot fields listed above, and `summary`, wherever they appear in the compared output.

Everything else must still match, including which events are published and in what order. If the pit window opens at a different time in a scenario, the script reports it. Before accepting such a difference, confirm its cause is the new `fuelDeficit` guard; do not add it to the list.

## Tests

The tests follow the developer-testing rules and are tagged with `TestTypes`.

| Unit                       | Type                   | Scenarios                                                                                                                                                                                                                                                                                |
| -------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TelemetryStore.freshLive` | unit                   | No frame gives `null`; a frame 2,000 ms old is returned; a frame 2,001 ms old gives `null`                                                                                                                                                                                               |
| `FuelModelEngine`          | unit                   | Each field's known and unknown cases from the table; each summary message and their order; no fuel reading; `reset()` returns `fuelRemaining` to `null`; observer mode's `null`s; unchanged messages when everything is known                                                            |
| `SessionProcessor`         | unit / orchestration   | Hero fields pass `null` through; live-only hero fields are `null` without a live frame; envelopes for car, session and gap events; pit times and `estimatedPitDuration` with `sessionTime` unknown; pit window stays closed while `fuelDeficit` is `null` and opens once it is at most 0 |
| `LiveProcessor`            | unit                   | `hero:incident` envelope with and without lap and position                                                                                                                                                                                                                               |
| `SessionEventProcessor`    | external orchestration | The session-end envelope is all `null`                                                                                                                                                                                                                                                   |
| `AnalysisPipeline`         | orchestration          | `SessionProcessor` receives the fresh live frame, or `null` when it is stale; lap events carry `lapDistPct: null`                                                                                                                                                                        |
| `FuelGauge`                | unit (jsdom)           | "—" for `null` values; no deficit line when it is unknown; the normal readout when everything is known                                                                                                                                                                                   |

Gates: in `apps/server`, `npm run typecheck && npm run lint && npm test`; the root `npm run typecheck`; the `packages/ui` and `apps/hub-server` tests; and `npx tsx scripts/pipeline-parity.mts --redis redis://localhost:6379/15` reporting all scenarios match.

## Docs

- `apps/server/AGENTS.md`, "Analysis pipeline": a short note that the server deliberately differs from the hub on unknown values, pointing here.
- `Docs/plans/pipeline-flagged-bugs.md`: tick #1, and mark the two fuel entries in "Other flagged items" as fixed by this change.

## Delivery

One branch from `replace-hono-preact`, with three commits, each of which passes the gates:

1. Types in `packages/types`, plus what every workspace needs to compile against them: the hub and `packages/ui` narrowing, and the server's pit-window guard.
2. Server producers, `freshLive`, the fuel model and the pit-window guard, with tests.
3. The parity script's list and the doc updates.
