# Contract: Explore API

**Status:** Current (explore v1).
**Producer:** server (`apps/server/src/handlers/explore.ts`, `src/entities/explore/`, `src/utils/explore-*.utils.ts`).
**Consumers:** the `/data-explorer` page (`apps/frontend/src/routes/data-explorer/`).
**Design:** `Docs/Specs/data-explorer-view.md`.

Both routes need a signed-in user. Shared types: `packages/types/src/explore.ts`.

## The query

A superset of a metric definition (`metrics-api.md`): the same sources, fields, filters and windows, checked against the same whitelist.

```jsonc
{
  "source": "laps",                    // laps | stints | pit_stops | car_samples | telemetry_samples
  "field": "lap_time",                 // the source's fields, as metrics
  "aggregation": "avg",                // the field's own, plus first | last on laps, stints and pit_stops
  "p": 0.9,                            // only with percentile, 0 to 1
  "sessions": ["902:0", "901:0"],      // 0 to maxSessions; empty: the caller's newest session
  "filter": { "validForPace": true },  // as metrics
  "window": { "kind": "all" },         // as metrics
  "groupBy": ["driver"],               // distinct dimensions the source offers (below)
  "axis": "lap",                       // optional: an axis the source offers
  "rolling": 3,                        // optional, axis only: 2..50 axis steps, per group
  "cumulative": true,                  // optional, axis only, not with rolling: a running total per group
  "topK": { "k": 10, "order": "asc" }  // optional, grouped only: the k highest (desc, the default) or lowest groups
}
```

- Unknown keys are rejected at every level. Every name is matched against the whitelist; every value is a bound parameter.
- `validForPace` defaults to `true` for `laps.lap_time` when absent; `null` turns it off.
- **Several sessions add `session` as a group** (last, unless `groupBy` names it). It counts toward `maxGroups`.
- `first` and `last` are the value with the earliest and latest time (`completed_at`, `started_at`, `entered_at`). Sample sources do not offer them: over a rolled-up session they would be a tenth of a lap's mean.

| Source | Dimensions | Axes |
| --- | --- | --- |
| `laps` | driver, car, class, stint, session | lap, stint |
| `stints` | driver, car, class, stint, session | stint |
| `pit_stops` | driver, car, class, session | lap |
| `car_samples` | driver, car, class, session | lap |
| `telemetry_samples` | driver, session | lap |

- **class** is `session_cars.car_class_id`; a car with no class is a group with a null id.
- **stint** on laps is the stint the lap belongs to, as metrics scope a stint (the in lap is the stint it ends).
- **lap** over samples is the sample's lap; a rolled-up session's unknown lap is no point.

## Shape

| Query | Shape | Body |
| --- | --- | --- |
| no axis, no group | `value` | `{ value, samples }` |
| a group, no axis | `rows` | `{ rows: [{ groups, value, samples }] }`, ranked by value (`topK.order`, else descending), nulls last |
| an axis | `series` | `{ series: [{ groups, points: [{ x, y }] }] }`, lines ranked by their overall value, points by `x` |

Every result also carries:
- `shape`;
- `cut`: `{ rows?: { shown, total } }`, `{ lines?: { shown, total }, points?: n }` (lines whose points were cut), present only when something was cut;
- `carDataLimited`: a car-data field met a session where the caller sees only their own cars;
- `sessions`: the keys it ran over;
- `ms`: the run time on the server.

`groups` holds one `{ dimension, id, label }` per group, in `groupBy` order then `session`:
- **driver:** the driver's name, else the id;
- **car:** `#<number> <team>`, from that row's session, else `Car <idx>`;
- **class:** the class name, `No class` for a null id;
- **stint:** `Stint <n>`;
- **session:** `<track> · <day> <month>`, plus the sub-session id when two sessions in the result share that label.

**No data is `null`, never 0:** a value, a row's value and a point's `y`. A series is sparse: an axis step with no rows has no point.

## Limits

From the server's `explore` config section; the catalogue repeats them.

| Limit | Default | When exceeded |
| --- | --- | --- |
| `maxSessions` | 3 | `400 invalid` |
| `maxGroups` (session included) | 2 | `400 invalid` |
| `maxLines` | 20 | `topK.k` above it is `400 invalid` |
| `defaultLines` | 10 | lines shown without `topK`; the rest are cut, reported |
| `maxRows` | 200 | cut, reported |
| `maxPoints` per line | 1,000 | cut, reported |
| `timeoutMs` | 30,000 | `504 timeout` |
| `perUser` running queries | 2 | the rest wait their turn |

## Access

- Each session goes through the caller's bindings (`session-bindings.md`). A session they may not see answers `404 not_found`, as one that does not exist.
- A car-data field (`laps.fuel_used`, `pit_stops.fuel_added`, the telemetry fields) reads only the caller's cars in each session; other cars' rows drop out, so a rival's fuel is no data. An admin sees every car.
- With empty `sessions` and no sessions at all: `404 not_found`, "No sessions yet".

## Routes

### `POST /api/v1/explore`

Body `{ "query": { … } }`. Answers `200` with the result.

### `GET /api/v1/explore/catalogue`

What the page may offer, generated from the whitelist:

```jsonc
{
  "sources": [
    {
      "name": "laps",
      "fields": [{ "name": "fuel_used", "aggregations": ["avg", "…", "first", "last"], "carData": true }],
      "filters": ["carClass", "carIdx", "driverId", "stint", "validForPace", "validForFuel"],
      "dimensions": ["driver", "car", "class", "stint", "session"],
      "axes": ["lap", "stint"],
      "stintWindow": true // the lastStint window applies
    }
  ],
  "limits": { "maxSessions": 3, "maxGroups": 2, "maxLines": 20, "defaultLines": 10, "maxRows": 200, "maxPoints": 1000 }
}
```

## Errors

As metrics (`MetricError`): `{ message, details: { code, errors } }`.

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid` | the query fails validation; `errors` names each problem by path (`groupBy.0`, `topK.k`, `sessions.1`) |
| 404 | `not_found` | no sessions yet (a session the caller may not see is a plain 404, `Session not found`) |
| 503 | `unavailable` | the database cannot be reached |
| 504 | `timeout` | the query ran past `timeoutMs` |
