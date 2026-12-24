# Design: Metrics in overlays

**Status:** Implemented (hub); ported to the server in `server-overlays-metrics.md`. The wire shape is in `contracts/overlays.md` and `contracts/metrics-api.md`.
**Builds on:** `configurable-metrics.md` (the metrics engine, whose "Overlay integration" non-goal this closes) and `overlays.md` (the overlay data feed).
**Reference mockups:** Metric Overlays Mockups canvas, https://claude.ai/artifact/VC77RgNFz5HFkUTxMTyMPL (three broadcast frames: current stint pace, pace across stints, us vs the field).

## Intent

During an endurance race the team wants aggregate pace information on stream and on screens: how the current driver is doing within the stint, how each driver performs across their own stints, and how the team compares with the car ahead and the leader. These measures change from race to race, so they must not be coded one by one. A user composes a metric from the recorded data, names it, and then finds it as a data source in the overlay editor and in templates. The hub keeps those metrics evaluated in memory during the live session, so overlays never wait on PostgreSQL.

The three mockups are examples. The deliverable is the general mechanism.

## Goals

- A named metric, composed from the existing sources, fields, filters, aggregations and windows, can be offered to overlays with one switch.
- Metrics separate **what** (the metric) from **who** (an alias such as `ahead` or `leader`). An overlay combines a metric with an alias to draw something.
- A metric can have three shapes: a single value, a series by lap (optionally rolling), a series by stint.
- Templates read exposed metrics from the overlay context, under a stable tree, in live and sample mode alike.
- The overlay editor lists the exposed metrics as data sources, with their shape, the aliases that apply and a template snippet.
- Metric values are kept in memory for the live session and refreshed in the background.

## Non-goals (v1)

