# Contract: Explore API

**Status:** Current (explore v1).
**Producer:** server (`apps/server/src/handlers/explore.ts`, `src/entities/explore/`, `src/utils/explore-*.utils.ts`).
**Consumers:** the `/data-explorer` page (`apps/frontend/src/routes/data-explorer/`).
**Design:** `Docs/Specs/data-explorer-view.md`; car picks, the lap-in-stint and lap-distance axes, layers, lap flags and live results: `Docs/Specs/live-session-charts.md`.

Both routes need a signed-in user. Shared types: `packages/types/src/explore.ts`.

## The query

A superset of a metric definition (`metrics-api.md`): the same sources, fields, filters and windows, checked against the same whitelist.

```jsonc
{
  "source": "laps", // laps | stints | pit_stops | car_samples | telemetry_samples
  "field": "lap_time", // the source's fields, as metrics
  "aggregation": "avg", // the field's own, plus first | last on laps, stints and pit_stops
  "p": 0.9, // only with percentile, 0 to 1
  "sessions": ["902:0", "901:0"], // 0 to maxSessions; empty: the caller's newest session
  "filter": { "validForPace": true, "cars": ["player", "ahead", 7] }, // as metrics, with cars for carIdx (below)
  "window": { "kind": "all" }, // as metrics
  "groupBy": ["driver"], // distinct dimensions the source offers (below)
  "axis": "lap", // optional: an axis the source offers
  "rolling": 3, // optional, axis only: 2..50 axis steps, per group
  "cumulative": true, // optional, axis only, not with rolling: a running total per group
  "topK": { "k": 10, "order": "asc" }, // optional, grouped only: the k highest (desc, the default) or lowest groups
  "markers": ["pits", "drivers"], // optional: pits | stints | drivers, on a car's lines along lap or lapDistance
  "reference": { "aggregation": "avg" }, // optional, series only: each line's level by this aggregation (p for percentile)
  "relativeTo": 7, // optional: relative picks around car 7 instead of the caller's (one session)
}
```

- Unknown keys are rejected at every level. Every name is matched against the whitelist; every value is a bound parameter.
- `validForPace` defaults to `true` for `laps.lap_time` when absent; `null` turns it off.
- **Several sessions add `session` as a group** (last, unless `groupBy` names it). It counts toward `maxGroups`.
- `first` and `last` are the value with the earliest and latest time (`completed_at`, `started_at`, `entered_at`). Sample sources do not offer them: over a rolled-up session they would be a tenth of a lap's mean.

| Source              | Dimensions                         | Axes                                |
| ------------------- | ---------------------------------- | ----------------------------------- |
| `laps`              | driver, car, class, stint, session | lap, stint, lapInStint, driverStint |
| `stints`            | driver, car, class, stint, session | stint, driverStint                  |
| `pit_stops`         | driver, car, class, session        | lap                                 |
| `car_samples`       | driver, car, class, session        | lap, lapDistance                    |
| `telemetry_samples` | driver, session                    | lap, lapDistance                    |

- **class** is `session_cars.car_class_id`; a car with no class is a group with a null id.
- **stint** on laps is the stint the lap belongs to, as metrics scope a stint (the in lap is the stint it ends).
- **lap** over samples is the sample's lap; a rolled-up session's unknown lap is no point.
- **driverStint** is the stint's place among its driver's stints in the session (1, 2, …) in start order, counted over all of them before any filter. On laps, the `driver` group is the stint's driver. A step with no rows has no point.
- **lapInStint** is the lap number minus the stint's `start_lap`, stints owned as above: with `groupBy: ["stint"]` each stint is a line from lap 1.
- **lapDistance** is laps plus tenths of a lap: a sample is in the bucket `(lap, floor(lap_dist_pct × 10))`, the grouping of the rollup's per-tenth stats, so a session reads the same before and after its rollup. Buckets widen in tenths until a line has at most `maxPoints`; the aggregation applies within a bucket, and x is the bucket's start in laps. A rolled-up session reads its stats rows; the gap fields read the stored 0.1-lap points (`metrics-api.md`, gap fields). A sample on the frame where the lap counter and the distance wrap separately can land in the neighbouring lap's bucket, as in the stats.

### Car picks

`filter.cars` (the explorer's car filter; `carIdx` is refused) is up to 12 distinct picks, on sources with a car (not `telemetry_samples`):

- **a car index** (0 to 999), only when the query covers one session;
- **a relative pick**: `player`, `ahead`, `behind`, `leader` or `classLeader`, the overlay alias rules worked out on every run in each session: from the live standings, or a finished session's last sampling tick (else each car's last stored point), relative to the caller's car there (their binding's car, else their live view's). `leader` needs no car of the caller's.

Each session reads only the cars its picks named. A relative pick that matched no car is in `unresolved` (below), never an error.

