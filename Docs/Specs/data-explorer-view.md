# Design: Data Explorer view (query engine and page)

**Status:** Implemented 2026-12-17 (see Results).
**Scope:**

- `apps/server`: an explorer query compiler built on the metric compiler, an `ExploreService` with its own pool, and two routes.
- `apps/frontend`: the `/data-explorer` page, with a pipeline-bar query builder and result views.

**Builds on:**

- `Docs/Notes/data-explorer.notes.md`, "Data Explorer - View": the query model, access and limits;
- `Docs/Specs/contracts/metrics-api.md` and `Docs/Specs/configurable-metrics.md`: the whitelist, the compiler and its rules;
- `Docs/Specs/session-bindings.md`: which sessions and cars a user sees;
- `Docs/Specs/data-retention.md`: finished sessions' samples read from rollups.

**Part of:** Data Explorer, priority 3. This is the first spec of the view. Later specs:

- **live mode:** re-evaluating the query on screen on laps, stints and pit stops, and pushing the result;
- **a text notation:** the PRQL subset, two-way with the builder;
- **session-time and lap-distance axes** over samples;
- **`race_events` and `car_incidents`** as sources.

## Intent

Users can build their own analysis of their sessions instead of reading fixed charts. They pick a dataset and field, the sessions, filters, groups, an aggregate and an axis, then read a single value, a ranked table or bars, or lines. Up to three sessions can be compared, for example this race against last week's.

## Non-goals

- Dashboards, panels, saved or shared views. Only the URL holds the query.
- Live push. The live session is read when Run is pressed.
- The text notation.
- Time and lap-distance axes over samples.
- Sources beyond the metric whitelist's five.
- A result cache.

## Decisions

- **Engine and page, post-race first.** The live session is readable on request, without push.
- **Layout B: a pipeline bar.** The query reads left to right as chips (`from › sessions › where › group › aggregate › axis › show`), each opening a small editor. The result takes the full width below.
- **The query lives in the URL** (`/data-explorer?q=…`): a reload keeps it, Back steps through runs, and a link reopens it, showing only the receiver's own sessions and cars.
- **Approach A: extend the metric compiler.** A query is a superset of a metric definition, compiled by the same whitelist and WHERE builder into one SELECT. A single-value query is a metric definition, ready for the Metric Builder.
  - Rejected: a separate compiler (B). Two sets of rules for the same numbers.
  - Rejected: grouping in TypeScript (C). Raw rows leave PostgreSQL.

## 1. The query

JSON; the URL holds it as `?q=`.

```jsonc
{
  "source": "laps", // laps | stints | pit_stops | car_samples | telemetry_samples
  "field": "lap_time", // from the whitelist, as metrics
  "aggregation": "avg", // avg | min | max | sum | count | percentile | stddev | first | last
  "p": 0.9, // percentile only
  "sessions": ["801:0", "790:0"], // 1 to 3 the caller may see; empty: their newest session
  "filter": { "validForPace": true }, // as metrics: carClass, carIdx, driverId, stint, validForPace, validForFuel
  "window": { "kind": "all" }, // all | lastN | lastStint, as metrics
  "groupBy": ["driver"], // up to 2 of: driver, car, class, stint, session
  "axis": "lap", // optional: lap | stint
  "rolling": 5, // optional, axis only
  "cumulative": false, // optional, axis only: a running total along the axis
  "topK": { "k": 10, "order": "desc" }, // optional, grouped queries: the K highest or lowest groups
}
```

- **Several sessions make session a dimension.** It counts toward the two group-bys, so "driver × session" works.
- **Per-source choices.** Which dimensions and axes a source offers, and which aggregations a field offers, come from the whitelist:
  - `telemetry_samples` offers driver and session only;
  - `stddev` and `sum` stay unavailable over samples;
  - the lap axis is offered over samples, from `lap` in the raw rows or the rollup stats.
- **New over metrics:**
  - `first` and `last`, ordered by the source's time column;
  - `cumulative` along the axis;
  - `topK` over groups.

**Shape** follows from the query:

| Query             | Shape                    | Views (default first) |
| ----------------- | ------------------------ | --------------------- |
| no axis, no group | one value                | stat                  |
| groups, no axis   | rows ranked by the value | table, bars           |
| axis              | one series per group     | lines                 |

**Limits** (config section `explorer`):

| Limit                       | Default                       | When it's exceeded |
| --------------------------- | ----------------------------- | ------------------ |
| Group-bys, session included | 2                             | `invalid`          |
| Sessions                    | 3                             | `invalid`          |
| Lines                       | 20, top 10 unless `topK` says | cut, reported      |
| Table rows                  | 200                           | cut, reported      |
| Points per line             | 1,000                         | cut, reported      |
| Query time                  | 30 s                          | `timeout` (504)    |
| Running queries per user    | 2                             | the rest wait      |

## 2. Compiling and evaluating

