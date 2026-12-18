# Contract: Metrics API

**Status:** Current (metrics v1).
**Producer:** hub (`apps/hub-server/src/metrics/`).
**Consumers:** the `/metrics` pages, scripts, and the overlay evaluator (metrics with `exposed: true`; see `overlay-metrics.md`).
**Design:** `Docs/Specs/configurable-metrics.md`.

Reads and writes (`POST`, `PUT`, `DELETE`) are unauthenticated and LAN-only until RBAC lands.

## Definition

```jsonc
{
  "source": "laps", // laps | stints | pit_stops | car_samples | telemetry_samples
  "field": "lap_time", // from the source's whitelist (below)
  "aggregation": "avg", // avg | min | max | sum | count | percentile
  "p": 0.9, // only with percentile, 0 to 1
  "filter": {
    "carClass": 3, // car_class_id, resolved through session_cars
    "carIdx": 4,
    "driverId": "841653",
    "stint": 2, // a stint number, or "last" (laps only)
    "validForPace": true, // laps only
    "validForFuel": null, // laps only
  },
  "window": { "kind": "all" }, // all | { "kind": "lastN", "n": 1..1000 } | { "kind": "lastStint" } (laps only)
  // Optional, series only. Absent means a single value.
  "shape": "series", // value | series
  "groupBy": "lap", // lap | stint
  "rolling": 5, // 2..50, groupBy lap only: each point aggregates laps x-4 … x
  "limit": 60, // 1..200 (default 60): the newest points are kept
}
```

- Unknown keys are rejected at every level. Names are matched against a fixed whitelist; every value is a bound SQL parameter.
- `validForPace` defaults to `true` for `laps.lap_time` when absent. Send `null` to turn the filter off.
- A stint owns the laps completed after it opened, up to the start of the next stint, so the in lap belongs to the stint it ended. The newest stint runs to its `end_lap`, or without limit while it is open.
- `telemetry_samples` is the player's car only: it takes `driverId`, never `carIdx`.

### Series

A series definition gives one point per lap or per stint instead of one value.

- Available on `laps` (by `lap` or `stint`) and `stints` (by `stint`). Other sources are rejected.
- `rolling` is allowed only with `groupBy: lap`, and not with the `lastStint` window or a `stint` filter. A series by stint takes every stint (the `all` window, no `stint` filter).
- **Sparse.** A lap or stint with no non-null value has no point, so a pit stop leaves a gap and is never bridged. A rolling window is by lap number, not by row count, so a pit stop shortens a window or leaves no point.
- `x` is the lap number, or the **car's** stint number (a driver target gets the stint numbers of the car, not a count of their own). A series by stint carries `driverId` on each point.
- `partial` is true when the newest point comes from the open stint.

| Source              | Fields                                                                                                          | Filters                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `laps`              | `lap_time`, `fuel_used`                                                                                         | `carClass`, `carIdx`, `driverId`, `stint`, `validForPace`, `validForFuel` |
| `stints`            | `laps`, `duration` (an open stint counts up to now)                                                             | `carClass`, `carIdx`, `driverId`                                          |
| `pit_stops`         | `duration_s`, `fuel_added`                                                                                      | `carClass`, `carIdx`, `driverId`                                          |
| `car_samples`       | `position`, `class_position`, `gap_to_leader`, `gap_ahead`, `gap_behind`, `class_gap_ahead`, `class_gap_behind` | `carClass`, `carIdx`, `driverId`                                          |
| `telemetry_samples` | `speed`, `throttle`, `brake`, `fuel_level`                                                                      | `driverId`                                                                |

`sum` and `stddev` (the sample standard deviation, `stddev_samp`) do not apply to positions, speeds, throttle, brake or fuel level. `stddev` of one value is no data.

