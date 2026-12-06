# Design: Configurable metrics over car and driver data (issue #7)

**Status:** Approved and implemented on `claude/iengineer-issue-7-60i72t`. The wire contract is `contracts/metrics-api.md`.
**Issue:** #7. Builds on #6 (`Docs/Specs/multi-driver-tracking.md`).
**Scope:** engine, API and hub UI. Overlay integration is deferred to its own issue (see Non-goals).

## Intent

Endurance teams measure drivers and cars in ways that change from race to race: a driver's average lap excluding in and out laps, a rival's pace over their last stint, the team's pit time. Hard-coding each measure does not scale. The user wants to define metrics once as data, then read them for any car or driver, live during the race (to adjust in real time) and afterwards (to review the session).

## Goals

- Define a metric declaratively: a source, a field, filters, an aggregation and a window. Save, list, edit and delete definitions. They persist across restarts.
- Evaluate a metric for one car or one driver in one session. The result is a value and the number of samples used, or "no data". "No data" is distinct from zero.
- Reject invalid or unsafe definitions with field-level errors.
- Ship built-in metrics: average lap time, best lap, stint average, pit time.
- A hub UI to manage definitions and read results, for the live session and for past sessions.
- Evaluation never slows ingestion, analysis or the live dashboard.

## Non-goals

- **Overlay integration.** `/o/*` reads memory only; metrics come from PostgreSQL. It needs a background evaluator, an in-memory result cache, a field in `overlay-fields.ts` and a contract change. That is a separate issue. The engine in this design is what it would call.
- User-written SQL or free-form expressions.
- Cross-session or cross-driver-history aggregation. A metric evaluates within one session.
- Precomputing results on the ingestion path.
- The D3 explorer (#8), schedule (#10) and forecasts (#9).

## Anti-goals

- A metric returning 0 when it has no data.
- A definition that can reach any table or column outside the whitelist, or run unbounded work.
- Metric evaluation holding up the live loop, the persistence queue or the dashboard.

## Constraints

- PostgreSQL is never on the live path (`AGENTS.md`). Evaluation is on request only, with a statement timeout, on a path separate from the persistence queue. A database outage returns an error to the metrics API and nothing else.
- hono-preact: colocated `*.server.ts` loaders and actions, Preact pages, routes in `src/routes.ts`. `requireEditor` gates the management routes; evaluation reads are open like the dashboard (see API and UI).
- Migrations are new numbered files; never edit an applied one (next is `007`).
- Rust is the source of truth for Redis-bound payloads. This design adds no Redis payload, so no Rust change is needed (`SessionDriver` already carries `car_class_id` and `car_class_short_name`).
- Comments only for non-obvious why; delete removed features outright; validate at boundaries.

## Approaches considered

|                                                          | What                                                                                                                                                   | Trade-off                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| **A. Definition compiled to parameterized SQL** (chosen) | Per-source whitelist of fields, filters and aggregations. A query builder emits one `SELECT agg(field), count(field) … WHERE …` with bound parameters. | The database aggregates and returns one row; cheap on `car_samples`. A new field is a whitelist edit, which is intended. |
| B. Fetch rows, aggregate in JS                           | Pull rows into Node and aggregate there.                                                                                                               | Easy to test, but evaluates over up to 24 h of `car_samples` in Node per call. Works against "must not slow the hub".    |
| C. Incremental precompute                                | Update metric values as laps land.                                                                                                                     | Puts metric work on ingestion, which the issue forbids, and editing a definition needs a backfill.                       |

The user chose A.

## Design

### Definition

```jsonc
{
  "source": "laps", // laps | stints | pit_stops | car_samples | telemetry_samples
  "field": "lap_time", // from the source's whitelist
  "aggregation": "avg", // avg | min | max | sum | count | percentile (+ "p": 0..1)
  "filter": {
    "carClass": 3, // car_class_id; via session_cars
    "carIdx": null, // optional fixed default
    "driverId": null,
    "stint": null, // stint_no, or "last"
    "validForPace": true, // laps only; default true for lap_time
  },
  "window": { "kind": "all" }, // all | lastN {n} | lastStint
}
```

A metric row also has `id`, `name`, `description`, `builtin`, timestamps. The metric's `filter` holds defaults; an evaluation request supplies the target (`carIdx` or `driverId`) and overrides.

Whitelists (initial):

| Source            | Table               | Fields                                        | Filters                                                       |
| ----------------- | ------------------- | --------------------------------------------- | ------------------------------------------------------------- |
| laps              | `laps`              | `lap_time`, `fuel_used`                       | car, driver, class, stint, `valid_for_pace`, `valid_for_fuel` |
| stints            | `stints`            | `laps`, duration                              | car, driver, class                                            |
| pit_stops         | `pit_stops`         | `duration_s`, `fuel_added`                    | car, driver, class                                            |
| car_samples       | `car_samples`       | `position`, `class_position`, `gap_to_leader` | car, driver, class                                            |
| telemetry_samples | `telemetry_samples` | `speed`, `throttle`, `brake`, `fuel_level`    | driver                                                        |

`percentile` maps to `percentile_cont`. Aggregations apply only to numeric fields; the validator rejects `sum` of a position, etc. only where meaningless is declared in the whitelist. Aggregation and window values are checked against enums; `n` is bounded.

### Evaluation

`evaluate(sessionKey, metricId | definition, target)` returns:

```ts
{ value: number | null, samples: number, partial: boolean, status: 'ok' | 'no_data' }
```

- Aggregates ignore NULLs; `samples` is the count of non-null values. `samples = 0` gives `value: null`, `status: 'no_data'`. Fuel columns and rich telemetry for rival cars are NULL or absent, so they report no data without special cases.
- `lastN` orders by time and takes the last N rows before aggregating (subquery with `LIMIT`).
- **In-progress stint.** The open stint row has no `ended_at` and no lap count. `lastStint` and stint filters include it; laps in it are read from `laps` by stint boundaries. The result carries `partial: true` when the open stint contributed.
- **Driver targets.** A driver target matches rows by `driver_id`; rows with a NULL `driver_id` (not yet attributed) are never counted for a driver, so an unresolved occupant reads as less data, not wrong data. A car target counts every row of that car, attributed or not. `lastStint` and `stint: "last"` mean the last stint _that driver drove_ for a driver target, and the car's last stint for a car target.
- **Stints.** `laps` has no stint column; the stint filter matches `stints` by lap number. A stint owns the laps completed after it opened, up to the start of the next stint, because the in lap completes after the pit entry that closes its stint (the simulator wrote stint 1 ending at lap 3 and stint 2 starting at lap 4, so `end_lap` alone orphaned lap 4). The newest stint runs to its `end_lap`; an open stint has no upper bound. No change to the `laps` schema or `CarTracker`'s lap writes. `telemetry_samples` has `driver_id` but no `car_idx`, so it supports driver targets only (the player's car).
- **Pace validity for rivals** reuses the `valid_for_pace` values #6 already writes; this design does not change those rules.
- Statement timeout (a few seconds) and a row cap on windows.
- Only fixed identifiers reach SQL text; every value is a bound parameter.

