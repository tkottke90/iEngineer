# Contract: Metrics API

**Status:** Current (metrics v1).
**Producer:** hub (`apps/hub-server/src/metrics/`).
**Consumers:** the `/metrics` pages, and scripts. Overlays do not consume it yet (deferred, see `Docs/Specs/configurable-metrics.md`).
**Design:** `Docs/Specs/configurable-metrics.md`.

Reads are open like the dashboard. Writes (`POST`, `PUT`, `DELETE`) need the editor cookie, as `/api/overlays/*` does: `403` when `HUB_SECRET` is not set, `401` when the cookie is missing.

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
}
```

- Unknown keys are rejected at every level. Names are matched against a fixed whitelist; every value is a bound SQL parameter.
- `validForPace` defaults to `true` for `laps.lap_time` when absent. Send `null` to turn the filter off.
- A stint owns the laps completed after it opened, up to the start of the next stint, so the in lap belongs to the stint it ended. The newest stint runs to its `end_lap`, or without limit while it is open.
- `telemetry_samples` is the player's car only: it takes `driverId`, never `carIdx`.

| Source              | Fields                                              | Filters                                                                   |
| ------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| `laps`              | `lap_time`, `fuel_used`                             | `carClass`, `carIdx`, `driverId`, `stint`, `validForPace`, `validForFuel` |
| `stints`            | `laps`, `duration` (an open stint counts up to now) | `carClass`, `carIdx`, `driverId`                                          |
| `pit_stops`         | `duration_s`, `fuel_added`                          | `carClass`, `carIdx`, `driverId`                                          |
| `car_samples`       | `position`, `class_position`, `gap_to_leader`       | `carClass`, `carIdx`, `driverId`                                          |
| `telemetry_samples` | `speed`, `throttle`, `brake`, `fuel_level`          | `driverId`                                                                |

`sum` does not apply to positions, speeds, throttle, brake or fuel level.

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

`MetricRow` is `{ id, name, description, definition, builtin, createdAt, updatedAt }`. Names are unique, 1 to 80 characters.

An evaluation returns:

| Field     | Meaning                                                           |
| --------- | ----------------------------------------------------------------- |
| `value`   | The aggregate, or `null` for no data.                             |
| `samples` | The number of non-null values used.                               |
| `partial` | The stint in progress contributed, so the value can still change. |
| `status`  | `ok` or `no_data`.                                                |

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
