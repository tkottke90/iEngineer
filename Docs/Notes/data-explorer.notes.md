# Data Explorer Notes

The Data Explorer feature allows users to view the raw data out of iRacing and build metrics for overlay graphics.

| Priority | Done | Description                                                                                                                                                                                                                          | Spec                                                                                               | Date       |
| -------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ---------- |
| 1        | [x]  | User-Session Binding & Concurrent Sessions                                                                                                                                                                                           | `Docs/Specs/session-bindings.md`, `live-views.md`, `concurrent-sessions.md`, `per-car-analysis.md` | 2026-12-17 |
| 2        | [x]  | Data Retention - Convert live telemetry data into aggregated data for data explorer                                                                                                                                                  | `Docs/Specs/data-retention.md`                                                                     | 2026-12-17 |
| 3        | [x]  | Data Explorer View (first spec: engine and page; live mode, a text notation, time axes and more sources still open)                                                                                                                  | `Docs/Specs/data-explorer-view.md`                                                                 | 2026-12-17 |
| 4        | [x]  | Data Explorer - Metric Builder (first spec: ownership, saving from the explorer, per-owner evaluation in memory; values in Redis, the table shape and text sharing still open)                                                       | `Docs/Specs/metric-builder.md`                                                                     | 2026-12-17 |
| 5        | [x]  | Data Explorer - Live Session Charts (the hub's session explorer as Data Explorer queries: car picks, lap-in-stint and lap-distance axes, gap fields, layers, lap flags, live results; the server's session explorer backend removed) | `Docs/Specs/live-session-charts.md`                                                                | 2026-12-18 |
| 6        | [x]  | Data Explorer - Metric Values Across the Field (the hub's `/metrics` page: any session, any car or driver, the field ranked, live)                                                                                                   | `Docs/Specs/metric-field-values.md`                                                                | 2026-12-18 |
| 7        | [x]  | Data Explorer - Data Reference (the hub's `/docs` pages, for users: sources, fields, concepts, overlay fields; the wire contracts stay in `Docs/`)                                                                                   | `Docs/Specs/data-reference.md`                                                                     | 2026-12-18 |
| 8        | [x]  | Race Control - Insights Drawer (live Data Explorer charts beside the Spotter view, for the followed car)                                                                                                                             | `Docs/Specs/race-control-insights-drawer.md`                                                       | 2026-12-18 |

## Data Explorer - View

### Goal

Let users analyze their own data, both mid-race (live) and after the race (retrospective), by building the analysis themselves. The explorer gives them the **fields** (as overlays do) and **operators** to combine them, not a fixed set of pre-built charts. It should feel like Grafana's Explore or a KQL prompt: the user shapes the data to see it from the perspective they want. A few example queries show what is possible; they are starting points, not the product.

**In scope:** the mechanism for exploring data: build a query, run it, see the result.

**Out of scope:** dashboards, saved or custom views, and panels.

### What exists to build on

- **Configurable metrics** (`Docs/Specs/contracts/metrics-api.md`):
  - a declarative JSON definition, validated against a field whitelist and compiled to one parameterized SELECT;
  - aggregations `avg`, `min`, `max`, `sum`, `count`, `percentile` and `stddev`;
  - filters by class, car, driver, stint and lap validity;
  - windows (all, last N, last stint);
  - series by lap or stint, with rolling windows;
  - "no data" as `null`, never 0;
  - evaluation on its own pool with a statement timeout, away from the live path.
- **The session explorer** (`src/entities/explorer/`):
  - an in-memory snapshot of the live session, rebuilt in the background;
  - the fractional-lap axis and integer bucketing (`bucketKey`);
  - metric lines cached stale-while-revalidate, never evaluated per browser push.
- **The overlay field catalogue** (`packages/types/src/overlay-fields.ts`): the pattern for naming and documenting fields a user can pick from.

**Gaps against this goal:**

- grouping only by lap or stint, not by driver, car or team, class, session or track;
- one target per request, so no side-by-side comparison;
- no top-K and no running totals;
- no time axis for samples (session time, lap distance);
- no queries across sessions;
- a small field whitelist;
- no visual builder.

### The query model

A query is a pipeline of stages, like a KQL query, stored as declarative JSON. It is compiled on the server against the whitelist, as metric definitions are today; nothing the user types becomes SQL.

1. **Source.** The dataset: `laps`, `stints`, `pit_stops`, `car_samples`, `telemetry_samples`, `race_events`, `car_incidents`.
2. **Scope.** Which sessions: the live one, or up to **3** picked from the user's sessions (see Limits). It is always limited by the user's bindings (see Access).
3. **Filter.** Conditions on catalogue fields: equals, in, a range, the validity flags.
4. **Group by.** Zero or more dimensions:
   - session;
   - stint;
   - lap;
   - driver;
   - car or team (`session_cars.team_name`);
   - class;
   - track;
   - car model.
5. **Aggregate.** `sum`, `avg`, `min`, `max`, `count`, `stddev`, `percentile`, plus new ones:
   - `topK`: the K highest or lowest groups;
   - `first` and `last`;
   - `cumulative`: a running total, for "totals over time".
6. **Axis (optional).** A time dimension turns the result into a series:
   - lap number;
   - stint number;
   - session time, in buckets;
   - lap distance, on the explorer's fractional-lap buckets.

   `rolling` applies on the axis.

7. **Shape and visualization.** These follow from the stages:
   - no axis and no group: a **single value** (stat);
   - an axis: a **series** (line), with one line per group value when grouped;
   - groups and no axis: a **table** or **bar** chart, ranked when `topK` is used.

**The comparisons asked for:**

| Comparison        | Query                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------- |
| Total value       | `laps.fuel_used`, `sum`, my car, this session                                             |
| Total over time   | the same with `cumulative` on the lap axis                                                |
| Average value     | `laps.lap_time`, `avg`, valid for pace                                                    |
| Average over time | the same on the lap axis with `rolling: 5`                                                |
| By driver         | `laps.lap_time`, `avg`, grouped by driver (a table, or a line per driver on the lap axis) |
| By team           | `laps.lap_time`, `min`, grouped by team, `topK: 10`                                       |

**Rules carried over from metrics:**

- the whitelist is the only way to add a field;
- every value is a bound parameter;
- null is no data, never 0;
- evaluation runs on its own small pool with a statement timeout;
- results are cached, never evaluated per frame or per browser push.

### Live and retrospective

The same query runs in both modes. The mode changes where rows come from and when the query is evaluated again.

- **Live (mid-race).**
  - The query is scoped to the user's live session.
  - The query on screen is re-evaluated in the background when the session changes in a way that matters to it: a lap completes, a stint or pit stop opens or closes, or a sample bucket fills. This follows the explorer's metric-line refresher.
  - The result is pushed to the session's room.
  - The newest point is marked `partial` while its lap or stint is open.
  - Boundary records reach PostgreSQL within the persistence queue's flush interval (about 1 s), so live queries can read PostgreSQL with that lag. The in-memory snapshot covers the series the explorer already draws.
- **Retrospective (post-race).**
  - Recent sessions read the hot tables.
  - Sessions past the retention window read the long-term form from Data Retention.
  - **The archive must keep the operators answerable.** If it stores aggregates, each bucket keeps the mergeable parts: count, sum, sum of squares, min and max. Then `sum`, `avg`, `stddev`, `min`, `max` and `cumulative` come out exact from the buckets. `percentile` and `topK` over raw samples cannot be rebuilt from those, so an archived session either gives approximate answers (a sketch per bucket) or loads its raw archive. This is a decision for Data Retention.
  - Comparing sessions (up to 3, e.g. "this race against last week's") works on every source. Boundary tables such as laps and stints are kept indefinitely; sample sources past the retention window load from the archive.

### Access

From User-Session Binding:

- **Sessions:** a query only sees sessions the user is bound to.
- **Field data** (lap times, positions, gaps, pit-stop durations, incidents): visible for every car in those sessions, so comparisons by driver and team cover the whole field.
- **Car data** (fuel, inputs in `telemetry_samples`, pit service): visible only for the user's own car. A rival's fuel is no data, as the metrics API already answers.
- **Admins** query everything.

### Building a query

- **A visual builder that writes a text query language.** Each stage is a control: source, scope, filters, group-by chips, aggregate, axis, visualization. The builder shows and edits the same query as text, and a user can work in either.
  - **An off-the-shelf language.** The candidate is **PRQL** (prql-lang.org). It is open source and pipeline-shaped like KQL (`from` → `filter` → `group` → `aggregate` → `sort` → `take`), and `prql-js` parses it in Node and the browser. KQL itself has no open engine to embed.
  - **The text is a second notation for the JSON query, not SQL.** AGENTS.md forbids building SQL from user input or adding free-form expressions. The text is parsed to PRQL's syntax tree and mapped onto the stages above. Anything the stages cannot express (a table outside the sources, a field outside the whitelist, an arbitrary expression) is a parse error naming the line. The server still compiles only the validated JSON. So the language accepted is the **subset of PRQL the query model covers**, not all of PRQL, and the invariant holds.
- **Example queries.** A few examples cover the six comparisons above. Choosing one loads it into the builder to run or change; it is not a saved view.
- **Nothing is saved.** There are no dashboards, panels or saved views, and nothing to share. What a user can see follows only from their access to sessions (Access above).
- **The Metric Builder** is the one place a query is kept. It turns a single-value query into a metric that overlays can use (`exposed`); see the next section.

### Limits

**Data sizes:**

| Data                                 | Typical sprint (60 cars, 1 h) | 24 h endurance (60 cars) |
| ------------------------------------ | ----------------------------- | ------------------------ |
| `laps`                               | ~1,800                        | ~36,000 (≈600 per car)   |
| `car_samples` (every 5 s)            | ~43,000                       | ~1,040,000               |
| `telemetry_samples` (1 Hz, your car) | 3,600                         | 86,400                   |

**The limits:**

| Limit                  | Value                                                                                           | Why                                                                                                    | When it's exceeded                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Group-by dimensions    | **2** (e.g. driver × stint)                                                                     | three or more dimensions rarely fit one chart                                                          | rejected when the query is built                                                           |
| Series per chart       | **20**, default top 10                                                                          | more lines can't be read                                                                               | the top 20 by the aggregate are kept, with "N more not shown"                              |
| Rows per table         | **200**                                                                                         | the full field is 60 cars                                                                              | truncated, marked                                                                          |
| Points per series      | **1,000**                                                                                       | about one point per pixel; a 24 h race is ≈600 laps, so the lap axis fits                              | time and lap-distance axes **bucket automatically** to fit, like Grafana's max data points |
| Points per response    | **20,000** (20 × 1,000)                                                                         | bounds the payload, and the browser's drawing time                                                     | follows from the two rows above                                                            |
| Sessions per query     | **3**                                                                                           | bounds the rows a query scans: 3 × 24 h of `car_samples` is ~3M rows; archived sessions must be loaded | rejected, asking for a narrower scope                                                      |
| Evaluation time        | **5 s** live, **30 s** retrospective                                                            | a live query is evaluated again often; a post-race query may scan more, or load an archive             | a `too_slow` error that names the query                                                    |
| Concurrent evaluations | **2 per user**, on the explorer's own small pool                                                | one user's heavy query can't starve the others or the live feeds                                       | further evaluations wait in a queue                                                        |
| Live refresh           | on the query's triggers (lap, stint, pit), **at most every 2 s**; sample queries every **10 s** | never per frame, as with today's metric lines                                                          | triggers are merged                                                                        |

- **Truncate where something is still useful to show:** series, rows, points.
- **Reject with a specific error where a partial answer would mislead:** sessions, dimensions, time.
- **The response always says it was cut,** so a chart never silently hides data.
- **The values are config** (an `explorer` section), so they can be tuned on the homelab without a release.
- **The retrospective timeout needs its own pool or a per-query timeout.** The shared pools use a 3 s statement timeout.

### Open questions

- **Archived percentiles and top-K:** approximate (sketches), or exact by loading the raw archive?

## Data Explorer - Metric Builder

### Goal

Bring back user-built metrics for overlays. A user builds a metric in the explorer's query builder and saves it to their account. Saved metrics are kept live for the user's session and appear in the overlay editor under **Fields → Metrics**, ready to add to an overlay.

### What exists today

Designs: `Docs/Specs/configurable-metrics.md` and `Docs/Specs/overlay-metrics.md`.

- **Metrics are global.** The `metrics` table has no owner, and `name` and `slug` are unique server-wide. Built-ins are seeded read-only.
- **Exposure is a switch.** `exposed: true` with a `slug` offers a metric to overlays as `metrics.<slug>.<alias>`.
- **Aliases supply the target.** An alias is "who", resolved from live state: `player`, `current`, `ahead`, `behind`, `leader` and so on. An exposed metric may not name its own car or driver.
- **Values come from a background evaluator.** `src/entities/overlays/metrics/` keeps an in-memory snapshot, refreshed on its own small pool by SQL against PostgreSQL, so `/o/*` never waits on the database.
- **The overlay editor has a Metrics tab** listing exposed metrics, with shape, aliases, the live value and a snippet.

### Decisions

- **A metric is a saved query.** It uses the explorer's query model and text notation (PRQL subset), restricted to what an overlay can show live:
  - the scope is always "the session the overlay shows";
  - the target comes from an alias, as today;
  - the shape is a single value, a series, or a small table (a group by driver or team, within the explorer's limits).
- **Metrics belong to a user.** `metrics` gains `user_id`, and name and slug become unique per user, like overlay slugs. Built-ins stay as read-only examples everyone can see and copy.
- **No migration of existing metrics.** The database has not been deployed to production, so the only user metrics are in local dev databases, which are expendable. The migration may delete non-built-in rows instead of assigning them an owner. Built-ins have no owner (`user_id` null), are seeded at startup as today, and keep their slugs (`avg_lap`, `best_lap`, `stint_avg`, `pit_time`), so templates that use them keep working.
- **Saving makes it available.** The `exposed` switch goes: every saved metric of the user is evaluated for their live session and listed in their overlays' **Fields → Metrics**.
- **Where metrics appear in the overlay editor.**
  - **Built-ins stay in the editor's Metrics tab,** as today: shape, applicable aliases, live value and the copy-snippet button.
  - **User-defined metrics go under Fields → Metrics,** listed with the other fields the overlay can use, with their template path (`metrics.<slug>.<alias>`).
  - Both kinds read the same way in templates.
- **Sharing is copying the text.** A user copies a metric's text query and sends it. The recipient pastes it into their builder and saves their own copy. The copies are not linked: there are no shared metrics, permissions or updates that follow the original.
- **Overlays use their owner's metrics.** An overlay is evaluated with its **owner's** saved metrics against the owner's live session (User-Session Binding), or sample values when there is none. Viewers of a shared overlay see the owner's metrics in the editor, read-only.

### Keeping metrics live

**How it computes: background SQL.** Live values are evaluated by SQL against PostgreSQL in the background, on the evaluator's own small pool. This is today's evaluator, and the same engine as the explorer, so there is one implementation of the metric semantics. Values trail the stream by the persistence queue's flush interval (about 1 s). Accumulators inside the pipeline were considered and not chosen: they would be fresher, but they would be a second implementation needing parity tests, and percentiles would need every value kept.

**Who drives it.** The analysis pipeline drives evaluation. When a session context is live, the metrics to keep are the saved metrics of every user bound to that session (`user_sessions`), each evaluated from that user's perspective: their car for `player` and `current`, and the aliases relative to it. Evaluation runs when a metric's triggers fire, not per frame:

- a lap completes;
- a stint or pit stop opens or closes;
- positions change, for the `ahead`, `behind` and `leader` aliases;
- a sample bucket fills.

Triggers are merged, at most every 2 s per metric, as in the explorer's live refresh.

**Redis holds the live values, scoped to the session.**

- One hash per session and user, e.g. `hub:metrics:<sessionKey>:<userId>`, with a field per `<metricId>:<alias>`. Each value is the result (value, points or rows), with `partial`, `status` and `updatedAt`.
- The keys expire some time after the session ends (e.g. 1 h). They are derived data that can be rebuilt, not a system of record; PostgreSQL stays the history.
- A change is announced to the session's room (User-Session Binding, rooms), so open overlays and the editor's Metrics tab update.

**Overlays read Redis.** `/o/*` reads a session's metric values from Redis when it builds an overlay's context. It still never reads PostgreSQL. AGENTS.md's memory-only rule for overlays was dropped for this. Redis also lets the values survive a restart, and lets a future worker per session (see "The per-session context") publish values every reader can pick up.

### Limits

| Limit                  | Value                                                      | Why                                                                   |
| ---------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------- |
| Saved metrics per user | e.g. **25**                                                | every saved metric is evaluated for every live session the user is in |
| Aliases per metric     | the applicable built-in set (~8)                           | the alias set is fixed and built in                                   |
| Evaluation             | the explorer's live limits: 5 s timeout, at most every 2 s | the same engine                                                       |

## Hub Pages the Frontend Still Lacks

`apps/server` matches `apps/hub-server` below the UI (`Docs/plans/server-backend-feature-gap.md`). Three hub pages have no full counterpart in `apps/frontend`; priorities 5 to 7 above track them. Each needs its own spec, and may land as part of a later Data Explorer View spec instead of a page of its own.

### Data Explorer - Live Session Charts

**Done (2026-12-18):** `Docs/Specs/live-session-charts.md`. The rest of this section is the analysis it started from.

**The hub page:** `/explorer` (`apps/hub-server/src/pages/explorer/`; design `Docs/Specs/session-explorer.md`, contract `contracts/explorer-feed.md`). It charts one data point for the picked cars and drivers across a session:

- **Data points:** lap time, fuel used, position, class position, and the gaps to the leader, to the car ahead and to the car behind.
- **Axes:** the session axis by lap, and the **stint axis** (lap in stint, each stint a line from lap 1) for comparing stints over each other. Position and gaps use the fractional-lap axis (0.1-lap buckets).
- **Markers:** stints, driver changes and pit stops on the chart.
- **Metric reference lines:** a configured metric drawn beside the trace, e.g. a driver's average lap over their lap times.
- **Scope:** overall or within the class, a class filter, and a toggle that shows in, out and invalid laps.
- **Live:** the chart updates as the session runs, without a Run.

**The server has its whole backend:** the snapshot cache and refresher (`src/entities/explorer/`), `GET /api/v1/explorer` and the `explorer` room (`explorer:changed`). No frontend code calls them.

**The Data Explorer covers part of it.** It draws lines on the lap and stint axes with groups and metrics, but:

- it reads the live session only when Run is pressed (live mode is a later View spec);
- it has no lap-distance or session-time axes over samples (a later View spec);
- it has no markers or reference lines, which no spec lists yet;
- it can't put stints on one axis from lap 1.

**Decided (2026-12-18): build it on the Data Explorer.** Each hub chart becomes a ready-made query, not a separate page. The query model gains what the charts need:

- live mode and the lap-distance axis (already later View specs);
- a lap-in-stint axis (each stint a line from lap 1);
- `gap_ahead` and `gap_behind` on `car_samples`, overall or within the class;
- layers: a second query drawn on the same chart, as reference lines (a value per group) or markers (pit stops, stints, driver changes);
- lap flags on points, so in, out and invalid laps can be drawn hollow instead of filtered out.

Live results are cached and pushed to the session's room, never evaluated per viewer; the snapshot backend may stay as a fast path for the series it already covers.

### Race Control - Insights Drawer

**The idea:** the spotter gets the live charts without leaving Race Control, in a drawer beside the Spotter view, as the camera drawer is (`routes/race-control/camera-drawer.tsx`, `Docs/Specs/race-control-camera-drawer.md`).

- **Not immediate information.** The Spotter view stays the place for what matters this second (battles, events, the track). The drawer holds the trends behind it: is the gap closing, is a rival fading, how this stint compares.
- **Built on Live Session Charts.** The drawer runs the same live Data Explorer queries, so it depends on priority 5.
- **The camera drawer's pattern:** a non-modal `<dialog>` on the right (90% wide on a phone, 50% from `md`), so the page beside it stays live; Escape and a close button shut it.

**To decide:** which queries the drawer offers (fixed presets, the user's saved metrics or queries, or both); whether it and the camera drawer can be open together; whether it also appears in the Driver view.

### Data Explorer - Metric Values Across the Field

**The hub page:** `/metrics` (`apps/hub-server/src/pages/metrics/index.tsx`). For one metric:

- pick any recorded session, not only the live or newest;
- pick any car or driver in it (`/api/metrics/sessions/:key/targets`);
- see the whole field's values side by side;
- refresh automatically while the session is live.

**The frontend's Metrics page** (`/data-explorer/metrics`) shows each metric for the caller's own car, in the live or newest session only. The server routes for the rest exist (`/api/v1/metrics/sessions/:key/targets`, `/sessions/:key/cars/:carIdx/drivers`, `evaluate` with `car` or `driver`), and no frontend code calls them.

**Access applies:** the server answers field data for any car in a session the caller is bound to, and car data only for the caller's own car (no data otherwise).

**The Data Explorer covers part of it:** a query grouped by car or driver gives a field table, but not for a saved metric.

### Data Explorer - Data Reference

**Done (2026-12-18):** `Docs/Specs/data-reference.md`. The rest of this section is the analysis it started from.

**The hub pages:** `/docs` (`apps/hub-server/src/docs/`, MDX): the data model (`data-model.mdx`) and the Redis streams contract (`contracts/redis-streams.mdx`).

**The frontend has no reference pages.** The overlay field catalogue is in the overlay editor's Fields panel only. The data model behind the explorer's sources, fields and units would help users build queries and metrics.

**To decide:** which content belongs in the app for users (the data model, the explorer's fields) and which stays in `Docs/` for developers (the wire contract).

## Data Retention

### Current behavior

The server writes every session to PostgreSQL through the persistence queue (`app.persistence`), off the live path. The data falls into two groups.

**Session records**, kept indefinitely:

| Table                     | What                                                         |
| ------------------------- | ------------------------------------------------------------ |
| `sessions`                | the session: track, car, type, sub-session id, start and end |
| `session_cars`            | each car's class, number and team                            |
| `laps`                    | every car's laps: time, fuel, valid for pace or fuel, driver |
| `pit_stops`               | entry, exit, duration, fuel added, repairs                   |
| `stints`, `car_occupancy` | who drove which car, and when                                |
| `car_incidents`           | incident points per car and lap                              |
| `race_events`             | the session's full race-event history                        |

**Telemetry samples**, deleted after 30 days:

| Table               | Rate                                                       | What                                                                                |
| ------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `telemetry_samples` | the player's car at 1 Hz (`pipeline.persistence.sampleHz`) | speed, gear, RPM, throttle, brake, fuel, lap and lap distance, pit road             |
| `car_samples`       | every car every 5 s (`pipeline.carSampleIntervalS`)        | lap, lap distance, position, class position, gap to leader, pit road, track surface |

- **The purge.** `applyRetention` (`src/utils/pg-writer.utils.ts`) runs at server start and then hourly. It deletes the rows of both sample tables older than `pipeline.persistence.retentionDays` (default 30). Nothing else is deleted.
- **Volume.** One hour of a 60-car race is about 3,600 `telemetry_samples` rows and 43,200 `car_samples` rows.
- **What a purged session loses:**
  - In the session explorer (`src/entities/explorer/`), its series. Position, gap and lap-distance lines are built from `car_samples`, so a session older than 30 days opens with its laps, stints and pit stops but no lines.
  - In metrics, anything defined over the sample tables (they are in the metrics whitelist). Such a metric answers "no data" for that session.

### Done: rollups instead of a purge

Implemented by `Docs/Specs/data-retention.md`: a finished session's samples roll up into the explorer's 0.1-lap points and per-tenth-of-a-lap stats in PostgreSQL, finished sessions are read from them, and the raw rows are deleted after the window only once their session has rolled up. The answers to the open questions below: what the charts draw (no full-fidelity archive), PostgreSQL (no files), purged sessions stay as they are, and no pinning. The rest of this section is the design note it started from.

### Change needed: archive instead of purge

Telemetry older than the retention window should move to long-term storage instead of being deleted. A user can then look back on an old session (laps, series, metrics) without the database keeping every sample "hot and ready".

What this needs:

- **A conversion step in place of `applyRetention`'s delete.** For each session whose samples pass the window:
  1. convert its samples into the long-term form;
  2. confirm the result is complete;
  3. only then delete the hot rows.

  A failure must leave the hot rows in place, to be retried on the next run, so nothing is lost between the two stores.

- **A long-term form that serves the explorer and metrics.** Two options, possibly combined:
  - **Aggregates in PostgreSQL.** Downsample to what the explorer draws, e.g. per car per lap-distance bucket (the explorer's `bucketKey` axis). This is far smaller, stays queryable with SQL and the metrics whitelist, but loses detail below the bucket size.
  - **Compressed raw archives outside the database.** Write each session's samples to a file (e.g. Parquet or gzipped NDJSON) on disk or object storage, and load it on demand when the session is opened. This keeps full fidelity at low cost, but needs a load path and a cache.
- **Readers that do not care where a session lives.** The explorer's snapshot builder and the metric evaluator read the hot tables for recent sessions and the long-term form for old ones, through one interface. They follow the existing rules: null is a gap, never 0, and nothing is evaluated per browser push.
- **A record of where each session's telemetry is** (hot, archived, or both while converting), so readers and the conversion job agree.
- **Open questions:**
  - Which fidelity old sessions need (full samples, or what the charts draw).
  - Whether the archive lives on the homelab disk or in object storage.
  - Whether existing purged sessions matter: their samples are already gone.
  - Whether a user can pin a session to keep it hot.

## User-Session Binding & Concurrent Sessions

### Current behavior

- **One session at a time.** `TelemetryIngest` accepts one client: the first to send, kept until it is silent for 5 s. Every other client's entries are recorded in the per-client store and otherwise ignored (`Docs/Specs/contracts/redis-streams.md`, "Several clients").
- **One set of analysis state.** `SessionTracker`, `CarTracker`, `SessionProcessor`, `StrategyEngine`, `RaceState` and `TelemetryStore` exist once each, and Redis holds one recovery checkpoint (`hub:session-identity`).
- **Everyone sees the same session.** Every signed-in user sees the one live session: the dashboard, race control, the explorer's live view and the OBS overlays.
- **Sessions have no owner.** A session is keyed by `"<sub_session_id or s+session_id or local-ts>:<SessionNum>"`. Its rows carry the driver's iRacing customer id (`driver_id`), but nothing ties a `sessions` row to a user.
- **What already exists to build on** (`Docs/Specs/iracing-account-link.md`):
  - desktop clients are registered to users (`clients`, `ClientRegistry`);
  - users have a linked `iracing_id`.
- **An earlier proposal:** `Docs/Specs/multi-client-telemetry.md` (not implemented). It designs concurrent sessions as per-session "contexts" with one global **focus** session, picked by hand on the dashboard by anyone on the LAN. Per-user sessions replace that global focus.

### Goal

Several clients stream several concurrent sessions through one server. Each user sees their own session(s) in the UI, and not other users'.

### Decisions

- **Sessions stay hidden until a user is bound to them.** A session from an anonymous client, and history recorded before bindings existed, is shown to no one (except admins) until one of the two binding paths below binds a user.
- **Two ways to bind a user:**
  - **By client.** The user's client id is saved to their account. When an owned client streams data, the server knows whose it is. Desktop sign-in already does this: it registers the client's UUID to the user (`clients`). Also allowing the user to enter their client's id in the web app would cover a client that is not signed in.
  - **By iRacing ID.** The user is bound to every session where their linked `iracing_id` appears as a driver (`driver_id` in laps, stints or occupancy). This applies to new sessions as they are recorded, and to past sessions when the user links their account. So linking an account reveals that driver's history.
- **No roles.** A binding is a user, a session and the user's car in it.
- **A binding carries the car.** Rivals in the same official or league race share one session key, and binding by iRacing ID binds every linked user who appears anywhere in the field. If binding to a session meant seeing everything in it, a rival could watch your fuel, inputs and pit plan live. So visibility has two levels:
  - **Field data** (positions, gaps, laps, flags, events, other cars' samples): every user bound to the session. iRacing shows this to everyone in the race anyway.
  - **Car data** (fuel, pedal and steering inputs in `telemetry_samples`, pit service, strategy and the pit plan): only the users bound to that car. Team-mates share a `car_idx`, so an endurance team sees its own car.
  - Admins see both for every car.
- **"My car" is per viewer.** The dashboard, race control's auto view, the pit plan and overlays take the player car from the viewer's binding, not from whichever client happens to drive the session. The live feed is built per session and car, not once per session.
- **A user's live session is the live session they are bound to,** not the one their client is in. In an endurance race the user's client may be closed while a team-mate drives. The binding outlives the client's connection, so the view stays.
- **One live session per user, as today.** Each user has at most one live session, so there is no picker. If a user's clients stream two sessions at once, the first one stays the user's live session until it ends, matching today's sticky rule.
- **Overlays show their owner's live session,** or sample data when the owner has none. An overlay URL never names a session.
- **Admins see every session.** Members of an admin OIDC group, set in config (e.g. `auth.adminGroup`) and checked against the user's groups, see every session, live or past, bound or not.

### Data model: `user_sessions`

A join table between users and sessions:

| Column        | Type                                   | Note                                                                                                                                          |
| ------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`     | int, FK `users`, on delete cascade     |                                                                                                                                               |
| `session_key` | text, FK `sessions`, on delete cascade |                                                                                                                                               |
| `car_idx`     | int, null                              | the user's car in the session: the car their client streamed from, or the car they drove. Null for a future watcher who sees field data only. |
| `source`      | text                                   | how the binding was made: `client` (an owned client streamed it) or `iracing_id` (the user drove in it)                                       |
| `created_at`  | timestamptz                            |                                                                                                                                               |

The primary key is `(user_id, session_key)`. A user bound both ways keeps the first binding's `source`.

It is many-to-many:

- **A user has many sessions:** their history.
- **A session can have many users.** In an endurance race, team-mates' clients stream the same `sub_session_id`, so they share one session key. Each client's owner, and each linked driver, is bound to it with the team's `car_idx`. Rivals in the same race are bound too, each with their own car. Other ways to add users (e.g. a watcher, `car_idx` null) can be added later as new `source` values.

**Writing bindings.** Both paths write off the live path, as the iRacing linker does:

- when a context opens for an owned client (`ClientRegistry.ownerOf`, with the client's player car);
- when a driver with a linked `iracing_id` is recorded in a session (with the car they drove).

A backfill runs when a user links their iRacing account.

**Checking membership.** Live views resolve membership from memory, never from PostgreSQL, which stays off the live path. Each live context knows:

- its clients, and their owners from `ClientRegistry`;
- the linked iRacing IDs among its drivers, with their cars.

`user_sessions` serves history and the API checks. A binding that lands a moment after the first frames therefore does not delay the live view.

**Edge cases:**

- **Offline sessions.** The `local-<ts>` base is per client, so two users' offline sessions never merge. Two clients starting in the same millisecond would collide in principle; adding the client id to the local base rules it out.
- **Replays.** A replay client (`replay-<uuid>`) is never registered, but the `.ibt` file carries the player's iRacing ID. If the user has linked their account, the replay's session is bound to them by iRacing ID, and only by that path.

### What has to change

1. **Ingest: every client, not one** (done: `Docs/Specs/concurrent-sessions.md`, one `SessionContext` per session base; `Docs/Specs/per-car-analysis.md`, every client in a session feeding its own car's analysis). Concurrent sessions need one analysis context per session key, instead of the singletons above. This is the large refactor in `multi-client-telemetry.md`, and it should be phased as that design suggests.
2. **Binding:**
   - `user_sessions` rows written as contexts open (by client) and as drivers are recorded (by iRacing ID);
   - the backfill on linking;
   - optionally, a web form for entering a client id.
3. **Live views, per user** (done for the one live session: `Docs/Specs/live-views.md`):
   - The dashboard feed and its WebSocket channels are scoped to a session and a car, and membership is resolved from memory.
   - Each user follows their own live session and car, which replaces the global focus.
   - Admins can open any live session.
4. **Session APIs check membership,** at two levels. The explorer, `/sessions/:key/events`, metrics evaluation and the session lists filter by `user_sessions`, and car-scoped data (fuel, inputs, pit service, strategy) is limited to the caller's `car_idx`. Admins bypass both.
5. **Camera commands** (done: `Docs/Specs/live-views.md` §3) target only clients the caller owns, or the clients of the caller's car. A rival in the same session cannot move your camera; the opt-in on each client stays as the local guard.
6. **Overlays** (done: `Docs/Specs/concurrent-sessions.md` §3) resolve their key holder's live session (owner or viewer), or fall back to sample data.
7. **Recovery checkpoints** become one per live context (done: the hash `<keyPrefix>:session-identities`).
8. **`telemetry_samples`** needs `car_idx` in its key, so two clients sampling in the same second don't collide (from `multi-client-telemetry.md`). Done: `Docs/Specs/per-car-analysis.md` §2.
9. **Rooms per session** (done: `Docs/Specs/live-views.md` §2; a view is per session and car). The system is event driven: the pipeline's updates reach the browser through `ChannelHub`. Its channels (`dashboard`, `race`, `events`, `explorer`) are global today, so every subscriber gets the one live session. Each live session needs its own rooms:
   - **Room names carry the scope.** `race:<sessionKey>` and `events:<sessionKey>` carry field data. `dashboard:<sessionKey>:<carIdx>` carries the per-viewer feed, with that car's data.
   - **Subscribing checks membership, from memory.** `dashboard:subscribe` and the others join the caller's own live session and car. An admin may name any session. A socket never chooses a room it is not bound to.
   - **Each context publishes to its own rooms.** Its throttled notifier is per session (and per car for the dashboard), never per frame.
   - **A session's end closes its rooms.** Subscribers are told, and follow the user's next live session if they have one.
   - **Rebinding moves the socket.** When a user's live session changes, their sockets move rooms, so the browser does not resubscribe by hand.
   - **Redis keys follow the same scope.** Redis keys the server publishes for a session (e.g. the race-event ring) are keyed by session key.

### The per-session context: shape, failures and threads

**Considered: a worker thread per session, each listening to Redis.** Decided against, for now.

- **Workers can't each read the streams.** Every client publishes into the same streams, interleaved, and an entry's session is only known after decoding it.
  - Workers in one consumer group get entries load-balanced arbitrarily, not by session.
  - A group per worker makes every worker decode every 60 Hz entry and discard most of them.

  Reading stays in one consumer that routes by session. Splitting the streams per client (`iracing:telemetry:live:<clientId>`) would be the alternative, at the cost of a contract change for the Rust client.

- **Threads cost more than they buy today.** Every output would cross a thread boundary as serialized messages, or each worker would open its own Redis and PostgreSQL connections:
  - race state for the feeds;
  - race events;
  - persistence records;
  - checkpoints.

  The dashboard feed, overlays, explorer, camera service and persistence queue stay on the main thread, so they would need a message protocol.

- **The realistic failures don't need threads.** Those are exceptions, bad data and slow synchronous work, rather than true hangs, and they can be contained without threads. One session barely loads a core, and nobody has measured contention.

**Instead:**

1. **A self-contained context with a message-shaped interface.**
   - In: decoded frames and events.
   - Out: state snapshots, race events, persistence records and checkpoints.

   A context touches no globals and no other context. This is what keeps sessions from clobbering each other, and it is the boundary a worker would need.

2. **Failure isolation per context, on the main thread.** Each context's handler is wrapped. Repeated failures reset the context from its checkpoint, or quarantine it, and are logged with the session key. One bad session never stops the others.
3. **Measurement.** Add `perf_hooks.monitorEventLoopDelay()` and per-context handler timing to the logs or a health route.
4. **Workers later, if the numbers ask for it.** Contexts would move into a worker pool, with the router on the main thread assigning each session key to a worker. Because of 1, that is a contained change, not a rewrite.