**The gap fields** (`Docs/Specs/live-session-charts.md` §1) are field data. Within one sampling tick (all cars share its `ts`), `gap_ahead` is the car's `gap_to_leader` minus that of the car one `position` ahead, and `gap_behind` the car behind's minus the car's own; `class_gap_ahead` and `class_gap_behind` do the same by `class_position` among cars of the same class (`session_cars.car_class_id`; no class is a class of its own). A negative difference is 0; a missing gap or neighbour is null; when two cars share a place the higher `car_idx` is the neighbour. A rolled-up session has no per-tenth stats for them and reads the stored 0.1-lap points (`car_sample_buckets`, each the mean of the raw gaps in its bucket): `avg` at 0.1-lap width on the explorer's lap-distance axis is exact; anything else (`min` or `max` there, wider buckets, the lap axis, a value) aggregates those means. A stored point has no driver, so a driver filter or group finds no rolled-up gap.

## Targets and semantics

A request names the session and one target. The target overrides the definition's own `carIdx` / `driverId`.

- A **car** target counts every row of that car, attributed or not.
- A **driver** target counts only rows whose `driver_id` matches. Rows not yet attributed (NULL) are never counted for a driver.
- For a driver target, "last stint" is the last stint that driver drove.
- NULLs are ignored. When nothing is left the result is **no data** (`value: null`), never 0. A rival's fuel and rich telemetry are no-data by this rule.
- Class is stored from the session YAML as it is seen (`session_cars`). Sessions recorded before it shipped have no class, so a class filter returns no data for them.

## Endpoints