**The compiler** (`src/utils/explore-query.utils.ts`, built on `src/utils/metrics-query.utils.ts`).

- **Shared WHERE.** The metric compiler's `prepare` gains a multi-session form: `t.session_key = ANY($1)`, with the car-data restriction applied **per session**, since a caller's cars differ between sessions. Metrics keep their single-session SQL unchanged.
- **Dimensions** come from a per-source list in the whitelist:
  - **driver:** `t.driver_id`;
  - **car:** `t.car_idx`;
  - **class:** a join on `session_cars.car_class_id`;
  - **stint:** the existing laps-to-stint join;
  - **session:** `t.session_key`.
- **One SELECT per query:**
  - grouped rows `GROUP BY` the dimensions, and the axis;
  - `topK` is a CTE ranking the groups by their overall value;
  - `cumulative` is `sum() OVER (PARTITION BY groups ORDER BY x)`;
  - `rolling` is the existing rolling join, per group;
  - `first` and `last` are `(array_agg(v ORDER BY time))[1]`, ascending or descending.

  Every identifier comes from the whitelist and every value is a bound parameter.

- **Sample sources across sessions.** Each session is read from its rollup stats once rolled up, else from its raw rows. Raw rows join through `UNION ALL` as one-sample parts (`s = v, n = 1, lo = hi = m = v`), so a single aggregate over parts serves both.
- **Cuts.** Each limit is applied with one extra row, so the result knows it was cut and by how much.

**Validation** (`validateExploreQuery`, extending `validateDefinition`) rejects, naming the field:

- too many group-bys or sessions;
- a dimension or axis the source does not offer;
- `rolling` or `cumulative` without an axis;
- `topK` without a group;
- an aggregation the field does not offer.

**The API** (signed in):

- **`POST /api/v1/explore` `{ query }`.** Each session goes through `requireSession`; one the caller may not see is `404 not_found`, as in metrics. The caller's cars per session give the car-data restriction. It answers:

  | Shape  | Body                                                            |
  | ------ | --------------------------------------------------------------- |
  | value  | `{ shape: 'value', value, samples }`                            |
  | rows   | `{ shape: 'rows', rows: [{ groups, value, samples }] }`         |
  | series | `{ shape: 'series', series: [{ groups, points: [{ x, y }] }] }` |

  Each also carries `cut` (lines shown and total, rows shown and total, points cut), `carDataLimited` and `ms`.
  - `groups` maps each dimension to `{ id, label }`. Labels come from each session's targets: driver names, car numbers and team names, and the session's track and date.
  - No data is `null`, never 0.

- **`GET /api/v1/explore/catalogue`:** per source, its fields with their aggregations, its filters, its dimensions and its axes, generated from the whitelist.
- **Errors** follow `MetricError`: `invalid` 400, `not_found` 404, `timeout` 504, `unavailable` 503.

**`ExploreService`** (`src/entities/explore/`, `app.explore`):

- a pool of its own: four connections, a 30 s statement timeout, apart from the metric routes' 3 s pool;
- at most two running queries per user, the rest queued;
- a finished session's samples read from rollups;
- the live session read from PostgreSQL on request, about 1 s behind.

## 3. The page

`/data-explorer` replaces today's "not found" for that section.

**State and URL**

- The query is a signal, mirrored in `?q=` (encoded JSON).
- Run pushes a history entry, so Back returns to the previous query.
- Opening a URL with `q`, or choosing an example, runs at once. Editing a chip only changes the query until Run.

**The pipeline bar.** One chip per stage, each opening a popover editor:

- **from:** the source, then its field.
- **sessions:** up to 3 of the caller's sessions, newest first.
- **where:** one chip per filter, plus `+ filter`.
- **group:** one chip per group-by, up to 2, plus `+ group`. With several sessions, the session group is shown and cannot be removed.
- **aggregate:** the aggregation, `p` for a percentile, and `topK` when grouped; `rolling` and `cumulative` when there is an axis.
- **axis:** none, lap or stint, as the source allows.
- **show:** the views the shape allows.

Every choice comes from the catalogue; the page restates nothing of the whitelist.

**Toolbar**

- An Examples menu with the six comparisons from the notes: total fuel, fuel over time, average pace, pace over time, pace by driver, and best lap by team (top 10).
- Run, with the last run's time.

