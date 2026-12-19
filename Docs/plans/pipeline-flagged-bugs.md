# Suspected bugs carried over in the pipeline port

**Status:** all seven listed bugs fixed in `apps/server` on 2026-12-13, and merged into `replace-hono-preact`. The hub still has every one of them. All thirteen "Other flagged items" are settled: three were fixed along the way, and the other ten on 2026-12-14 by `Docs/Specs/pipeline-flagged-items.md` (eight fixed, one closed as intended, one removed as unreachable). The bugs were found while porting the hub's analysis pipeline to `apps/server` (commit `99df37b`, plan in `server-analysis-pipeline.md`).

The port copies the hub's code as it is, so `scripts/pipeline-parity.mts` can show that both pipelines produce identical output. The agents doing the port reported suspected bugs in the hub code; all of them were carried over unfixed. This document lists the seven that matter most, with the evidence for each, followed by the rest in brief.

**How they were fixed:** each fix landed in `apps/server` only, with a spec and tests that fail before the fix. The hub was left alone because it is being replaced. Where a fix makes the server's output differ from the hub's on purpose, `blankKnownDivergences` in the parity script blanks or drops exactly those fields. Every other output must still match, and both built-in scenarios do. An open item fixed later should follow the same pattern.

| #           | Spec                                           | Fix commit                                 |
| ----------- | ---------------------------------------------- | ------------------------------------------ |
| 1           | `Docs/Specs/unknown-is-null.md`                | `f1d72c6`, `f4505f8`                       |
| 2, 3        | `Docs/Specs/gap-model-battles.md`              | `b3c045a`                                  |
| 4           | `Docs/Specs/unknown-is-null.md`, "Car samples" | `666f8ce`                                  |
| 5           | `Docs/Specs/persistence-shutdown-drain.md`     | `5d3c30e`                                  |
| 6           | `Docs/Specs/pit-stop-lap.md`                   | `3c86d81`                                  |
| 7           | `Docs/Specs/session-identity-checkpoint.md`    | `af65a4f`                                  |
| Other items | `Docs/Specs/pipeline-flagged-items.md`         | `491141d`, `2bfadec`, `79dd3bd`, `2db4d55` |

Server paths are relative to `apps/server/src/entities/`, hub paths to `apps/hub-server/src/`.

## Summary

| Done | #   | Bug                                                                        | Effect                                                                          | Severity |
| ---- | --- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------- |
| [x]  | 1   | Unknown hero values are stored as 0                                        | Missing fuel, speed or temperature looks like a real reading                    | High     |
| [x]  | 2   | Battles are never removed from `activeBattles`                             | The battle list fills with pairs that stopped racing each other                 | High     |
| [x]  | 3   | `gap:pulling_away` fires when the gap is closing, and fires on every frame | The event means the opposite of its name and repeats at 15 Hz                   | High     |
| [x]  | 4   | Car samples keep the last live position after live frames stop             | The stored track position of every car freezes while the live stream is stopped | Medium   |
| [x]  | 5   | Shutdown flushes one batch (500 records at most)                           | Records still queued at shutdown are lost                                       | Medium   |
| [x]  | 6   | A pit stop with no lap counter is recorded on lap 0                        | A pit stop is stored on lap 0 when the lap counter is missing                   | Low      |
| [x]  | 7   | A session checkpoint without `savedAt` never goes stale                    | A malformed checkpoint resumes an old session                                   | Low      |

## 1. Unknown hero values are stored as 0

**Fixed** in `apps/server` (not the hub) by `Docs/Specs/unknown-is-null.md`, together with the race-event envelope and the fuel model.

**Where:** `session-processor.ts:250-262` (hub: `pipeline/session-processor.ts`), and `live-processor.ts:54-55` for the hero's lap number and lap distance.

`setHeroState` fills every hero field with `?? 0`: fuel level, fuel use, brake, throttle, accelerations, speed, gear, water and oil temperatures, incident count, delta to best lap and current lap time. A field the frame does not carry, or a missing live frame, becomes 0.

**Effect:** the race-state snapshot (`<prefix>:race-state:*` in Redis and `/api/v1/race-state`) cannot tell "no data" from a real zero. A dashboard or overlay shows an empty tank, a stopped car or a 0 °C engine when the reading is simply absent. It breaks the project rule that no data is `null`, never 0, which `.ibt` replay relies on: a variable the file cannot supply is left out, and this turns it back into 0.

**Fix:** make the fields nullable in `HeroState` (`packages/types`) and pass `null` through. Check what reads the snapshot first, since some consumers may do arithmetic on these fields.

## 2. Battles are never removed from `activeBattles`

**Fixed** in `apps/server` (not the hub) by `Docs/Specs/gap-model-battles.md`, which also stops phantom cars at position 0 being paired.

**Where:** `gap-model.ts:54-170` and `getEntries()` at line 186 (hub: `models/gap-model.ts`); read at `session-processor.ts:274-277`.

