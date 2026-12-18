# Contract: Session Explorer Feed

**Status:** Current (explorer v1).
**Producer:** hub (`apps/hub-server/src/explorer/`, loader in `src/pages/explorer/index.server.ts`).
**Consumer:** the explorer page at `/explorer` (`src/pages/explorer/`).
**Type:** `ExplorerSlice` in `packages/types/src/explorer.ts`.
**Design:** `Docs/Specs/session-explorer.md`.

Reads are open, like the dashboard. Redis is not involved.

## Transport

A `route.liveLoader` on the `explorer` signal channel (`realtime/channels.ts`), delivered over SSE like the dashboard feed. The loader reads `ctx.location.searchParams`, so a change of query string (a new car, point or axis) re-runs it, and every publish to the channel re-runs it with the current query. The page needs no second request or action.

- **Publishing.** A background refresher rebuilds the live session's snapshot and then publishes once. It rebuilds at most every **5 s**, on a lap, pit stop, session or session-event change, and at least every **10 s** while the hub runs. Telemetry frames never trigger it.
- **Loading.** The loader slices the in-memory snapshot. It never queries PostgreSQL for the live session. A finished session is built once from PostgreSQL on first request, kept (the three most recent), and never refreshed. Once its samples have rolled up (`sessions.samples_rolled_up_at`, Docs/Specs/data-retention.md), its series come from its stored 0.1-lap points (`car_sample_buckets`), which are the points the raw samples gave, so its slices do not change when the raw samples are deleted after `pipeline.persistence.retentionDays`. Metric reference lines are evaluated through a cache (10 s live, none once the session is complete); a stale value is served while one refresh runs, so a push never waits on the database after the first read.
- **Own pool.** All reads use `explorer/pool.ts` (two connections, 3 s statement timeout), apart from the persistence queue, the overlay store and the metrics page.

## Query

| Param | Values | Default |
| --- | --- | --- |
| `session` | a session key | the live session, else the newest stored |
| `cars` | comma list of `car_idx`, at most 12 | the player's car (live) or the first car with laps |
| `drivers` | comma list of driver ids, at most 12 | all |
| `point` | `lap_time`, `fuel_used`, `position`, `class_position`, `gap_to_leader`, `gap_ahead`, `gap_behind` | `lap_time` |
| `axis` | `session` (x is lap) or `stint` (x is lap in stint) | `session` |
| `scope` | `overall` or `class`, for `gap_ahead` and `gap_behind` | `overall` |
| `metric` | a metric id; offered only when its source and field match the point | none |
| `lines` | most stint lines drawn (stint axis), up to 60 | 12, newest first |

Unknown or out-of-range values fall back to their defaults; nothing in the query is ever interpolated into SQL.

## Slice

`ExplorerSlice` is a complete snapshot, not a diff; the client replaces its state on every push.

- `state`: `ok`, `empty` (no session or no data yet), or `unavailable` (the database could not be reached and nothing is cached).
- `live`, `stale`, `builtAt`: `stale` is true when the last rebuild failed and the data is the previous good one.
- `cars`, `drivers`, `sessions`, `liveSessionKey`: for the pickers.
- `lines`: each `{ id, carIdx, driverId, stintNo, points }`; a point is `{ x, y, lap?, flags?, otherCarIdx? }`.
- `stints`, `occupancy`, `pitStops`: of the selected cars, for the overlays on the chart.
- `metrics`, `metricLines`, `metricNote`: the metrics offered, and the chosen one evaluated per driver (or per car when no driver is chosen), with its sample count and whether the open stint contributed.

## Semantics