| Route                                                 | Response                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /api/metrics`                                    | `{ metrics: MetricRow[] }`. Built-ins first.                                                                           |
| `GET /api/metrics/sessions?limit=`                    | `{ live: string \| null, sessions: [{ sessionKey, trackName, sessionType, startedAt, endedAt }] }`, newest first.      |
| `GET /api/metrics/sessions/:key/targets`              | `{ cars: [{ carIdx, carNumber, teamName, carClassId, carClassName }], drivers: [{ driverId, driverName, carIdxs }] }`. |
| `GET /api/metrics/:id/evaluate?session=&car=&driver=` | `{ metricId, sessionKey, target, value, samples, partial, status }`. `session` defaults to the live session.           |
| `POST /api/metrics`                                   | `201` with the `MetricRow`. Body `{ name, description?, definition }`.                                                 |
| `PUT /api/metrics/:id`                                | The updated `MetricRow`. Built-ins are `403`.                                                                          |
| `DELETE /api/metrics/:id`                             | `204`. Built-ins are `403`.                                                                                            |
| `POST /api/metrics/:id/clone`                         | `201` with a copy named `<name> copy`, `<name> copy 2`, …; always editable.                                            |

`MetricRow` is `{ id, name, description, definition, builtin, exposed, slug, createdAt, updatedAt }`. Names are unique, 1 to 80 characters.

`exposed` offers the metric to overlays under `slug` (`metrics.<slug>`; lowercase letters, digits and underscores, starting with a letter, 40 at most; unique). `POST` and `PUT` accept `exposed` and `slug`. A slug defaults from the name when a metric is exposed without one. A metric cannot be exposed while its definition has `filter.carIdx` or `filter.driverId`: the alias supplies who it is about (error path `exposed`). A slug clash is a `conflict` on the `slug` path. Built-ins are seeded exposed with the slugs `avg_lap`, `best_lap`, `stint_avg` and `pit_time`.

An evaluation of a value metric returns:

| Field     | Meaning                                                           |
| --------- | ----------------------------------------------------------------- |
| `value`   | The aggregate, or `null` for no data.                             |
| `samples` | The number of non-null values used.                               |
| `partial` | The stint in progress contributed, so the value can still change. |
| `status`  | `ok` or `no_data`.                                                |

A series metric returns `{ metricId, sessionKey, target, points, partial, status }`: `points` is `[{ x, y, driverId? }]`, oldest first, and `status` is `ok` or `no_data` (no points).

## Errors

`{ "error": string, "code": string, "errors"?: { [path]: string } }`. `errors` holds field-level problems keyed by path (`name`, `definition.field`, `definition.filter.carClass`, `definition.window.n`, …), all of them at once.

| Code          | Status                       |
| ------------- | ---------------------------- |
| `invalid`     | 400                          |
| `builtin`     | 403                          |
| `not_found`   | 404                          |
| `conflict`    | 409 (duplicate name)         |
| `unavailable` | 503 (database not reachable) |
| `timeout`     | 504 (statement exceeded 3 s) |

## Isolation from the live path

Evaluation and reads run on their own pool (2 connections, 3 s statement timeout), apart from the persistence writer and the overlay store. They run only on request: nothing computes a metric on the ingestion path, and nothing here is on the dashboard's or the overlays' hot path. A database outage turns these routes into `503` and affects nothing else.

## Server (`apps/server`)

`apps/server`, the hub's replacement, serves the same definitions, semantics and response bodies (design: `Docs/Specs/server-metrics.md`). Changes from the hub:

- **Prefix.** The routes are under `/api/v1/metrics` (`GET /api/v1/metrics`, `GET /api/v1/metrics/:id/evaluate`, ...).
- **Sign-in.** Every route, reads included, needs a signed-in user. Without one the answer is `401 { "message": "Sign in required" }`, and with authentication unconfigured every request gets that answer.
- **Error body.** Errors use the server's format, with the same codes and statuses as the table above:

  ```jsonc
  {
    "message": "the metric is not valid",
    "details": { "code": "invalid", "errors": { "definition.field": "..." } },
  }
  ```

  A `503` (`unavailable`) or `504` (`timeout`) keeps its message, so a client can show it.

- **Driving time.** `GET /api/v1/metrics/sessions/:key/cars/:carIdx/drivers` returns `{ sessionKey, carIdx, drivers }`. `drivers` is `[{ driverId, driverName, seconds, stints, laps }]`, most time first, from the occupancy timeline; an open occupancy counts up to now, and time when nobody could be identified has `driverId: null`. A car with no occupancy gives `drivers: []`. A `carIdx` that is not an integer of 0 or more is a 400 (`invalid`, `car must be an integer`).
- **Isolation.** Evaluation, reads and writes share the metrics pool: 2 connections and a 3 s statement timeout, apart from persistence.
- **Finished sessions' samples** (Docs/Specs/data-retention.md). Once a session's samples have rolled up (`sessions.samples_rolled_up_at`), a `car_samples` or `telemetry_samples` metric reads its stats rows (`car_sample_stats`, `telemetry_sample_stats`: count, sum, min and max per car, lap, tenth of a lap and driver) instead of the raw samples, which are deleted after `pipeline.persistence.retentionDays`. Filters and the car-data restriction are unchanged.
  - `avg`, `min`, `max` and `count`, and `samples`, are the same as over the raw samples (an `avg` up to floating-point rounding of its sum).
  - `percentile` is taken over the stats rows' means, about one per tenth of a lap, so it can differ slightly from the raw samples'.
  - A `lastN` window counts stats rows (about a tenth of a lap each), newest first, rather than samples.

## Owned metrics and the Metric Builder (`apps/server`)

Design: `Docs/Specs/metric-builder.md`. This replaces the hub's global metrics and its `exposed` switch for `apps/server`.

**Ownership.**

- Every metric is a built-in (no owner, read-only, everyone reads it) or one user's own.
- The caller lists, reads, evaluates and copies the built-ins and their own metrics, and creates, edits and deletes their own. Another user's metric is `404`, as a missing one. Admins get no special access: metrics are personal, like overlays.
- Names (1 to 80 characters) and slugs are unique per owner; two users may each have `best`. A user's slug is required (it defaults from the name), template-safe (`^[a-z][a-z0-9_]{0,39}$`), and never a built-in's (`avg_lap`, `best_lap`, `stint_avg`, `pit_time`).
- A user's definition names no car or driver (`filter.carIdx`, `filter.driverId`): an overlay alias picks who it is about. Error paths `definition.filter.carIdx` and `definition.filter.driverId`.
- A user has at most `metrics.maxPerUser` metrics (25 by default); the next save is `409 limit`.

**`MetricRow`** is `{ id, name, description, definition, builtin, slug, userId, owned, createdAt, updatedAt }`: `userId` is the owner (`null` for a built-in), `owned` is true for the caller's own. There is no `exposed`: every saved metric is available to its owner's overlays (`overlays.md`).

**Routes,** in addition to the table above:

| Route                                                   | Response                                                                                                                                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/metrics/:id`                               | The `MetricRow`: a built-in or one of the caller's own.                                                                                                                                   |
| `GET /api/v1/metrics/:id/evaluate?target=mine&session=` | The metric for the caller's own car in the session: the car they are bound to, else their live membership's. With no car there, `no_data` (`value: null`, or no points) and `target: {}`. |
| `POST /api/v1/metrics/:id/clone`                        | `201` with the caller's copy, named `<name> (copy)`, `(copy 2)`, … with the slug `<slug>_copy`, `_copy2`, ….                                                                              |