### Class storage (the chosen answer to the class filter)

New table `session_cars (session_key, car_idx, car_class_id, car_class_name (from `SessionDriver.car_class_short_name`), car_number, team_name, PRIMARY KEY (session_key, car_idx))`, written by `CarTracker` when session info arrives (upsert, through the existing bounded `PersistenceQueue` as a new record kind). Class filters join `session_cars` on `(session_key, car_idx)`. Past sessions can be filtered by class from the point this ships; rows from before it have no class and a class filter returns no data for them (stated, not guessed).

### Persistence and built-ins

Migration `007_metrics.sql`: `metrics` (`id`, `name` unique, `description`, `definition JSONB`, `builtin BOOLEAN`, timestamps) and `session_cars`. Built-ins are seeded at startup, idempotently. They cannot be edited or deleted; the UI offers "clone". Definitions (the builder's calls on the issue's names, so these can be cloned and changed but not edited in place):

| Built-in         | Source    | Field        | Aggregation | Filter and window                  |
| ---------------- | --------- | ------------ | ----------- | ---------------------------------- |
| Average lap time | laps      | `lap_time`   | avg         | `validForPace`, window `all`       |
| Best lap         | laps      | `lap_time`   | min         | `validForPace`, window `all`       |
| Stint average    | laps      | `lap_time`   | avg         | `validForPace`, window `lastStint` |
| Pit time         | pit_stops | `duration_s` | avg         | all stops, window `all`            |

### API and UI

hono-preact loaders and actions, no separate framework:

- Management (create, edit, delete, clone) is gated by `requireEditor`; the results view and evaluation reads are open like the dashboard, so team members without the editor secret can read metrics during a race. Definitions are validated, so reads are safe.
- Metrics page (`/metrics`): list and manage definitions; validation errors shown per field.
- Results view: pick a session (the live one by default, or a past one), a car or driver and a metric, or a table of one metric across all cars of a session (a UI loop over the evaluator). Live use polls on request; there is no push and no background job.
- A JSON endpoint under `/api/metrics` for evaluation, so scripts and a later overlay evaluator can use it.

The exact page layout and the field-level error format are left to the builder.

## Testing

Unit tests for the validator (valid, unknown field, wrong aggregation, out-of-range `n`, injection-shaped strings) and the query builder (snapshot of SQL plus parameters). Integration tests against a disposable database for: each built-in on seeded data, no-data on a rival's fuel, class filter, open-stint `partial`, persistence across restart. `npm run sim` provides the data.

## Left to the builder

Page layout, exact limits (timeout, row cap, `n` bounds), error response shape, and how the results view lists past sessions.

## Open

None.
