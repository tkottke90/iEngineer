# Design: D3 session explorer for per-car data (issue #8)

**Status:** Implemented on `apps/hub-server` (wire contract `contracts/explorer-feed.md`). On `apps/server` **superseded** by `Docs/Specs/live-session-charts.md`: the same charts as Data Explorer queries.
**Issue:** #8. Builds on #6 (`Docs/Specs/multi-driver-tracking.md`) and #7 (`Docs/Specs/configurable-metrics.md`).
**Scope:** a new `/explorer` page, a server-side series cache with background refresh, and a live feed for it. No new tables.

## Intent

During an endurance race the strategist needs to see how drivers and cars compare, not only what is true now: whether the second driver is slower than the first, where time is being lost to the car ahead, how this stint differs from the last. The dashboard shows current state only, and there is no chart anywhere in the repo.

The primary use is **live, during the race**: comparing drivers and gaps, and comparing stints. Reviewing a finished session from stored data is the same view on a closed session.

## Goals

- Pick one or more cars (and drivers within them) and one data point; see it plotted across the whole session with stints, driver changes and pit stops marked.
- A **session axis** (lap) for the whole race and a **stint axis** (lap in stint, each stint a line starting at lap 1) so stints overlay.
- Three stint comparisons on the stint axis:
  1. same car, same driver, across stints;
  2. same car, different drivers, across stints;
  3. same class, different drivers (different cars), across stints.