**`relativeTo`** (a car index from 0 to 999, `Docs/Specs/race-control-insights-drawer.md`) works the relative picks out around that car instead of the caller's own; `leader` is the same either way. It needs one session and a relative pick (`400 invalid` otherwise). Car data stays limited to the caller's cars; the cache keys on the whole query, so viewers following different cars get different results. Race Control's Insights drawer sends the car it follows.

### Layers and lap flags

- **Markers** (`pits`, `stints`, `drivers`) need the `lap` or `lapDistance` axis and a car's lines: `groupBy` has `car`, or the query picks cars. They are the lines' cars' pit stops (label `Pit · 34.2 s`), stint starts (`Stint 3`) and new drivers after a car's first (`Driver: <name>`). On `lap` a marker sits at its lap (a new driver at the last lap completed then); on `lapDistance` at the car's place at the time (its last sample, else stats row, at or before it). Field data.
- **A reference** is the same query without `axis`, `rolling`, `cumulative` and `topK`, grouped the same, with the reference's aggregation; each line gets `reference`, null when it has no data.
- **Lap flags:** a `laps` series along `lap` or `lapInStint` whose points are single laps of one car (grouped by car, driver or stint, or one picked car; no rolling or running total) carries `flags` on its points: `in_lap`, `out_lap` (from `laps.exclusions`), `invalid` (not valid for pace). The page hides them (a gap) or draws them hollow (`?flags=hollow`); the query keeps every lap.

## Shape

| Query             | Shape    | Body                                                                                                                                             |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| no axis, no group | `value`  | `{ value, samples }`                                                                                                                             |
| a group, no axis  | `rows`   | `{ rows: [{ groups, value, samples }] }`, ranked by value (`topK.order`, else best first), nulls last                                            |
| an axis           | `series` | `{ series: [{ groups, points: [{ x, y, flags? }], carIdx?, pick?, reference? }], markers? }`, lines ranked by their overall value, points by `x` |

Every result also carries:

- `shape`;
- `cut`: `{ rows?: { shown, total } }`, `{ lines?: { shown, total }, points?: n }` (lines whose points were cut), present only when something was cut;
- `carDataLimited`: a car-data field met a session where the caller sees only their own cars;
- `sessions`: the keys it ran over;
- `ms`: the run time on the server;
- `unresolved`: `[{ pick, sessionKey, reason }]`, relative picks that matched no car: `no_car` (the caller has none there) or `none` (e.g. no car ahead of the leader);
- `live`: a session in it is live, so the page fetches it again on `explore:changed` (Live results);
- `versions`: `{ <sessionKey>: { <kind>: n } }`, each live session's versions of the kinds the query reads, when it was computed.

A series line also carries `carIdx` when it is one car's (a car group, or the one car the picks name), with `pick`, the relative picks that chose it; `markers` are `[{ kind, sessionKey, carIdx, x, label }]` in `x` order.

`groups` holds one `{ dimension, id, label }` per group, in `groupBy` order then `session`:

- **driver:** the driver's name, else the id;
- **car:** `#<number> <team>`, from that row's session, else `Car <idx>`;
- **class:** the class name, `No class` for a null id;
- **stint:** `Stint <n>`;
- **session:** `<track> · <day> <month> · <session type>` (the type is left out when unknown), plus the sub-session id when two sessions in the result share that label.

**Best first.** With no `topK`, rows and lines are ranked, and cut, lowest first for `avg`, `min`, `max`, `percentile`, `first` and `last` of `lap_time`, `duration_s`, `position`, `class_position` and `gap_to_leader`, and for `stddev` of `lap_time`; highest first for everything else, `count` and `sum` included. This replaced "descending" without a major version (`Docs/Specs/data-explorer-best-first.md`): the only consumer is the web app, shipped in the same image as the server.

**No data is `null`, never 0:** a value, a row's value and a point's `y`. A series is sparse: an axis step with no rows has no point.

## Limits

From the server's `explore` config section; the catalogue repeats them.

| Limit                                                                | Default | When exceeded                                                     |
| -------------------------------------------------------------------- | ------- | ----------------------------------------------------------------- |
| `maxSessions`                                                        | 3       | `400 invalid`                                                     |
| `maxGroups` (session included)                                       | 2       | `400 invalid`                                                     |
| `maxLines`                                                           | 20      | `topK.k` above it is `400 invalid`                                |
| `defaultLines`                                                       | 10      | lines shown without `topK`; the rest are cut, reported            |
| `maxRows`                                                            | 200     | cut, reported                                                     |
| `maxPoints` per line                                                 | 1,000   | cut, reported                                                     |
| `timeoutMs`                                                          | 30,000  | `504 timeout`                                                     |
| `perUser` running queries                                            | 2       | the rest wait their turn (a shared, cached result does not count) |
| car picks                                                            | 12      | `400 invalid`                                                     |
| `live.timeoutMs` (a query over a live session, on its own pool of 2) | 5,000   | `504 timeout`                                                     |
| `live.signalMs`                                                      | 2,000   | `explore:changed` merged to one per session per interval          |
| `live.sampleRefetchMs` (as `sampleRefetchMs` in the catalogue)       | 10,000  | the page fetches a result over samples at most this often         |
| `live.cacheEntries`                                                  | 200     | the least recently used result is dropped                         |