`GapModelEngine.update` updates only the pairs that are next to each other in position order on this frame. A pair stays in `pairs` until `reset()`, which runs only at a session change. `activeBattles` is built from `getEntries()`, which returns every pair ever seen.

**Effect:** when two cars stop being next to each other (a pass, a pit stop, a third car between them), their pair keeps its last status. A pair last marked `battle` or `closing` stays in `activeBattles` for the rest of the session, so the list grows. If the cars become neighbours again later, `prevGap` is the gap from that earlier frame. The first closing rate is then wrong, which can fire spurious `gap:*` events.

**Fix:** drop pairs that were not updated on this frame (or mark them `resolved`), and build `activeBattles` from the current pairs only.

## 3. `gap:pulling_away` fires when the gap is closing

**Fixed** in `apps/server` (not the hub) by `Docs/Specs/gap-model-battles.md`: the rate is in s/lap over a time window, and the event fires once per episode while the gap grows.

**Where:** `gap-model.ts:67` and `128-145` (hub: `models/gap-model.ts`).

`closingRate = prevGap - gapSeconds` is positive when the gap shrinks (its own comment says so). The event fires when `closingRate > PULLING_AWAY_RATE`, so it fires when the trailing car is catching up, not when the leader pulls away. There are two further faults:

- `fastClosingTicks` is not reset after the event, so once the count reaches 2 the event fires on every following session frame while the condition holds.
- The comment gives the threshold as 0.3 s per lap, but `closingRate` is the change between two session frames (15 Hz). 0.3 s in 1/15 s is far beyond real racing, so the event mostly fires on discontinuities in the gap, such as a car pitting or a lapped car.

**Effect:** consumers of race events get an event whose meaning is inverted, fired mostly on glitches, and repeated at 15 Hz when it does fire.

**Fix:** decide what the event should mean (a gap growing by more than X s per lap), compute the rate per lap or over a time window, test the sign, and fire once per episode.

## 4. Car samples keep the last live position after live frames stop

**Fixed** in `apps/server` (not the hub) by the "Car samples" section of `Docs/Specs/unknown-is-null.md`: `CarTracker` takes `TelemetryStore.freshLive`'s frame, or `null`.

**Where:** `car-tracker.ts:253-269` (hub: `cars/car-tracker.ts`); the frame comes from `analysis-pipeline.ts:148`.

`CarTracker.onSession` is passed `t.live`, the latest live frame in the store, however old. It uses the age of that frame to set `inCar` (`MAX_LIVE_AGE_MS`, 2 s), but each `car_sample` still takes `lapDistPct` and `trackSurface` from it unconditionally.

**Effect:** while the live stream is stopped and session frames keep coming, every car's `car_samples` row then repeats the track position and surface from the last live frame, while lap, position and gap keep updating from the session stream. Track-position history looks plausible but is wrong for that whole period.

**Correction:** this entry first said live frames stop when the player leaves the car. Under the publish scopes in `Docs/Specs/contracts/redis-streams.md` they don't: the real client keeps sending `IsOnTrack` and the field-scoped `CarIdx*` arrays while the player is out of the car. The freeze needs the live stream itself to stop: an outage, a stalled live consumer, or the simulator's `--player-out-lap`.

**Fix:** use `null` for the live-only fields when the live frame is older than `MAX_LIVE_AGE_MS`.

## 5. Shutdown flushes one batch (500 records at most)

**Fixed** in `apps/server` (not the hub) by `Docs/Specs/persistence-shutdown-drain.md`: `stop()` drains within `shutdownDrainMs` and logs what was left.

**Where:** `persistence-queue.ts:85-89` and `91-125` (hub: `persistence/queue.ts`); called from `persistence.ts:118`.

`stop()` clears the timer and calls `flush()` once. A flush writes at most `batchSize` (500) records. There are two further cases:

- If a timer flush is still running, `flush()` returns at once and writes nothing.
- If the write fails, the batch is put back in the queue and then dropped when `persistence.stop()` ends the pool.

**Effect:** whatever exceeds one batch at shutdown is lost silently. A queue backed up by a database outage holds up to 10,000 records, so a restart then can lose the session's laps and pit stops. Laps and pit stops are flushed first, but samples are lost too.

**Fix:** have `stop()` wait for any running flush, then flush until the queue is empty or a flush fails, within a deadline. Log how many records were left.

## 6. A pit stop with no lap counter is recorded on lap 0

**Fixed** in `apps/server` (not the hub) by `Docs/Specs/pit-stop-lap.md`: the lap comes from the live frame, else the session frame's player counter, else the last counter seen; with none, `CarTracker`'s copy is kept.

**Where:** `strategy-engine.ts:208` (hub: `analysis/strategy-engine.ts`).

When the player enters the pits, the stop's lap is `frame.lapCompleted ?? 0`. A frame without `LapCompleted` stores the stop on lap 0.