**Result views** (Preact SVG; `d3-scale` and `d3-shape` for scales and paths, as the hub's session explorer used them):

- **stat:** the value with its unit, and its sample count;
- **table:** ranked rows, a column per group plus the value;
- **bars:** horizontal, one per group;
- **lines:** one per group, with a legend naming each (driver, car or team, session track and date), values on hover, and gaps where there is no data, never drawn as 0.

**Footer:** what was cut ("top 10 of 14 lines", "200 of 340 rows"), "car data shown for your cars only" when the restriction applied, and the run time.

**States:**

- no sessions yet: a hint that sessions appear once you have raced;
- running: Run shows progress;
- an error: its message under the bar;
- no data: "No data".

**Phone width:** the chips wrap; the result keeps the full width.

## 4. Testing and rollout

### Server tests (Mocha, tagged)

- **Compiler (unit):**
  - each dimension's SQL;
  - `topK`, `cumulative`, `rolling` per group, and `first`/`last`;
  - several sessions with the car restriction per session;
  - a sample source over one rolled-up and one raw session;
  - each limit's extra row;
  - metrics' SQL unchanged.
- **Validation:** each rejection above names its field.
- **`ExploreService`:**
  - a session the caller cannot see is `404`;
  - the car restriction comes from each session's access;
  - labels come from the targets;
  - a user's third query waits;
  - a statement timeout is `504`.
- **Integration (PostgreSQL):**
  - two seeded sessions (drivers, cars, two classes, stints, a pit stop);
  - each example's answer checked against hand-written SQL;
  - two sessions compared;
  - a rival's fuel is no data;
  - the HTTP routes.

### Frontend tests (Vitest)

- the query round-trips through the URL;
- each chip's editor changes only its stage;
- the options follow the catalogue;
- the views offered follow the shape;
- each result view draws, a gap staying a gap;
- the footer names what was cut;
- the states (no sessions, running, error, no data).

### End to end

A disposable database, the real server, Vite and Chrome, with two simulated sessions for a signed-in member:

- each example runs and draws;
- editing chips and pressing Run updates the URL, a reload keeps the query, and Back returns to the previous one;
- two sessions compared show lines per session;
- the member sees no other car's fuel;
- screenshots at desktop and phone width;
- no page errors.

### Gates

- the server's typecheck and tests;
- the frontend's typecheck and tests;
- the root lint;
- the PostgreSQL integration tests on a disposable database.

## 5. Rollout

Branch `feat/data-explorer-view`, one green commit per step:

1. **The query compiler and validation** (server, pure).
2. **`ExploreService`,** `POST /api/v1/explore` and `GET /api/v1/explore/catalogue`, the `explorer` config section and its pool.
3. **The page:** the route, query state in the URL, the catalogue, the pipeline bar with its editors, and the examples.
4. **The result views** and the footer.
5. **Docs:**
   - a new contract, `Docs/Specs/contracts/explore-api.md`, listed in AGENTS.md;
   - the server's and the frontend's AGENTS.md where they list routes and pages;
   - the notes;
   - this spec's results.

## Results

Implemented on `feat/data-explorer-view` as planned, with the contract in `Docs/Specs/contracts/explore-api.md`.

**Tests**

- Server: the compiler (exact SQL per dimension, shape, `topK`, `rolling`, `cumulative`, `first`/`last`, the per-session car restriction, a rolled-up and a raw session in one query, no value in the text), the validator, the service, the limiter, result shaping and the routes. Metrics' exact-SQL tests passed unchanged over the shared `whereFor`.
- Integration (PostgreSQL, 20 tests): the six examples against hand-written SQL, two sessions compared, a rival's fuel as no data, per-session car restriction, stint and class groups, a sample source over a rolled-up and a raw session equal to the raw samples, and the HTTP routes.
- Frontend: the URL round trip, Run and Back, the examples, each chip's editor and its catalogue options, the views per shape, each view drawing (a gap staying a gap), the footer, the states, and a hover that does not redraw the chart.

**End to end** (a fresh database, the real server, Vite and Chrome; Jane's registered client raced two simulated sessions):

- the default query and each example ran and drew: a stat, a table, bars and lines;
- edited chips changed nothing until Run; Run pushed `?q=`, a reload kept it and Back returned to the previous query;
- comparing the two sessions drew a line per session;
- fuel by car showed only Jane's car, with "Car data shown for your cars only"; best lap by car (field data) showed every car;
- a session she is not bound to answered 404;
- at 390 px the page did not scroll sideways and the chip panel stayed on screen;
- no page errors.

**Deviations**

- **Names:** `explore`, not `explorer` (`app.explore`, `/api/v1/explore`, `src/entities/explore/`, the `explore` config section), because the session explorer already owns `explorer`.
- **Cuts** come from window counts (`count(*) OVER ()` for rows and lines, a per-line point count), not one extra row per limit: the totals are exact.
- **`first` and `last`** are offered on laps, stints and pit stops only. Over a rolled-up session's samples they would be a tenth of a lap's mean, not a sample.
- **Popovers:** a chip's editor is a panel anchored under the chip, not the native Popover API, which jsdom lacks.
- **Where and group chips:** one chip per filter or group opens the stage's editor, which lists every filter or dimension the source offers (with the window among the filters) rather than a separate `+ filter` menu.
- **Session labels** add the sub-session id when two sessions share a track and day; the end-to-end run's two simulated races were indistinguishable without it.
- **Series colours:** the hub's eight validated colours; further lines share the neutral one.
- **Lines on a phone:** below 640 px the chart scrolls sideways inside its box rather than shrinking its labels.
