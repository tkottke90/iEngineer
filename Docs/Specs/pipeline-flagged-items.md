# Design: the open pipeline flagged items

**Status:** Implemented 2026-12-14 on `fix/flagged-items`.
**Origin:** the ten open rows of "Other flagged items" in `Docs/plans/pipeline-flagged-bugs.md`, rechecked against `replace-hono-preact` on 2026-12-14.
**Scope:** `apps/server`, plus one additive change (contract v1.4) to the session event across the Redis contract (the Tauri client, `packages/types`, `packages/ui`, the simulator) for tire compound names. The hub is left alone, as with the earlier fixes.

## Intent

The pipeline port carried over thirteen minor items besides the seven main bugs. Three were fixed along the way; this spec settles the other ten: eight fixed, one closed as intended behaviour (made explicit), and one removed as unreachable.

| Area              | Item                                                         | Resolution                                                                                   |
| ----------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Strategy and fuel | `session_change` is never set                                | Unreachable: removed from the server's exclusion sets                                        |
| Strategy and fuel | `fuelAtLapStart` is tracked but never used                   | Deleted                                                                                      |
| Strategy and fuel | The fuel-critical laps figure can be one too high            | Intended (a shortfall rounds up); made explicit and pinned by tests                          |
| Cars              | Incidents may be counted twice                               | Team-mate incidents come from the running total `team - mine`, held for 1 s                  |
| Field race state  | The tire compound is stored as a numeric string              | Names from the session YAML's `DriverTires`, carried in the session event; null when unknown |
| Field race state  | An incident with no session goes to a ring with an empty key | Not published without a session                                                              |
| Persistence       | The boundary queue limit is not configurable                 | `persistence.boundaryMax`                                                                    |
| Persistence       | SQLSTATE `42P01` drops the batch                             | `42P01` and `42703` are retried                                                              |
| Persistence       | The first retention run is an hour after start               | It runs at start, then hourly                                                                |
| Persistence       | The `session_start` upsert ignores identity corrections      | Identity columns coalesce; `started_at` keeps the earliest                                   |

Server paths are relative to `apps/server/src/`.

## Strategy and fuel

### `session_change`: unreachable, removed

A session change reaches the strategy engine as `startSession()` or `endSession()` from `AnalysisPipeline.applyTransition`. Both call `reset()`, and the open lap is discarded, never recorded. No recorded lap can span a session change, so nothing could ever carry the exclusion.

- Remove `'session_change'` from `FUEL_EXCLUSIONS` and `PACE_EXCLUSIONS` in `entities/strategy-engine.ts`.
- The member stays in the shared `LapExclusion` union (`packages/types/src/analysis.ts`) because the hub's engine still lists it. It goes when the hub is deleted.
- Test: a `SessionNum` change mid-lap records no lap.

### `fuelAtLapStart`: deleted

Remove the field and its three assignments from `entities/fuel-model.ts`. Behaviour is unchanged; the existing fuel-model tests cover it.

### Fuel-critical laps: intended, made explicit

In a lap-based race the summary's buffer is `Math.floor(-fuelDeficit / burnRatePerLap)`. For a shortfall that is the negative floor, so its magnitude rounds **up**: 2.3 laps short reads "3-lap buffer needed", and exactly 2.0 laps reads 2. Rounding a shortfall up is the safe direction, so this is not a bug.

- Compute the critical case as `Math.ceil(fuelDeficit / burnRatePerLap)`, which gives the same number and says what it means. The surplus case keeps `Math.floor`.
- Tests: a 2.3-lap shortfall gives "3-lap buffer needed"; a 2.0-lap shortfall gives 2; a 2.7-lap surplus gives a 2-lap buffer.

## Incidents: a running total, held

`entities/incidents.ts`'s `IncidentTracker.onLive` recorded the player's own rise (`myDelta`) as theirs, and the rest of the team counter's rise (`teamDelta - myDelta`) as the car's occupant's, frame by frame. Within one frame nothing is counted twice. When the two counters rise on different frames, though, the per-frame difference records one incident twice, in either order:

- the team counter first: its rise is recorded as a team-mate's, then the player's own rise a frame later;
- the player's counter first: its rise is recorded as the player's, then the team counter's rise a frame later as a team-mate's.

(The design first proposed holding the per-frame team-only rise; a test showed that still double counts the second order, so the fix works on totals instead.)

The fix:

- The player's own records are unchanged: each rise of the player's counter is recorded at once.
- The team-mates' share is the running total `team - mine` since a baseline frame (the first frame with both counters). The share above what has already been recorded is held for `TEAM_HOLD_MS = 1_000` from the frame where it first appeared, with that frame's `ts`, lap, car and occupant. If the share falls back to what was recorded within the hold (the player's counter caught up), nothing is written.
- When a frame arrives at least 1 s later, the share still above the recorded amount is written as the team-mates' incident.
- A counter going down (a reset) starts a new baseline; nothing is counted across it.
- `flush()` writes a held share. `CarTracker.end()` calls it, so nothing is lost at the session end.

Tests (`[unit]` on `IncidentTracker`, plus one on `CarTracker.end`):

- the team counter first, then the player's within 1 s: one record, the player's;
- the player's counter first, then the team's: one record, the player's;
- both on the same frame: one record, the player's;
- a team-mate's own incident: held, then written after 1 s with the first frame's `ts` and occupant, and never written twice;
- a share split from the player's on the same frame: the player's at once, the team-mates' after the hold;
- after a counter reset, a team-mate's incident counts from the new baseline;
- `flush` writes a held share, and nothing when none is held; `CarTracker.end()` writes a held share.

## Field race state

### Tire compound names

iRacing sends `CarIdxTireCompound` as an index. The names are only in the session YAML (`DriverInfo.DriverTires`, e.g. `- TireIndex: 0  TireCompoundType: "Hard"`, seen in a real session dump), which the client does not publish. Today the server stores the index as a string (`"0"`) and starts from `'Unknown'`, against the rule that unknown is null.

**Tauri client** (`apps/tauri-client/src-tauri/src/`), following `camera_groups`:

- `iracing/types.rs`: a new `TireCompound { index: u32, name: String }`; `SessionInfo` gains `tire_compounds: Vec<TireCompound>`.
- `iracing/session_yaml.rs`: parse `DriverInfo.DriverTires[]` into `{ index: TireIndex, name: TireCompoundType }`. An entry without a valid `TireIndex` or with an empty name is skipped; a missing list is empty.
- `contracts/events.rs`: `SessionEventPayload` gains `tire_compounds: Option<Vec<TireCompound>>` (`#[ts(optional)]`, skipped when `None`). An active session carries it; an inactive one omits it, like the other detail fields.
- Run `npm run types:generate` and commit `packages/types/src/generated/` (`TireCompound.ts` and `SessionEventPayload.ts`).

**Server:**

- A pure helper `compoundName(index, info)` (`utils/tire-compound.utils.ts`) returns the name for an index from `info.tire_compounds`. It is `null` when the index is null or negative, the list is absent (an older client), or the index is not in it.
- `entities/tire-model.ts`: `compound` becomes `string | null`, starting and resetting to `null`; `onPitStop(name: string | null)`.
- `entities/session-processor.ts`: the session processor gets the last session event (as the pipeline already provides it for the tank capacity). On the hero's pit stop it passes `compoundName(frame.carIdxTireCompound[playerCarIdx], info)` to the tire model. On every session frame it sets the hero's `tireCompound` in the race state from the same lookup; today that field starts as `'Unknown'` and is never set.

**Types and consumers:**

- `TireModel.compound` and the hero's `tireCompound` (`packages/types/src/race-state.ts`) become `string | null`. The hub still compiles: it only assigns strings.
- `packages/ui`'s `TireStatus` shows `—` for `null`.

**Contract:** `Docs/Specs/contracts/redis-streams.md` adds `tire_compounds` to the session event example and field list as a v1.4 additive field (v1.3 was already `client_id`). Consumers must tolerate its absence.

**Simulator:** `scripts/simulate-session.mjs` sends `tire_compounds` (`Hard` at index 0, `Wet` at index 1) and keeps the player's `CarIdxTireCompound` at 0, so a simulated session shows names end to end.

Tests:

- Rust: the YAML parses `DriverTires`; entries without an index are skipped; a missing list is empty; an active payload round-trips with `tire_compounds`; an inactive one omits it.
- `compoundName` (`[unit]`): a known index; an unknown index; a negative index; no list.
- The tire model and session processor (`[orchestration]`): a pit stop records the mapped name; the hero's `tireCompound` follows the frame; with no list it stays `null`.

### No incident event without a session

`entities/live-processor.ts` publishes `hero:incident` under `race.getSnapshot().session?.sessionId ?? ''`. Without a session it no longer publishes; the in-process `eventCallback` still fires.

Tests: no publish without a session; a publish under the session id with one.

## Persistence

### `persistence.boundaryMax`

`PipelineConfigSchema`'s `persistence` object (`types/config.ts`) gains `boundaryMax: z.number().int().positive().default(2_000)`, beside `queueMax` (the sample limit), and the section default includes it. `Persistence` passes it to `PersistenceQueue` as `maxBoundary`. The default behaviour is unchanged.

Tests: the schema default; the configured value reaches the queue.

### Missing table or column: retried

`isDataError` in `entities/persistence-queue.ts` treats every SQLSTATE in classes `22`, `23` and `42` as bad data, and the batch is dropped. `42P01` (undefined table) and `42703` (undefined column) mean the schema is not migrated yet; the records are fine. They become retryable: the batch is requeued like an outage, within the existing queue bounds. Every other class-`42` code (a syntax error, a missing privilege) still drops, since retrying cannot fix it.

Tests: `42P01` and `42703` requeue; `42601`, `22P02` and `23505` drop.

### Retention at start

`Persistence.start()` (`entities/persistence.ts`) runs `applyRetention` once immediately (not awaited, logged as now), then keeps the hourly interval. With the database down, the first run fails and logs, and the hourly run tries again.

Tests (fake timers): one run at start and one an hour later; a failed first run does not stop the interval.

### The `session_start` upsert

`utils/pg-writer.utils.ts`'s session insert overwrites `track_name`, `car_name` and `session_type` on conflict, even with `null`, and never updates the identity columns. The new conflict rule:

| Column                                                                                  | On conflict                                                                                    |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `sub_session_id`, `session_id`, `session_num`, `track_name`, `car_name`, `session_type` | `COALESCE(EXCLUDED.x, sessions.x)`: a later known value wins, a `null` never wipes a known one |
| `started_at`                                                                            | `LEAST(sessions.started_at, EXCLUDED.started_at)`: a resumed session keeps its first start     |
| `ended_at`                                                                              | `NULL`, as now                                                                                 |

Tests: the statement's conflict clause, with a stubbed client; and in `test/integration/persistence.test.ts` (gated on a `_test` database), a second `session_start` fills a missing `session_id`, keeps `started_at`, and does not wipe `track_name`.

## Parity

`scripts/pipeline-parity.mts` must still show the server and hub agree. Where a fix changes the server's output on purpose, `blankKnownDivergences` blanks exactly those fields, as for the earlier fixes:

- the tire model's `compound` and the hero's `tireCompound`;
- a `hero:incident` published without a session, if a scenario produces one;
- team-mate incident records, if a scenario's timing makes the hold change them.

Both built-in scenarios must match.

## Gates

- `apps/server`: `npx tsc --noEmit`, `npm test`, `npm run lint`.
- Repo root: `npm run build && npm run typecheck && npm run lint` (covers `packages/types`, `packages/ui` and the hub).
- `npm run types:generate` with no drift once committed.
- Rust: `cargo check --lib --target x86_64-pc-windows-gnu` and `cargo test --lib -- --test-threads=1`; Redis-backed tests against DB 15, or reported as skipped.
- `npx tsx scripts/pipeline-parity.mts`: both scenarios match.

**Smoke test** with the isolated config (Redis DB 15, a database that does not exist, port 3999) and `npm run sim -- --laps 3 --pit-lap 2`:

- the race state shows the hero's `tireCompound` as `Hard`;
- the tire model shows the mapped name after the pit stop;
- the server starts and stops cleanly.

**Verification limit:** names from real iRacing need a Windows build and a live session or an `.ibt` replay. The simulator covers the server path.

## Docs

- `Docs/Specs/contracts/redis-streams.md`: `tire_compounds` (v1.4), in commit 3 with the change it describes.
- `Docs/plans/pipeline-flagged-bugs.md`: tick each item with this spec and its commit; the fuel-critical item closed as "rounds up on purpose", `session_change` as "unreachable; removed from the server's sets"; update the status line.
- `apps/server/AGENTS.md`: `persistence.boundaryMax`, if the persistence settings are listed there.

## Delivery

Branch `fix/flagged-items` from `replace-hono-preact`, five commits, each passing the gates:

1. Persistence: `boundaryMax`, retrying `42P01`/`42703`, retention at start, the `session_start` upsert.
2. Strategy and fuel, and incidents: `session_change`, `fuelAtLapStart`, the explicit rounding, the incident hold.
3. Tire compound names: Rust, generated types, server, `packages/ui`, the simulator, the parity blanks, the contract.
4. No incident event without a session.
5. Docs.