- **Null is a gap.** A missing value is `y: null`, never 0. The chart ends the path there and hatches a strip. A line with no value at all is named under the chart.
- **Fractional-lap axis.** A sample's x is laps completed plus the fraction of the lap (`car_samples.lap` + `lap_dist_pct`), kept monotonic across the frame where the counter and the distance wrap. A sample without a distance has no x and is dropped. A lap time or fuel use sits at the integer x of the lap it ended. On the stint axis x is reduced by the stint's `start_lap`.
- **Stint ownership.** A stint owns the laps completed after it opened, up to the start of the next stint, so the in lap belongs to the stint it ended (as in `metrics-api.md`).
- **Gap to the car ahead or behind.** Within one sampling tick (all cars share the tick's `ts`), the gap is the car's `gap_to_leader` minus that of the car one position away, by `position` or, within the same class, by `class_position`. A missing gap or neighbour is null; a negative difference clamps to 0 (the overlay `interval` rule).
- **Lap flags.** `in_lap`, `out_lap` (from `laps.exclusions`) and `invalid` (not valid for pace) are returned on the point. The chart hides them unless asked, then draws them hollow.
- **Resolution.** The cache keeps 0.1-lap buckets per car (last value for positions, mean for gaps). A session-axis response is re-bucketed to at most 1000 points per series.
- **Rows without a car.** Laps and pit stops written before multi-driver tracking (`car_idx = -1`) cannot be placed on a car and are not shown.
- Fuel per lap exists only for the player's car; a rival's line has no data.

## Degraded states

- Database down with a cached snapshot: the last good data with `stale: true`; the dashboard and ingestion are unaffected.
- Database down with nothing cached: `state: unavailable`.
- A metric that fails or has no data produces a `metricNote`, never a failed page.

## Server (`apps/server`)

`apps/server`, the hub's replacement, serves the same slices, query, semantics and degraded states (design: `Docs/Specs/server-explorer-feed.md`). Changes from the hub:

- **Transport.** It is a signal followed by a fetch, over the server's WebSocket at `/ws` and HTTP:
  1. Send `{ "type": "explorer:subscribe" }`. A signed-in socket receives `explorer:subscribe:reply` with `{ details: { liveSessionKey } }`; an anonymous one receives `system:error:unauthorized` and is not subscribed.
  2. After each rebuild of the live session, subscribers receive `{ "type": "explorer:changed", "details": { "sessionKey", "builtAt", "stale" } }`. A client showing that session refetches; a client showing a finished session can ignore it.
  3. `GET /api/v1/explorer?session=&cars=&drivers=&point=&axis=&scope=&metric=&lines=` returns the `ExplorerSlice`. It always answers 200: a database problem is `state: unavailable` or `stale: true`, never an error status.
  4. Send `{ "type": "explorer:unsubscribe" }` to stop.
- **Sign-in.** Reads need a signed-in user. Without one the GET answers `401 { "message": "Sign in required" }`; with authentication unconfigured every request gets that answer.
- **Own pool.** The explorer pool (two connections, 3 s statement timeout) is apart from persistence and the metric routes.
- **Several live sessions** (`Docs/Specs/concurrent-sessions.md`). Each live session has its own snapshot, rebuilt on the same triggers but **only while a socket watches it** (a subscriber in its `explorer:<sessionKey>` room); `explorer:changed` goes to that room only. Until its first rebuild a live session's slice is `state: empty`. A session that ends is read once more in full, then kept and evicted like any finished session.

## Who sees which session (`apps/server`)

Design: `Docs/Specs/session-bindings.md`.

**Sessions.**
- `sessions` (the picker) lists only the sessions the caller is bound to; an admin sees all of them.
- `liveSessionKey` is the caller's own live session (the oldest live session they are bound to; an admin's too), else `null`. Another user's live session is never offered.
- Without `session`, the slice opens the caller's live session, else their newest session.
- `session=<key>` for a session the caller may not see answers 404 `{ "message": "Session not found" }`.

**Car data.** The caller's cars keep their car data. For every other car:
- the `fuel_used` point is a gap (`y: null`), never 0;
- pit stops carry `fuelAdded` and `repairLeftAtEntry` as `null`.

Lap times, positions, gaps and pit-stop durations stay, for every car.

