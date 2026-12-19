# Design: Live Session Charts (the hub's session explorer, on the Data Explorer)

**Status:** Implemented 2026-12-18 (see Results).
**Scope:**

- `apps/server`: the explore query's new picks, axes, fields and layers; live mode (a signal from the persistence queue, a shared result cache); removing the session explorer backend.
- `apps/frontend`: the pipeline bar's new controls, the live state, the line chart's layers, and the "Live race" examples.
- `packages/types`: `ExploreQuery` and `ExploreResult` additions, and the metric translation.

**Builds on:**

- `Docs/Notes/data-explorer.notes.md`, "Data Explorer - Live Session Charts": the decision to build on the Data Explorer;
- `Docs/Specs/data-explorer-view.md` and `contracts/explore-api.md`: the query, the builder and the result views;
- `Docs/Specs/session-explorer.md` and `contracts/explorer-feed.md`: the hub charts this replaces, and their rules (the fractional-lap axis, gaps to neighbours, stint ownership, lap flags);
- `Docs/Specs/data-retention.md`: the rolled-up 0.1-lap points and per-lap stats;
- `Docs/Specs/metric-builder.md`: saving a query as a metric;
- `Docs/Specs/live-views.md`: rooms per session and membership from memory.

**Part of:** Data Explorer, priority 5. It also delivers two later specs of the Data Explorer View: live mode and the lap-distance axis. Priority 8 (Race Control's Insights Drawer) builds on it.

## Intent

The hub's session explorer showed a race as it unfolded: gaps to the cars around you every tenth of a lap, stints laid over each other, pit stops and driver changes on the chart, a driver's average over their lap times, all updating on their own. The frontend has none of it. Instead of porting that page, the Data Explorer gains what those charts need, so each of them is an ordinary explore query that a user can run, change and keep watching.

## Non-goals

- The session-time axis over samples, the text notation, and `race_events` / `car_incidents` as sources (later View specs).
- General layers: a second arbitrary query on one chart. Layers are fixed markers and a reference from the same query.
- Saving the new axes as metrics.
- The Insights Drawer in Race Control (priority 8).
- Keeping the session explorer's snapshot as a fast path. If load ever calls for it, it comes back behind the explore API.

## Decisions

- **Build on the Data Explorer.** The hub charts become examples, not a page.
- **One spec:** picks, both axes, the gap fields, layers, flags and live mode together, so every hub chart works when it ships.
- **Every query on the live session updates live.** There is no Live switch; the hub charts are just queries.
- **Car picks are a list plus relative picks.** A relative pick (`ahead`) is the car ahead **now**, worked out on every run, and that car's whole history is drawn. The point-in-time gap is the `gap_ahead` field.
- **Layers are toggles and a same-query reference.** No second query to build.
- **The hub charts are examples**, in a "Live race" group of the Examples menu.
- **Approach A: signal and refetch, with a shared result cache.**
  - Rejected: server-side subscriptions (B). The server would keep every socket's query for little gain at homelab scale.
  - Rejected: answering from the snapshot (C). It is a second implementation of the same rules.
- **The session explorer backend is removed** once nothing reads it.

## 1. Query model additions

All in `ExploreQuery` (`packages/types/src/explore.ts`), checked against the server's whitelist (`explore-whitelist.utils.ts`) and validation.

### Car picks

`filter.cars` replaces `filter.carIdx`: a list of up to 12 picks. A pick is one of:

- **a car index**, e.g. `7`;
- **a relative pick**: `player` (your car), `ahead`, `behind`, `leader` or `classLeader`. These are the overlay alias names (`CAR_ALIASES`, without `camera`).

**Resolving relative picks.** The server resolves them on every run, in each session the query covers:

- **The live session:** from current standings, relative to the caller's car (their binding's car, else their live view's). This is the rule of `?target=mine` (`metrics-api.md`).
- **A finished session:** from that session's last sampling tick.
- **No match:** a pick that matches no car (no car of your own; no car ahead because you lead) is listed in the result's `unresolved` with a reason, never an error.

Picks name cars, so a line can come from two picks: `player` and `leader` while you lead. It is drawn once, with both labels.

**Lines.** A line from a relative pick is labelled with both: "Car ahead · #23 Apex Racing".

**Several sessions.** Specific cars are allowed only when the query covers one session, because car 7 is not the same car in another race. Relative picks work across sessions.

### Axes

`ExploreAxis` gains two values:

| Axis          | Sources                            | x                                                                                                                                                                                                                                                                                                                     |
| ------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lapInStint`  | `laps`                             | the lap number minus the stint's `start_lap`. A stint owns the laps completed after it opened, up to the start of the next, so the in lap belongs to the stint it ends (`contracts/explorer-feed.md`). With `groupBy: ['stint']` each stint is a line from lap 1.                                                     |
| `lapDistance` | `car_samples`, `telemetry_samples` | laps completed plus the fraction of the lap, in tenths: a sample is in the bucket `(lap, floor(lap_dist_pct * 10))` at x = `lap + tenth / 10`. This is the grouping of the rollup's per-tenth stats (`STATS_GROUP` in `utils/sample-rollup.utils.ts`). A sample without a lap or a distance has no x and is left out. |

**Buckets on `lapDistance`.**

- Points are the 0.1-lap buckets above. The width grows in 0.1-lap steps until each line has at most `maxPoints`.
- The query's aggregation applies within a bucket, e.g. `avg` for a gap, `max` for the worst position.
- A bucket's x is its start.
- **The wrap frame.** A sample taken on the frame where the lap counter and the distance wrap separately can land in the neighbouring lap's bucket. The stats group it the same way, so raw and rolled-up sessions agree. The session explorer's `fractionalX` correction is not applied.

**Rolled-up sessions** read stored data:

- **Stats fields.** Fields with per-tenth stats (every existing `car_samples` and `telemetry_samples` field) read `car_sample_stats` / `telemetry_sample_stats` per `(lap, sub)`. They are merged with `rollupAggregate`, as the lap axis does today. The result is exactly the same as before the rollup for every aggregation the rollup supports.
- **The gap fields** read `car_sample_buckets` (below).

`rolling` and `cumulative` apply to both new axes as to the others.

### Gap fields

`car_samples` gains four fields, added to the shared metric whitelist (`metrics-whitelist.utils.ts`) so metrics and overlays can use them too:

| Field                                 | Value                                                               |
| ------------------------------------- | ------------------------------------------------------------------- |
| `gap_ahead`, `gap_behind`             | the gap to the car one overall position ahead or behind, in seconds |
| `class_gap_ahead`, `class_gap_behind` | the same within the car's class, by `class_position`                |

**The rule.** It is the session explorer's (`computeIntervals`):

- Within one sampling tick (all cars share its `ts`), the gap is the car's `gap_to_leader` minus that of its neighbour.
- A negative difference is clamped to 0.
- A missing gap or neighbour is null.

The class comes from `session_cars`. These are field data.

**Rolled-up sessions.** The per-tenth stats do not hold these gaps, but `car_sample_buckets` does: one point per car per 0.1-lap bucket, holding the mean of the raw gaps in that bucket.

- **On `lapDistance` at 0.1-lap width:** a bucket's value is that stored mean. It is exact for `avg`; `min` and `max` give the mean too.
- **Elsewhere** (wider buckets, the lap axis, a single value): the query aggregates the stored means. This differs slightly from aggregating raw samples.

`metrics-api.md` states both rules.

### Lap flags

**Where flags appear.** A `laps` series in which each point is one lap of one car carries `flags` on its points: `in_lap`, `out_lap` (from `laps.exclusions`) and `invalid` (not `valid_for_pace`). That means:

- grouped by car, driver or stint, or with car picks;
- no `rolling`;
- no `cumulative`.

**Display.** Flags are a display choice, not a filter:

- the query returns all laps;
- the page hides or hollows them (§4);
- the `validForPace` filter still removes them entirely, as today.

### Layers

**Markers.** `markers?: ('pits' | 'stints' | 'drivers')[]`.

Where they are offered:

- on series with the `lap` or `lapDistance` axis;
- only when the lines belong to cars (grouped by car or driver, or with car picks).

They are refused on `lapInStint`, where each line is already a stint.

| Kind      | From                                                 | Placed at                                                              | Label              |
| --------- | ---------------------------------------------------- | ---------------------------------------------------------------------- | ------------------ |
| `pits`    | `pit_stops`                                          | the stop's lap; on `lapDistance`, the car's x at `entered_at`          | `Pit · 34.2 s`     |
| `stints`  | `stints`                                             | `start_lap`; on `lapDistance`, the car's x at `started_at`             | `Stint 3`          |
| `drivers` | `car_occupancy` (a new occupant, `mid_stint` or not) | the car's x at `started_at`, or the lap then completed on the lap axis | `Driver: A. Smith` |

**A marker's x by time.** The car's x at a moment is its last sample at or before that time. Without one, the marker falls back to its lap.

**Visibility.** Markers are field data. The result carries `markers: { kind, sessionKey, carIdx, x, label }[]`.

**Reference.** `reference?: { aggregation, p? }` on a series query.

How it is computed:

- it is the same query without the axis, `rolling` and `cumulative`;
- it is grouped the same way, with this aggregation;
- each series gets `reference: number | null`.

What it gives:

- **"A driver's average over their lap times":** group by driver, `avg`.
- **"Each stint's best":** `lapInStint` grouped by stint, `min`.

Null is no line, never 0. It is one extra grouped SELECT per run, compiled from the same whitelist.

### Result additions

`ExploreResultBase` gains:

- `live: boolean`;
- `versions` (the data versions it was computed at, §2);
- `unresolved: { pick, sessionKey, reason }[]`.

`ExplorePoint` gains `flags?`. `ExploreSeries` gains:

- `reference?`;
- `pick?` (the relative pick or picks behind it);
- `carIdx?`.

`ExploreSeriesResult` gains `markers?`.

## 2. Live mode

**A live result.** A result is live when its sessions include the caller's live session. An empty session list means the newest session, which is the live one while driving.

**The signal comes after the data.** Rows reach PostgreSQL through `PersistenceQueue` about 1 s after they happen. A signal from the pipeline could send browsers to read rows that are not there yet. So:

- **Reporting.** After each batch it writes, the queue reports which sessions it wrote and which kinds:
  - `laps`;
  - `stints`;
  - `pit_stops`;
  - `occupancy`;
  - `car_samples`;
  - `telemetry_samples`.
- **Versions.** Each live session keeps a version per kind, raised by those reports and held in memory.
- **The room.** The server sends `explore:changed { sessionKey, versions }` to the session's `explore` room. Signals are merged to at most one every 2 s per session (`createChangeNotifier`).
- **Joining.** A browser joins with `explore:subscribe` and leaves with `explore:unsubscribe`. Membership is checked from memory, as for the other rooms (`live-views.md`). Rooms close when the session ends.

**What the browser does on a signal.**

- **When to refetch.** It refetches (`POST /api/v1/explore` again) only when a kind its query reads has moved on:

  | The query reads                          | Kinds                                   |
  | ---------------------------------------- | --------------------------------------- |
  | the `laps` source, the `lapInStint` axis | `laps`, `stints`                        |
  | markers                                  | also `pit_stops`, `stints`, `occupancy` |
  | the sample sources                       | `car_samples` or `telemetry_samples`    |

  The `samples` kinds trigger a refetch at most every 10 s.

- **One request at a time.** A signal that arrives during a fetch triggers one more fetch after it.
- **A hidden tab** stops refetching and catches up when shown.
- **Relative picks** follow standings on each refetch, so after a pass the "Car ahead" line switches at the next refresh.

**A shared result cache** on the server (`entities/explore/`):

- **The key** is made of:
  - the normalised query;
  - the caller's car access per session;
  - the resolved picks;
  - the versions of the kinds the query reads.

  A finished session's version is fixed.

- **Lifetime.** An entry is valid until a version it read moves. The cache is capped at `explore.live.cacheEntries` (200), and the least recently used entry goes first.
- **Shared runs.** Identical requests in flight share one run.
- **Limits.** The per-user limit (`perUser`, 2) and the live statement timeout (`explore.live.timeoutMs`, 5 s; finished sessions keep `timeoutMs`) apply only to misses.

**Degraded states.**

- **A refresh fails** (timeout, database down): the browser keeps the last result, marked stale, and tries again at the next signal.
- **The session ends:** a final signal triggers one more fetch, and that result is no longer live.
- **The queue is in an outage:** it writes nothing and reports nothing, so no signals go out. Charts stay as they were, showing their age. Nothing polls the database in a loop.

## 3. Access, limits and refusals

**Access.** Session bindings apply as today (`session-bindings.md`):

- Relative picks, markers and the gap fields are field data, shown for every car in your sessions.
- Car data stays limited to your own car. Fuel for "Car ahead" is no data, with `carDataLimited`.

**Limits.** Added to the `explore` config section:

| Limit                            | Value                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| Picks per query                  | 12, within `maxLines`                                                                       |
| Points per line on `lapDistance` | `maxPoints` (1,000), by widening buckets                                                    |
| Live signal merge                | 2 s (`explore.live.signalMs`)                                                               |
| Sample-source refetch            | at most every 10 s (`explore.live.sampleRefetchMs`, sent to the browser with the catalogue) |
| Live statement timeout           | 5 s (`explore.live.timeoutMs`)                                                              |
| Cache entries                    | 200 (`explore.live.cacheEntries`)                                                           |

**Refusals.** These are `invalid`, naming the field:

- more than 12 picks, or an unknown relative pick;
- specific cars when the query covers more than one session;
- `lapDistance` on a source without samples;
- `lapInStint` on anything but `laps`;
- markers on `lapInStint`, or without per-car lines;
- `reference` on a query that is not a series.

## 4. The page

**Pipeline bar** (`pipeline-bar.tsx`, `editors.tsx`)

- **Where.**
  - The car filter becomes a multi-pick, up to 12.
  - Relative picks come first: Your car, Car ahead, Car behind, Leader, Class leader.
  - The session's cars follow, by number, team and class, from `GET /api/v1/metrics/sessions/:key/targets`. They are offered only when the query covers one session.
  - The chip reads `cars: you, ahead, #23`.
- **Axis** adds Lap in stint (the `laps` source) and Lap distance (the sample sources).
- **Layers.** A new chip after Axis, shown for series:
  - checkboxes for pit stops, stints and driver changes, where the axis allows them;
  - a reference: none, avg, min, max or percentile.

  The chip reads `pits · avg line`.

- **Show** adds "Flagged laps: hide / hollow" when the result has flags. It goes in the URL beside `view` (`flags=hollow`), not in the query, so viewers with different choices share one cached result.

**Live state**

- While the result is live, the header's run time becomes a pill: "● Live · updated 20:14:03".
  - After a failed refresh it reads "Couldn't refresh · last updated 20:14:03".
  - At phone width it reads "● Live".
- Editing a chip still waits for Run. The query on screen keeps updating until then.

**Line chart** (`results/lines-view.tsx`)

- **Markers** are ticks along the bottom of the plot in the car's line colour, with the label on hover or tap.
- **References** are dashed level lines in the line's colour.
- **Flagged points** are hidden (each breaks the line like any gap, so nothing is joined across a stop) or drawn hollow.
- **The x axis label** follows the axis: Lap, Lap in stint, or Lap (distance) with fractional ticks.
- **Unresolved picks** are named under the chart: "No car ahead: you're leading".

**Examples** (`explore-query.utils.ts`, the Examples menu). The six existing ones go in a "Comparisons" group, and a "Live race" group adds:

| Example              | Query                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| Gap to the car ahead | `car_samples.gap_ahead`, avg, cars: player, `lapDistance`, markers: pits                             |
| Position battle      | `car_samples.position`, avg, cars: player, ahead, behind, `lapDistance`, markers: pits, drivers      |
| Stints compared      | `laps.lap_time`, cars: player, group by stint, `lapInStint`, reference avg                           |
| Who's fading         | `laps.lap_time`, valid for pace, cars: player, ahead, behind, leader, group by car, `lap`, rolling 3 |
| Driver pace          | `laps.lap_time`, cars: player, group by driver, `lap`, reference avg, markers: drivers               |

Choosing one loads and runs it, as today.

## 5. Saving as a metric and the contracts

**Saving as a metric** (`packages/types/src/metric-query.ts`).

- **Dropped.** `queryToDefinition` drops car picks, as it drops `carIdx` today: in an overlay the alias picks the car. Markers, the reference and the flags choice are dropped too, and the save dialog lists them with the filters it leaves out.
- **Refused.** A query on `lapInStint` or `lapDistance` is refused, with the reason "this axis can't be used in a metric yet".
- **The gap fields** are in the metric whitelist, so a metric over them saves like any other.

**Contracts.**

- `explore-api.md`: picks, axes, layers, flags, the result additions, live mode (the room, `explore:changed`, the refetch rules, the cache), and the new refusals.
- `metrics-api.md`: the four gap fields and their rolled-up rule.
- `browser-feed.md`: the `explore` room among the live rooms.
- `explorer-feed.md`: removed (§6). `session-explorer.md` and `server-explorer-feed.md` are marked **Superseded**, pointing here.

## 6. Removing the session explorer backend

Once the explore path covers the hub charts, nothing reads the server's session explorer.

**Removed:**

- **The snapshot service:** `src/entities/explorer/` (the snapshot cache and refresher, its pool, its metric-line cache) and `src/explorer.ts`.
- **The route:** `GET /api/v1/explorer` (`handlers/explorer.ts` and its mount in `routes/v1/index.ts`).
- **The room:** the `explorer` room, `explorer:subscribe` / `explorer:unsubscribe` / `explorer:changed`.
- **Types:** `ExplorerSlice` and the other session explorer types in `packages/types/src/explorer.ts` that nothing else uses.
- **Config:** the explorer's config section, if nothing else reads it.
- **Docs:** `contracts/explorer-feed.md`, and the session explorer notes in `AGENTS.md` and `apps/server/AGENTS.md`.

**Kept:**

- **The rollup and its tables:** `car_sample_buckets`, `car_sample_stats` and `telemetry_sample_stats`.
- **What the rollup needs from the explorer:** `newSampleState`, `foldSamples`, `foldSessionSamples` and `seriesOf` (`entities/explorer/build.ts`), and `readCarClasses`, `readSampleRange` and `readSamples` (`queries.ts`). These move into `entities/retention/`, with the `ExplorerCarSeries` / `ExplorerPoint` types they produce.
- **The shared series helpers** in `utils/explorer-series.utils.ts` that remain in use (`fractionalX`, `bucketKey`, `computeIntervals`, `bucketPoints`). The gap fields' SQL is tested against `computeIntervals`.

Helpers that only the snapshot used are removed with it.

`apps/hub-server` is not touched.

## 7. Errors, testing and rollout

### Server tests (Mocha, tagged)

- **Validation** `[unit]`:
  - picks: the count, the relative names, specific cars with several sessions refused;
  - the new axes per source;
  - markers and reference rules.
- **Exact SQL** `[unit]`:
  - the `lapInStint` axis;
  - the `lapDistance` axis: buckets, the wrap correction, widening to the point limit, the rolled-up branch;
  - the four gap fields: neighbours within one tick, the class scope, the clamp, null neighbours;
  - the reference query and the marker queries.

  Existing queries and metric definitions compile to byte-identical SQL.

- **Relative picks** `[orchestration]`:
  - live standings, and a finished session's last tick;
  - leading leaves `ahead` unresolved;
  - no car of your own leaves every relative pick unresolved;
  - two picks naming one car give one line.
- **The live signal** `[orchestration]`:
  - queue reports raise per-kind versions;
  - signals are merged to 2 s;
  - only the session's room hears them;
  - a session's end sends a final signal.
- **The cache** `[orchestration]`:
  - a hit until a version the query reads moves;
  - the cap;
  - identical requests share one run;
  - the per-user limit counts misses only.
- **`queryToDefinition`** `[unit]`: picks and layers dropped; the new axes refused.

### Integration tests (disposable PostgreSQL)

- `lapDistance` and the gap fields against hand-written SQL on seeded samples.
- Before and after `SampleRollup.rollUp`: position on `lapDistance` identical for `avg`, `min` and `max`; `gap_ahead` identical for `avg` at 0.1-lap width.
- The rollup still writes the same rows after its helpers move.
- `lapInStint` lines with an in lap at the stint's end.
- Markers placed by time.
- A refetch after a queue flush sees the new rows.

### Frontend tests (Vitest)

- **The Where picker:** relative picks, and specific cars only with one session.
- **The Layers chip.**
- **The flags choice:** kept in the URL.
- **The live pill:** updated, stale, ended.
- **The refetch rules:**
  - only on kinds the query reads;
  - one request in flight;
  - paused while hidden;
  - samples at most every 10 s.
- **The chart:** markers, reference lines, hollow and hidden points, unresolved picks.
- **The "Live race" examples.**

### End to end

**Setup:** a fresh `*_test` database, a throwaway Redis, the real server, Vite and Chrome. The session has two simulated cars, with a pit stop and a driver change.

Checks:

- **Gap to the car ahead** updates without Run, and the pit marker appears after the stop.
- **Stints compared:** a new stint's line starts at lap 1.
- **Car ahead:** after a pass, its line follows the new car.
- **Two viewers of one chart** cause one query (the server log).
- **Pages:** no page errors, and no sideways scroll at 390 px.

Everything created is dropped afterwards.

### Gates

- **Server and frontend:** `tsc` and tests.
- **Types:** the `packages/types` build.
- **Lint:** the root lint.
- **Integration:** the integration suites on a disposable database.
- **After the removal:** a search finds no reference to the session explorer backend outside superseded docs.

### Rollout

No migration: the gap fields read existing columns, and the rolled-up gaps already exist in `car_sample_buckets`.

Old Data Explorer URLs with `filter.carIdx` no longer validate. The server refuses them as `invalid`, and the page shows the error, as for any invalid query.

## Results

Implemented on `feat/live-session-charts` in seven steps (`4418a4e` gap fields, `25a3d97` axes, `97c02c5` car picks, `3452214` layers and flags, `df40ccb` live results on the server, `49be44c` the page, `229fc7a` the removal), with `contracts/explore-api.md`, `metrics-api.md`, `browser-feed.md` and `explorer-feed.md` updated.

**Tests.** 3,114 server unit tests, 1,365 frontend tests and 44 `packages/types` tests pass. The PostgreSQL integration suites pass, apart from two persistence cases that failed before this work.

- **Server:** exact SQL for the gap fields (raw and rolled up, in both compilers), both axes and the widening, the picks clause, the flag columns and each marker query; validation of every new rule; `resolvePicks` and `finishedStandings`; the queue's `onWritten` (written only), `writtenKinds`, `ExploreSignals` (merge, rooms, the end, pruning), `ResultCache` and the service's live results (live pool, shared runs, the limiter on misses); `setupExplore`'s wiring.
- **Integration (PostgreSQL):**
  - the four gap fields against `computeIntervals` over the same ticks;
  - position by lap distance identical before and after `SampleRollup.rollUp` for avg, min and max, and `gap_ahead` avg identical;
  - lap-in-stint lines with the in lap at the stint's end and flags on the in and out laps;
  - picks across a raw and a rolled-up session, and player and ahead at a session's end;
  - a pit marker placed by time;
  - a reference per driver;
  - a lap written through a real `PersistenceQueue` reaching a rerun with its versions, one signal sent.
- **Frontend:** the socket's `changed` routing; the cars service and the signal feed; the model's `onSignal` (kinds read, other sessions, the sample interval, joining) and `refresh` (one at a time, failure kept, a newer run wins); the live hook (hidden tab); the Where picker, the Layers chip and the flags switch; the chart's references, markers, hidden and hollow flags, axis labels and fractional ticks; unresolved picks in the footer; the live pill and the grouped examples on the page.

**End to end** (a fresh database, the real server, Vite and Chrome; Jane's registered client in a simulated four-car session with a pit stop and a driver swap on lap 5, the rivals pitting, then the end):

- **Gap to the car ahead** (player in P3): its line grew from 4 to 8 points with no Run (four fetches after the first, in 26 s), and the pit stop appeared as a marker (`Pit · 0.9 s`) after it was written. With the player leading it showed no data and "No car ahead: you're leading".
- **Position battle:** the lines read "Car ahead · #11", "Your car · #7 Sim Racing Team" and "Car behind · #13", with every pit stop marked.
- **Stints compared:** two lines from lap 1 (stint 2 starting at lap 1 after the stop at lap 4), each with its dashed average. Through the API, lap 5 of stint 1 was `in_lap, invalid` and lap 1 of stint 2 `out_lap, invalid`.
- **Two tabs on one chart:** five of the five fetches at the same versions got the very same result (the same server `ms`): one run shared.
- **Where, Layers, flags:** the picker showed the relative picks and the session's cars by number; Layers showed the markers and reference; `?flags=hollow` drew the two laps not valid for pace hollow.
- **The end:** after the session ended the pill went, and the last fetch said `live: false`.
- **Pages:** no page errors; at 390 px no sideways scroll.
- **Not seen end to end:**
  - A pass: the simulator gives every car a fixed position (car index + 1), so no car overtakes. That a relative pick follows the standings on every run is covered by the unit tests.
  - A driver-change marker: the simulator's `--driver-swap-lap` split the stint but recorded no new occupant (every lap stayed with driver 1000), so there was no change to mark. Driver markers are covered by the integration test.

**Deviations**

- **An index migration** (`car_samples_session_ts_idx` on `(session_key, ts)`): the gap fields find each sample's neighbour at the same tick, which the primary key `(session_key, car_idx, ts)` cannot serve.
- **Markers need a car's lines:** grouped by car, or the query picks its cars. A line per driver has no car to mark (§1 said car or driver).
- **No car picks on `telemetry_samples`,** which has no car column the explorer reads (only the player's car anyway).
- **Rolled-up gaps have no driver:** the stored points carry none, so a driver filter or group finds no rolled-up gap (`metrics-api.md` says so).
- **`leader` resolves without a car of the caller's;** the other relative picks are `no_car` then (§7 said every relative pick).
- **Position battle groups by car,** so each picked car is a line of its own.
- **Kept for the hub:** `contracts/explorer-feed.md` (only its `apps/server` sections removed) and every type in `packages/types/src/explorer.ts`, which `apps/hub-server` uses. The sample rollup's fold and readers moved to `src/entities/retention/sample-series.ts`; the series helpers it uses stay in `src/utils/explorer-series.utils.ts`, and the unused ones (`assignStint(s)`, `splitSegments`) were removed.
- **A result is live** while the session has an analysis context on this server, and its versions count from the server's start: a result over a live session with nothing written since is cached until its first write.