## Access

- Each session goes through the caller's bindings (`session-bindings.md`). A session they may not see answers `404 not_found`, as one that does not exist.
- A car-data field (`laps.fuel_used`, `pit_stops.fuel_added`, the telemetry fields) reads only the caller's cars in each session; other cars' rows drop out, so a rival's fuel is no data. An admin sees every car.
- With empty `sessions` and no sessions at all: `404 not_found`, "No sessions yet".
- Relative picks, markers and the gap fields are field data: every car of a session the caller may see. Fuel for `ahead` is no data unless it is the caller's car.

## Live results

A result whose sessions include a live session is live (`live: true`).

**The signal comes after the data.** After the persistence queue commits a batch, each live session it wrote moves a version per kind: `laps`, `stints`, `pit_stops`, `occupancy`, `car_samples` (the gap fields included), `telemetry_samples`. The server then sends to the session's `explore:<sessionKey>` room (`browser-feed.md`):

```jsonc
{
  "type": "explore:changed",
  "details": { "sessionKey": "902:0", "versions": { "laps": 12, "stints": 2, "…": 0 } },
}
```

- At once for a session's first change, then at most every `live.signalMs`, the last change always sent; a session's end moves every kind and is sent at once. An empty room hears nothing (the versions still move). An ended session's versions are kept 10 minutes.
- A batch put back for an outage, or dropped for bad data, moves nothing: no signal, and the page keeps its result.
- A browser joins with `explore:subscribe` (signed in, bound to a live session; the reply is `{ liveSessionKey }`, as for the other feeds) and leaves with `explore:unsubscribe`.

**The page fetches again** (`POST /api/v1/explore` with the query on screen) when a kind the query reads moved past the result's `versions`: `kindsOf(query)` in `packages/types` gives the source's kind, `stints` for a stint group, axis, filter or window, and the markers' kinds. A query over samples only fetches at most every `sampleRefetchMs`; one fetch runs at a time; a hidden tab fetches once when shown again; joining the room (or re-joining after a reconnect) fetches once.

**A shared cache.** A result is kept under its query, the caller's car access, the resolved picks and its versions: viewers asking the same, at the same versions, get the same result without a run, and the per-user limit counts only runs. A finished session's results stay until dropped (least recently used).

## Routes

### `POST /api/v1/explore`

Body `{ "query": { … } }`. Answers `200` with the result.

### `GET /api/v1/explore/catalogue`

What the page may offer, generated from the whitelist. It carries names only: what each source, field, dimension, axis, aggregation and marker means, and its unit, lives in `packages/types/src/explore-fields.ts` (checked against the whitelist by `apps/server/src/utils/explore-fields.test.ts`) and is shown at `/data-explorer/reference`.

```jsonc
{
  "sources": [
    {
      "name": "laps",
      "fields": [
        { "name": "fuel_used", "aggregations": ["avg", "…", "first", "last"], "carData": true },
      ],
      "filters": ["carClass", "cars", "driverId", "stint", "validForPace", "validForFuel"],
      "dimensions": ["driver", "car", "class", "stint", "session"],
      "axes": ["lap", "stint", "lapInStint", "driverStint"],
      "stintWindow": true, // the lastStint window applies
    },
  ],
  "limits": {
    "maxSessions": 3,
    "maxGroups": 2,
    "maxLines": 20,
    "defaultLines": 10,
    "maxRows": 200,
    "maxPoints": 1000,
    "sampleRefetchMs": 10000,
  },
}
```

## Errors

As metrics (`MetricError`): `{ message, details: { code, errors } }`.

| Status | `code`        | When                                                                                                                                                                                                                                                                                                                                    |
| ------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid`     | the query fails validation; `errors` names each problem by path (`groupBy.0`, `topK.k`, `sessions.1`). Among them: `filter.carIdx` (use `cars`), more than 12 picks, a specific car over several sessions, an axis the source does not offer, `markers` off `lap`/`lapDistance` or without a car's lines, a `reference` without an axis |
| 404    | `not_found`   | no sessions yet (a session the caller may not see is a plain 404, `Session not found`)                                                                                                                                                                                                                                                  |
| 503    | `unavailable` | the database cannot be reached                                                                                                                                                                                                                                                                                                          |
| 504    | `timeout`     | the query ran past `timeoutMs` (`live.timeoutMs` over a live session)                                                                                                                                                                                                                                                                   |