`POST` and `PUT` take `{ name, description?, definition, slug? }`.

**Errors,** in addition to the table above: `409 limit` (the owner has `maxPerUser` metrics); `409 conflict` names the field that clashed among the owner's metrics (`errors.name` or `errors.slug`).

**Definition additions.**

- `aggregation` may be `first` or `last` on `laps`, `stints` and `pit_stops`: the value with the earliest or latest time (`completed_at`, `started_at`, `entered_at`). Not on sample sources, where a rolled-up session would give a tenth of a lap's mean.
- `cumulative: true` (series only, not with `rolling`): each point is the running total of the points up to it, taken over the whole series before `limit` keeps the newest, so the last point is the true total.
- Series axes:

  | Source              | `groupBy`      |
  | ------------------- | -------------- |
  | `laps`              | `lap`, `stint` |
  | `stints`            | `stint`        |
  | `pit_stops`         | `lap`          |
  | `car_samples`       | `lap`          |
  | `telemetry_samples` | `lap`          |

  Over samples, a lap with no samples (or a rolled-up session's unknown lap) has no point; a rolled-up session reads its stats rows by lap.

**Saving from the Data Explorer.** The page turns an explorer query (`explore-api.md`) into a definition with `queryToDefinition` (`packages/types/src/metric-query.ts`): the sessions and the car and driver filters are left out, no axis is a value, an axis is a series (`limit: 60`), and a grouped query cannot be saved yet. `definitionToQuery` turns a metric back into a query over the caller's newest session.

## Who sees which session (`apps/server`)

Design: `Docs/Specs/session-bindings.md`.

**Sessions.**

- A user sees only the sessions they are bound to (`user_sessions`); an admin (`auth.adminGroup`) sees all of them.
- `GET /api/v1/metrics/sessions` lists only those sessions.
- Its `live` is the caller's own live session: the oldest live session they are bound to (an admin's too, as in `browser-feed.md`), else `null`. With several sessions live (`Docs/Specs/concurrent-sessions.md`), another user's live session is never `live`.
- On `apps/server`, `/sessions/:key/targets` also gives `yourCar`: the caller's car in that session (their binding, else their live view), or `null`. The Metrics and Field pages use it for "Your car" (`Docs/Specs/metric-field-values.md`).
- `/sessions/:key/targets`, `/sessions/:key/cars/:carIdx/drivers` and `/:id/evaluate?session=` answer 404 `{ "message": "Session not found" }` for a session the caller may not see. That is the same answer as for a missing session.
- `/:id/evaluate` without `session` evaluates for the caller's live session, else for their newest session.

**Car data.**

- Car-data fields are limited to the caller's cars in the session: `laps.fuel_used`, `pit_stops.fuel_added`, and every `telemetry_samples` field.
- Other cars' rows drop out, so their result is no data (`null`), never 0.
- `telemetry_samples` has no car column, so a sample counts when its driver drove one of the caller's cars (`car_occupancy`).
- Admins read every car.