- **User-defined aliases** (for example "pin car #22 as my rival"). Follow-up, see below.
- **Metrics built from other metrics.** A comparison such as "us versus the car ahead" is two aliases of one metric subtracted in the template. It is not a named metric and does not appear in the data-source list.
- **Setup-change markers** (mockup 2's "rear ARB −2 after S4"). That is annotation data the metrics system does not hold. A template may hard-code a boundary stint.
- Evaluating metrics on the request path of `/o/*`, per-overlay metric manifests, or lazy evaluation triggered by a template.
- Cross-session metrics, and overlays for past sessions.
- Authoring chart components. Templates draw the SVG themselves.

## Anti-goals

- Hard-coding a metric because one overlay needs it.
- A value of 0 where there is no data. No data is `null`, as in the metrics API.
- Any PostgreSQL access on the overlay serving path, or any metric work on the ingestion path.
- Free-form expressions in definitions. A new field or aggregation is a whitelist edit.

## Constraints (from `AGENTS.md`)

- `/o/*` serves from memory only. Overlays read a cache; a background evaluator fills it.
- Evaluation runs on its own small pool with a short statement timeout (`metrics/pool.ts`), apart from the persistence queue and the explorer's pool. A database outage leaves overlays serving the last values, marked stale.
- Definitions are validated against `whitelist.ts` and compiled to one parameterized SELECT by `query.ts`. Never build SQL from user input.
- State shared with page loaders lives on `globalThis`. Match errors with `isMetricError`.
- The field catalogue in `packages/types/src/overlay-fields.ts` must match `context-builder.ts` (a unit test checks it); run `npm run overlays:fields-doc` after changing it.
- Migrations are new files, never edits to applied ones.

## Approaches considered

|                                          | Idea                                                                                                                                                 | Verdict                                                                                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Opt-in metrics under a fixed tree** | Each metric has an "expose to overlays" switch. The hub evaluates exposed metrics for a fixed set of aliases and publishes `metrics.<slug>.<alias>`. | **Chosen.** Matches "name it once, see it everywhere". The switch bounds the cost. Templates stay simple.                                    |
| B. Per-overlay bindings                  | Each overlay declares the metric and alias pairs it uses.                                                                                            | Cheapest at runtime, but every overlay needs a manifest and a picker, and a metric cannot be tried in a template without declaring it first. |
| C. Lazy, template-driven                 | A template calls `metric('pace', 'ahead')`; the first render registers demand.                                                                       | Rejected: the first render is empty, previews and the sample feed get awkward, and the cost is invisible.                                    |

## Design

### What: the metric

A metric keeps its current definition (source, field, aggregation, `p`, filter, window) and gains:

- **Shape** (`shape`): `value` (default, today's behaviour), `series`.
- For `series`: **`groupBy`**: `lap` or `stint`; for `lap`, an optional **`rolling`** of N laps; a **`limit`** on the number of points returned (newest kept, default 60, maximum 200) so the feed payload stays bounded.
- A new aggregation, **`stddev`**, with `avg`, `min`, `max`, `sum`, `count` and `percentile`, subject to the same per-field applicability as `sum` (not for positions, speeds and so on).

Series compile to the same single parameterized SELECT with a `GROUP BY` (lap number, or the stint a lap belongs to, resolved with the existing stint logic in `query.ts`). A rolling window is by **lap number**, not by row count, so a pit stop shortens a window or produces no point and never bridges a gap. A series is **sparse**: a lap with no valid data has no point, and the template breaks the line where x is not consecutive. The leader's pit stop in mockup 3 is exactly that case.

On the metric row (not inside the definition):

- **`exposed`** (boolean) and **`slug`** (a template-safe key, lowercase letters, digits and underscores, unique). The slug defaults from the name when the switch is first turned on; changing it later is explicit, because overlays reference it.
- Built-in metrics ship exposed with fixed slugs (`avg_lap`, `best_lap`, `stint_avg`, `pit_time`) and stay read-only; clone to change.

When a metric is exposed, `filter.carIdx` and `filter.driverId` are rejected: the alias supplies the target, so a definition cannot also name one. `carClass` and the other filters stay.

### Who: aliases

An alias resolves, at read time and from live state already in memory, to one concrete car or driver (or a list of drivers).

| Alias             | Kind           | Resolves to                                                          |
| ----------------- | -------------- | -------------------------------------------------------------------- |
| `player`          | car            | the player's car                                                     |
| `camera`          | car            | the car the camera shows                                             |
| `ahead`, `behind` | car            | the cars one position ahead of and behind the player's car (overall) |
| `leader`          | car            | the overall leader                                                   |
| `classLeader`     | car            | the leader of the player's class                                     |
| `classAhead`      | car            | the car one class position ahead of the player, in their class       |
| `classBehind`     | car            | the car one class position behind the player, in their class         |
| `current`         | driver         | the driver in the player's car now                                   |
| `cameraDriver`    | driver         | the driver in the camera car now                                     |
| `teammates`       | driver, plural | every driver of the player's car, as a list                          |

A driver alias is the occupant of a car alias, so a driver cannot exist without a car. The set is fixed and built in.

**Applicability.** Each metric applies to the aliases its source allows. `telemetry_samples` is the player's car only (no `carIdx`), so it applies to `current` and `player`, and rival aliases hold `null`. A car target counts every row of the car; a driver target counts only rows attributed to that driver. Both rules are the existing target semantics in `metrics-api.md`.

### The tree

`OverlayContext` gains a top-level `metrics` object, `metrics.<slug>.<alias>`:

```jsonc
"metrics": {
  "pace": {                                   // slug
    "player": { "value": 92.42, "samples": 5, "partial": false, "status": "ok" },
    "ahead":  { "value": 92.30, "samples": 5, "partial": false, "status": "ok" },
    "leader": { "value": null,  "samples": 0, "partial": false, "status": "no_data" }
  },
  "stint_pace": {                             // a series metric
    "current": { "points": [{ "x": 2, "y": 93.95 }, { "x": 3, "y": 93.40 }], "partial": true, "status": "ok" },
    "teammates": [
      { "driver": { "id": "841653", "name": "M. Reyes" },
        "points": [{ "x": 1, "y": 93.10 }, { "x": 2, "y": 93.00 }, { "x": 7, "y": 92.60 }],
        "partial": false, "status": "ok" }
    ]
  }
}
```

For series by lap, `x` is the lap number; by stint, the stint number. For a series, `partial` means the newest point comes from the open stint or lap. `status` is `ok`, `no_data`, `pending` (the alias target changed and has not been evaluated yet) or `stale` (the last refresh failed; the previous values are still served). An alias with no car (nobody ahead of the leader) is `no_data`.

Comparison is arithmetic in the template. Templates must test for `none` before subtracting, since a null operand would otherwise print a wrong number:

```njk
{% set us = metrics.pace.player.value %}
{% set them = metrics.pace.ahead.value %}
{% if us is not none and them is not none %}{{ (us - them) | fixed(2) }}{% else %}—{% endif %}
```

### The cache and the evaluator

- A **background evaluator** (`src/overlays/metrics/`, modelled on `explorer/refresher.ts`) keeps one in-memory snapshot, anchored on `globalThis`, keyed by metric, target kind and target id.
- It is triggered by pipeline changes `lap`, `pit_stop`, `session`, `session_event`, plus a periodic tick so the open stint and open lap keep moving. Rebuilds are coalesced to a minimum interval (the explorer uses 5 s) and telemetry frames never trigger one.
- Each rebuild resolves the aliases to concrete targets, evaluates every exposed metric for every target that is not already fresh, with bounded concurrency on the metrics pool, and replaces the snapshot. It then bumps the overlay data feed so live overlays redraw.
- The context builder (pure, as today) resolves aliases at read time from standings and looks values up in the snapshot. When positions change, `ahead` flips to a different car instantly. If that car has not been evaluated yet its entry is `pending` until the next rebuild.
- A failed or timed-out evaluation keeps the previous value and marks it `stale`. A new session clears the snapshot.
- A cap on evaluations per rebuild protects the pool; exceeding it logs a warning and skips the excess (cap value is the builder's call).

### Interfaces

- **Metrics page (`/metrics`):** shape controls (series, group by, rolling, limit) with per-field validation, the expose switch and slug, and which aliases apply.
- **Overlay editor:** a **Metrics** panel beside the field reference. It lists exposed metrics with shape, applicable aliases, the live value from the cache (or sample) and a copy-snippet button for the tree path.
- **Sample feed (`?source=sample`)** includes deterministic sample values for every exposed metric (a plausible number, or a synthetic series by shape) so the editor preview and a template under construction render.
- **Metrics API:** definition accepts `shape`, `groupBy`, `rolling`, `limit`; rows carry `exposed` and `slug`; the evaluate endpoint returns series for series metrics. A read endpoint lists exposed metrics for the editor.
- **Contracts and catalogue:** `contracts/overlays.md` (the `metrics` tree, `schemaVersion` 2), `contracts/metrics-api.md`, and `overlay-fields.ts` (the static shape; the per-metric paths come from live data, so the generated field reference documents the shape generically and the editor panel lists the real ones). `configurable-metrics.md`'s overlay non-goal is updated.

### Schema

One migration adds `exposed` and `slug` to `metrics`. No new tables. The snapshot is not persisted: it is rebuilt after a restart, like the explorer's.

## Delivery order (suggested)

1. **Engine:** series shapes, `stddev`, validation, API; useful on its own through `/api/metrics`.
2. **Overlay data:** alias resolution, cache, evaluator, context tree, sample data, catalogue and contracts.
3. **Interfaces:** metrics page controls and the editor's Metrics panel.

## Mockups as acceptance

Each mockup must be buildable as a template from the tree with no hub code specific to it:

1. **Stint pace:** `stint_pace.current` (series by lap, current stint, valid laps) plus `avg`, `min`, `stddev` metrics for the stat tiles; trend slope computed in the template.
2. **Pace across stints:** `stint_avg.teammates` (series by stint, per driver) and `stint_laps.teammates` for the lap counts; the "since change" column computed in the template from a hard-coded boundary stint.
3. **Us vs the field:** `pace5.player`, `pace5.ahead`, `pace5.leader` (rolling 5 laps by lap).

## Calls made after the builder check (the designer's, not the user's)

1. **Stint numbers are the car's.** In a series by stint, `x` is the car's stint number for every driver, so teammates' points share one axis and a hard-coded boundary stint works. A point also carries the driver it belongs to. `current` is `no_data` while nobody is attributed to the car (a driver swap in progress).
2. **Series are limited to what the mockups need.** `groupBy: lap` and `groupBy: stint` on `laps` fields; `groupBy: stint` on `stints` fields. Every other source and groupBy pair is rejected with a field error. `rolling` is allowed only with `groupBy: lap`, and not together with the `lastStint` window or a `stint` filter (rejected, not guessed). Widening this later is a whitelist edit.
3. **No `pending` on air for ordinary changes.** The evaluator keeps warm the player car, the cars up to two positions ahead and behind, the leader, the class leader and the camera car (and their current drivers). A camera change triggers a rebuild within about a second. `pending` is left for jumps outside that set, and lasts until the next rebuild.
4. **Editing a live metric.** A definition edit invalidates that metric's cached entries. Unexposing or deleting removes it from `metrics.*` at once. Changing a slug is allowed; the editor warns when any overlay file mentions `metrics.<old slug>`, and does not block.
5. **Existing rows.** Turning the switch on fails with a field error if the definition still has `filter.carIdx` or `filter.driverId`; nothing is stripped silently, and the migration does not touch rows. Built-in slugs are set by the startup seeder, which is already idempotent.
6. **`schemaVersion` goes to 2** because the catalogue grows. It is informational: the change is additive, stored overlays do not pin a version, and nothing in the editor reacts to it.
7. **Standings.** `ahead`, `behind` and `leader` use the overall order of `standings` in the context. A car without a position is skipped; an alias with nobody there is `no_data`. The builder should confirm this against `context-builder.ts`.

## Left to the builder

Slug generation and collision rules; the evaluation cap and concurrency; the exact `limit` default; naming of `status` values beyond those listed; how sample series are generated; SQL for rolling windows; evaluator refresh intervals; where the Metrics panel sits in the editor layout.

## Follow-ups (not v1)

- **User-defined (pinned) aliases.** Let a user define aliases such as "pin car #22 as my rival", or "the fastest car in my class". Needs a store, an editor and resolution rules (what happens when the pinned car retires). The tree already keys on alias, so this adds entries without reshaping it.
- **Annotations** (setup changes, stint boundaries) as a small store the metrics and overlays can read.
- **Metrics built from other metrics**, if repeated template arithmetic turns out to be a problem. Needs a safe way to describe the calculation without free-form expressions.
- Overlays for past sessions (history, not just the live session).