- Show a configured metric (#7) beside the raw data point, as a reference line (a driver's average lap time over their lap-time trace).
- Mark missing data as a break in the line. Never draw it as zero.
- Update live, including the open stint. Open any completed session from stored data.
- Position, class position and the gap to the leader, to the car ahead and to the car behind, on a fractional-lap axis (resolution finer than a lap).
- Never slow ingestion, analysis or the dashboard.

## Non-goals

- Raw telemetry channels (speed, throttle, brake, fuel level). They exist for the player's car only, are a different kind of chart (distance-based, per lap), and rivals would show "no data". A later issue.
- Normalising laps across cars (fuel load, traffic, tyre state). Comparison 3 shows raw lines.
- Editing metrics from the explorer. `/metrics` stays the place for that.
- Per-frame updates; anything faster than the refresh below.
- Overlay integration (`/o/*` stays memory-only and is untouched).
- Repair time as a series. Pit stops carry `repair_left_at_entry`; it appears in the pit marker's detail only.

## Anti-goals

- A chart that shows 0 where it has no data.
- The live explorer reading PostgreSQL per viewer or per request.
- A database outage taking down the explorer's last good picture, or anything else.
- D3 owning the DOM.

## Constraints

- PostgreSQL is never on the live path. Reads run on a small pool with a short statement timeout (like `metrics/pool.ts`), in a background refresher. Loaders read memory only.
- Browser data comes from hono-preact loaders and actions, never Redis directly (`Docs/Specs/contracts/browser-feed.md`). Redis is not used by this feature.
- State shared between the refresher and loaders is anchored on `globalThis`, as `state/` and `OverlayStore` are.
- Preact renders the SVG; D3 supplies only scales, axes, array helpers and path generators (`d3-scale`, `d3-array`, `d3-shape`; no `d3-selection`).
- Colour and layout follow the `dataviz` skill.
- No migrations are needed; every data point comes from existing tables.
- A new contract `Docs/Specs/contracts/explorer-feed.md` is part of the work, as the other cross-boundary features have one.

## Approaches considered

|                                                                 | What                                                                                                                                        | Trade-off                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **A. SQL series, in-memory cache, background refresh** (chosen) | The hub queries PostgreSQL on its own pool every few seconds and on lap boundaries, keeps the computed snapshot in memory; loaders read it. | One read path for live and completed sessions. Live data lags by the persistence queue plus the refresh interval.  |
| B. Live from `CarTracker` memory, history from SQL              | Fastest live view.                                                                                                                          | Two read paths that must agree; memory is only checkpoint-recovered, so a restart leaves holes in the live view.   |
| C. Hybrid: SQL history plus the open stint from memory          | No lag on the current stint.                                                                                                                | Most moving parts; A already covers the open stint, because it is stored.                                          |
| D. Snapshot stored in Redis                                     | Proposed to decouple insert and update.                                                                                                     | Rejected: breaks "Redis holds recovery checkpoints only", still needs PostgreSQL for history, adds a copy to sync. |

The user chose A with an in-memory cache.

## Design

### Data points (v1)

| Data point                                    | Source                     | Cars                             | Notes                                                                                                                                                                              |
| --------------------------------------------- | -------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lap_time`                                    | `laps`                     | all                              | in and out laps (from `exclusions`) and invalid laps (`valid_for_pace = false`) are returned flagged; the chart draws them as hollow points off the line by default, with a toggle |
| `position`, `class_position`, `gap_to_leader` | `car_samples`              | all                              | on the fractional-lap axis, see Series                                                                                                                                             |
| `gap_ahead`, `gap_behind`                     | derived from `car_samples` | all                              | seconds to the car one position ahead or behind, in overall or in class order (a toggle). The chart names the car ahead or behind and shows where it changes.                      |
| `fuel_used`                                   | `laps`                     | player's car (and drivers on it) | rivals have none: the picker greys it out for them, never plots zeros                                                                                                              |

Stints, driver changes (`car_occupancy`) and pit stops (`pit_stops`: duration, fuel added, repair left) are overlays on every chart, not selectable series.

### Snapshot and cache

An `ExplorerSnapshot` per session, built by one module (`apps/hub-server/src/explorer/`):

- `cars`: `carIdx`, number, team, class (`session_cars`).
- `drivers`: id, name, the cars they drove.
- `stints`, `occupancy`, `pitStops`: per car, all small.
- `laps`: per car, one row per lap (`lap`, `stintNo`, `lapInStint`, `driverId`, `lapTime`, `flags`, `fuelUsed`).
- `samples`: per car, points on the fractional-lap axis with `position`, `classPosition`, `gapToLeader`, `gapAhead`, `gapBehind` and the `carIdx` of the car ahead or behind (see Series).
- `builtAt`, `live: boolean`.

`lapInStint` and `stintNo` are resolved on the server using the stint ownership rule in `contracts/metrics-api.md` (a stint owns laps completed after it opened, up to the next stint; the in lap belongs to the stint it ended). The client does not re-derive them.

The cache is a `Map` on `globalThis`:

- **Live session:** rebuilt by the refresher when a lap, pit stop or session change happens, rate-limited to one rebuild per 5 s, and at least every 10 s so gaps and the open stint keep moving. A rebuild that fails keeps the previous snapshot and sets `stale`.
- **Completed session:** built on first request, kept (a small LRU, 3 sessions). It never refreshes.
- If PostgreSQL is unreachable and nothing is cached, the page shows "Explorer data unavailable" and the dashboard and everything else are unaffected.

### Series and downsampling

**Axis.** A sample's x is `lap + lap_dist_pct`, where `lap` is the laps the car has completed. A lap time sits at the integer x of the lap it ended, so lap-time points and sample lines share one axis. On the stint axis x is that value minus the stint's `start_lap`. A sample with a NULL `lap_dist_pct` (the live stream had a gap) has no x and is dropped, which shows as a break. A sample taken in the frame where `lap` has incremented but the distance has not yet wrapped is clamped so x never runs backwards (the builder verifies against recorded data).

**Gap to the car ahead or behind.** All cars are sampled in the same tick with the same `ts` (`CarTracker` stamps one `now` per frame), so neighbours can be matched exactly. For each `ts`, a car's `gapAhead` is its `gap_to_leader` minus that of the car one position ahead (`position`, or `class_position` within the same class), and `gapBehind` is the reverse. Either missing value, or a car with no neighbour (the leader has none ahead), gives `null`, never 0. This is the same rule the overlay `interval` already uses for the live field (`overlays/context-builder.ts`). Interval is computed from raw rows during the build, before downsampling.

**Volume.** `car_samples` is about 17k rows per car per 24 h (5 s interval for rivals), about 1M for the field. The design keeps this bounded in three places:

- **Cache resolution.** The cache stores points per car at 0.1 lap resolution (last value in each bucket for position fields, mean for gaps), about 5k points per car per 24 h.
- **Slice resolution.** A response re-buckets what it sends to at most 1000 points per series on the session axis, and keeps the 0.1 lap resolution on the stint axis (one stint is short). A bucket with no non-null value is a gap, never 0. A response names the cars it wants, so it carries a few cars, not 60.
- **Incremental live refresh.** The live refresher reads only rows newer than a `ts` watermark and re-buckets the open bucket, never the whole session. The first build of a long session reads in time chunks, each within the pool's statement timeout, so it cannot fail as one large query. A completed session builds once.

### Metric reference lines

The metric picker lists metrics whose source and field match the chosen data point (for `lap_time`: the `laps.lap_time` metrics). The value comes from the existing evaluator for the car or driver target, through a small result cache keyed `(session, metric, target)` with a 10 s TTL while live and no expiry once the session is complete. Evaluation never happens per browser push. The explorer draws the value as a horizontal reference line per selected series with its sample count; no data draws nothing and says so.

### Live delivery

- Route `/explorer` in `src/routes.ts`, open like the dashboard. Query: `session` (default: the live session, else the latest), `cars`, `point`, `axis` (`session | stint`), `metric`.
- A `route.liveLoader` on a new `explorer` signal channel (`realtime/channels.ts`) returns the slice of the cached snapshot for the requested cars and data point. The refresher publishes once per completed rebuild, through the same throttled-notifier pattern. **Call:** a channel of its own, not the `dashboard` channel as the issue suggests, because the refresh cadence differs and a lap boundary would otherwise wake every dashboard for a cache it does not read.
- Completed sessions use a plain loader, with no subscription.
- The snapshot is a full replace on each push, like `DashboardDTO`. The UI shows `builtAt` age and a "Stale" badge when `stale`.

### UI

- Left: session, cars (with class filter), drivers, data point, axis and metric pickers. Right: the chart, with a table of the series values beneath it.
- Session axis: x is lap, y the data point. Stints are shaded bands, driver changes are labelled ticks, pit stops are markers with a tooltip (duration, fuel added, repair left). `position` and `class_position` have an inverted y axis.
- Stint axis: x is lap in stint. One line per `(driver, stint)`, coloured by driver and distinguished by stint with line dash or opacity. A legend toggles each line.
- Breaks: `null` ends a path segment (`d3.line().defined`), with a faint "no data" hatch over the gap.
- Colours, legend and tooltip rules from the `dataviz` skill; line colour is never the only encoding.

### Error handling and edge cases

- No active session and none stored: an empty state.
- Open stint: its line grows with each rebuild; the last point is the latest completed lap.
- A driver with unattributed (NULL) laps: unattributed laps appear for the car, never for a driver, as in the metrics semantics.
- A car with no laps yet: it can be picked and shows an empty chart.
- The class filter reads `session_cars`; sessions recorded before it shipped have no class, so comparison 3 is unavailable for them and the UI says why.

### Testing

- Unit (mocha and chai, like the rest of the hub): stint/lap-in-stint resolution, fractional x (including the lap-wrap frame and NULL distance), bucketing (gaps stay `null`), gap ahead and behind (leader, missing neighbour, class scope, a position change between ticks), incremental refresh from a watermark, the series builder over fixture rows, refresh rate limiting, `stale` on a failed rebuild.
- Integration (existing hub setup): build a snapshot from a seeded session produced by the simulator, covering a driver swap and a pit stop.
- Component: a chart with a `null` in the middle renders two segments, not a zero.

## Calls made while writing (open to correction)

- **Live session and refresh hooks.** "Live" is `getTelemetryState().sessionKey`, as the metrics page uses. The refresher subscribes to the same `ChangeReason` stream the dashboard notifier already receives (laps, pit stops, session), so no hook is added to the pipeline's hot path.
- **Request cost.** Reads are open like the dashboard. Builds run one at a time on the small pool. The session picker lists the 30 most recent sessions (`listSessions`); an unknown `session` key is an empty state, not an error.
- **Stint selection.** The picker selects cars and drivers. The stint-axis chart draws every stint of the selected drivers and starts with at most 12 lines, newest first. The legend toggles the rest.
- **Reference lines.** One line per selected driver (or per car when no driver is chosen), from that target's metric over the whole session. A metric's own filters (for example `validForPace`) apply. The chart's flagged-lap toggle only changes which points are drawn, so the line can differ from the visible points, and the tooltip says which laps the metric used. Metrics whose source and field do not match the data point are not offered (none for position data in v1).

## Resolved during the build

- **Live loader and the query string.** A `route.liveLoader` does read `ctx.location.searchParams` and re-runs when the query changes (checked in a browser: `?cars=3` then `?cars=7`), so the header-plus-action fallback below was not needed.
- **Bucket keys.** `floor(x / 0.1)` merged 2.2 and 2.3 (`2.3 / 0.1` is 22.999…); bucketing uses integer arithmetic.
- **Hydration.** The page component returns one root element; a fragment produced a duplicate of the server output after hydration.

## Left to the builder

- Exact bucket constants (0.1 lap cache, 1000-point slice), the LRU size and the refresh intervals above are starting values.
- Visual details within the `dataviz` rules.
- Whether the live loader can carry the car selection as a parameter. If hono-preact 0.8.0 cannot, fall back to a liveLoader that returns a small header plus an action that fetches the slice, and say which was used.