**Effect:** a pit stop row in PostgreSQL on lap 0, indistinguishable from a real stop on lap 0. It skews stint and fuel analysis that groups by lap. It is rare with live iRacing, but more likely with replays and partial streams. It also breaks the pipeline's merge of the player's two pit-stop writers, which matches on the lap: `CarTracker`'s copy carries the real lap, so both are written and the player gets two rows for one stop.

**Fix:** record `null` and make `pit_stops.lap` nullable, or take the lap from the last known value.

## 7. A session checkpoint without `savedAt` never goes stale

**Fixed** in `apps/server` (not the hub) by `Docs/Specs/session-identity-checkpoint.md`: the identity is validated with a zod schema, and one from more than 5 minutes in the future is rejected as well as one over a day old.

**Where:** `checkpoint-store.ts:47-53` (hub: `cars/checkpoint.ts`).

`loadIdentity` rejects a checkpoint older than 24 hours with `now - id.savedAt > MAX_AGE_MS`. When `savedAt` is missing, the subtraction is `NaN`, the comparison is false and the checkpoint is accepted, whatever its age.

**Effect:** the server always writes `savedAt`, so this needs a checkpoint written by hand, by an older format or by another tool. Such a checkpoint makes `recover()` resume that session's key at every start. It is low risk, but cheap to fix.

**Fix:** require `typeof id.savedAt === 'number'` alongside the existing checks.

## Other flagged items

Reported by the agents and carried over, but not judged as important. All thirteen are settled: three were fixed along the way, and the other ten by `Docs/Specs/pipeline-flagged-items.md` on 2026-12-14. "Resolution" says what was done.

| Done | Area              | Item                                                                                                     | Resolution                                                                                                                                                                                                                                                                       |
| ---- | ----------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [x]  | Cars              | Incidents may be counted twice (`incidents.ts`)                                                          | Fixed (`2bfadec`). Confirmed in tests: the per-frame difference double counted whenever the two counters rose on different frames, in either order. Team-mate incidents now come from the running total `team - mine`, held for 1 s, and a held share is written at session end. |
| [x]  | Strategy and fuel | `session_change` is never set                                                                            | Removed as unreachable (`2bfadec`): a session change resets the engine and discards the open lap, so no recorded lap can carry it. It is gone from the server's exclusion sets; the shared `LapExclusion` type keeps it until the hub goes.                                      |
| [x]  | Strategy and fuel | `FuelModelEngine` reports unknown values as 0                                                            | Fixed in `apps/server` with item 1 (`Docs/Specs/unknown-is-null.md`).                                                                                                                                                                                                            |
| [x]  | Strategy and fuel | Strategy says "Fuel tight" when the race length is unknown                                               | Fixed in `apps/server` with item 1.                                                                                                                                                                                                                                              |
| [x]  | Strategy and fuel | `fuelAtLapStart` is tracked but never used                                                               | Deleted (`2bfadec`).                                                                                                                                                                                                                                                             |
| [x]  | Strategy and fuel | The laps figure in the fuel-critical summary can be one too high                                         | Closed as intended (`2bfadec`): a part-lap shortfall rounds up (2.3 laps short reads 3), the safe direction. Now written as `Math.ceil` and pinned by tests.                                                                                                                     |
| [x]  | Field race state  | The tire compound is stored as a numeric string                                                          | Fixed (`79dd3bd`): the client publishes `DriverInfo.DriverTires` as `tire_compounds` (contract v1.4), and the server names each car's compound from it; unknown is `null`.                                                                                                       |
| [x]  | Field race state  | An incident that arrives with no session goes to an event ring with an empty session key                 | Fixed (`2db4d55`): not published without a session; the in-process callback still fires.                                                                                                                                                                                         |
| [x]  | Field race state  | A lap-time estimate of 0 makes every pair count as lapped in the gap model                               | Fixed in `apps/server` with items 2 and 3: the gap model uses the pair's own lap times.                                                                                                                                                                                          |
| [x]  | Persistence       | The boundary queue's 2,000-record limit is not configurable                                              | Fixed (`491141d`): `pipeline.persistence.boundaryMax`, 2,000 by default.                                                                                                                                                                                                         |
| [x]  | Persistence       | SQLSTATE `42P01` (missing table) is treated as a data error, so the batch is dropped rather than retried | Fixed (`491141d`): `42P01` and `42703` requeue the batch; other class-`42` codes still drop it.                                                                                                                                                                                  |
| [x]  | Persistence       | The first retention run is an hour after start, not at start                                             | Fixed (`491141d`): it runs at start, then hourly.                                                                                                                                                                                                                                |
| [x]  | Persistence       | The `session_start` upsert keeps the identity fields from the first write and ignores later corrections  | Fixed (`491141d`): identity and descriptive columns take a later known value and are never wiped by `null`; `started_at` keeps the earliest.                                                                                                                                     |
