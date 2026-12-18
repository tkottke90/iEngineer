# Design: metrics in overlays on the server (overlays part 3 of 3)

**Status:** Implemented 2026-12-14 on `feat/overlay-metrics`.
**Origin:** the "Metrics in overlays" row of `Docs/plans/server-backend-feature-gap.md`. Part 1 is `Docs/Specs/server-overlays-serving.md`, part 2 `Docs/Specs/server-overlays-editor.md`.
**Scope:** `apps/server` only, backend only. It ports the state of `apps/hub-server/src/overlays/metrics/cache.ts` and all of `evaluator.ts`, and wires them into the overlay feed.
**Contract:** `Docs/Specs/contracts/overlays.md` (the `metrics` tree). **Design of the feature:** `Docs/Specs/overlay-metrics.md`.

## Intent

Exposed metrics appear in the overlay context under `data.metrics`, per alias: the player, the camera car, the cars ahead and behind, the leader, and the team's drivers. On the hub, a background evaluator keeps their values in memory for the live session, so `/o/*` never waits on PostgreSQL.

The server already has:

- the metrics tree and the aliases (`entities/overlays/metrics/tree.ts`, `aliases.ts`) and the cache types (`types.ts`), ported in part 1;
- `listMetrics`, `evaluate`, `evaluateSeries` and `drivingTimeByDriver`;
- `createRefresher`, with the fast camera trigger;
- `CarTracker.occupantId`.

What is missing:

- the evaluator and its snapshot;
- the wiring that replaces `metrics: null` in the feed;
- the exposed metrics passed to the sample data.

The port keeps the hub's rebuild, warm targets, caching rules, limits and degraded states. It changes two things:

- **Its own pool.** The hub shared the metric routes' pool. A rebuild can queue up to 300 evaluations, two at a time, so on the server it runs on a pool of its own, as the explorer and the overlay store do. Rebuilds and the `/api/v1/metrics` routes never compete for a connection.
- **Instance state.** The snapshot was anchored on `globalThis` only because Vite dev could load modules twice; on the server it is ordinary instance state.

## Layout

| Hub (`apps/hub-server/src/overlays/metrics/`)                                              | Server (`apps/server/src/entities/overlays/metrics/`) | Notes                      |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------- | -------------------------- |
| `tree.ts`, `aliases.ts`                                                                    | `tree.ts`, `aliases.ts`                               | Already ported, unchanged  |
| `cache.ts`: types and `entryKey`                                                           | `types.ts`                                            | Already ported, unchanged  |
| `cache.ts`: `get/set/clearMetricsSnapshot`, `exposedMetrics`, `metricsInput`               | `overlay-metrics.ts`                                  | Instance state and methods |
| `evaluator.ts`: `rebuildOverlayMetrics`, `warmTargets`, `markStale`, `startOverlayMetrics` | `overlay-metrics.ts`                                  | The same class             |
| `metrics/pool.ts`, shared with the routes                                                  | The class's own pool                                  |                            |

## `OverlayMetrics` (`app.overlays.metrics`)

**Constructor:** `(connectionString, logger, deps, factory = (cfg) => new pg.Pool(cfg))`.

**The pool:** 2 connections, a 3 s connection timeout, a 3 s statement timeout, and an `error` event that logs a warning.

**`deps`** are the hub's `EvaluatorDeps`:

| Dep                                                                                                          | Meaning                                                    |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `sessionKey()`                                                                                               | The live session, if any                                   |
| `aliases()`                                                                                                  | The standings, player and camera the overlay context holds |
| `occupant(carIdx)`                                                                                           | Who is in a car now                                        |
| `bump()`                                                                                                     | Called after a rebuild so live overlays redraw             |
| `loadMetrics`, `loadTeammates`, `evalValue`, `evalSeries`, `now`, `freshMs`, `maxEvaluations`, `concurrency` | Optional test seams                                        |

The default seams call `listMetrics`, `drivingTimeByDriver` (teammates: rows with a driver, named by `driverName ?? driverId`), `evaluate` and `evaluateSeries` on this pool. Each call is wrapped in `toMetricError` (`entities/metrics/errors.ts`), so a database outage is `MetricError('unavailable')`.

**State:** `snapshot: MetricsSnapshot`, holding `sessionKey`, `exposed`, `entries` and `teammates`. It starts empty and is replaced whole at the end of each rebuild.

**Methods:**

| Method                                | Hub source              | Behaviour                                                                                                                                                          |
| ------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `input(occupant): MetricsInput`       | `metricsInput`          | The context builder's view of the snapshot. A value whose stamp differs from the metric's current one (an edited metric) counts as not yet evaluated. Memory only. |
| `exposed(): readonly ExposedMetric[]` | `exposedMetrics`        | The metrics offered to overlays, as last read                                                                                                                      |
| `rebuild(): Promise<void>`            | `rebuildOverlayMetrics` | See below                                                                                                                                                          |
| `start()`                             | `startOverlayMetrics`   | Creates the refresher (below), then calls `notify('session')` for the first rebuild                                                                                |
| `notify(reason)`                      | the pipeline listener   | Forwards to the refresher once started                                                                                                                             |
| `stop()`                              |                         | Stops the refresher and ends the pool (`catch(() => {})`)                                                                                                          |

**`rebuild()`** is unchanged from the hub:

1. List the metrics and keep those with `exposed` and a `slug`. If the list cannot be read, mark every entry stale and rethrow; the refresher logs it.
2. With no session, set an empty snapshot that keeps the list, `bump()`, and stop.
3. Load the player's teammates. A failure logs a warning and keeps the previous teammates for the same session.
4. Work out each metric's warm targets: the alias targets, the team's drivers, and, when the source has a car, the cars around the player.
5. For the same session, keep entries whose metric is unchanged and that are still wanted, or less than 60 s old, so flipping back is instant.
6. Queue every wanted target with no entry, a stale one, or one older than 4 s. At most 300 per rebuild; the rest wait for the next rebuild, with a warning.
7. Evaluate two at a time, with the series evaluator for series metrics. A failure keeps the old value marked `stale`. The first `unavailable` stops the queue. Other metric errors are quiet; anything else logs a warning.
8. Replace the snapshot and `bump()`.

**The refresher** uses the hub's settings:

- triggers `lap`, `pit_stop`, `session` and `session_event`, at most every 5 s;
- a `camera` change within 1 s;
- a periodic run every 10 s, so an open stint keeps moving;
- label `overlay-metrics`.

## Wiring

**Ownership.** `OverlayService` gains `readonly metrics: OverlayMetrics`:

- `start()` also calls `metrics.start()`;
- `notify(reason)` forwards to both the feed's change notifier and `metrics.notify`;
- `stop()` stops both and ends both pools.

**Feed inputs.** `OverlayServiceDeps.inputs` returns `{ telemetry, race, strategy }`, and the deps gain `sessionKey()` and `occupant(carIdx)`. The service builds the feed's inputs as `{ ...deps.inputs(), metrics: this.metrics.input(deps.occupant) }`.

`setupOverlays` passes:

- `sessionKey: () => app.telemetry.sessionKey`;
- `occupant: (carIdx) => app.pipeline.cars.occupantId(carIdx)`.

**Evaluator deps,** as the hub's `server-init.ts` wires them:

- `aliases()` reads `this.feed.current().context` and returns `{ standings, playerIdx: player?.carIdx ?? null, cameraIdx: camera.driver?.carIdx ?? null }`;
- `bump()` calls `this.feed.bump()` directly, so a rebuild redraws live overlays at once.

**Sample data.** The hub's `sampleContext(tick, now, exposed = exposedMetrics())` defaulted to the evaluator's list. The server's takes `exposed` explicitly, and its callers pass the live list:

| Caller                                                                                | Change                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------- |
| `readSample(since, now)` (`data-feed.ts`)                                             | Gains `exposed`                             |
| `/o/_data?source=sample`, `/o/:slug/?source=sample`, `/o/_preview/:id/?source=sample` | Pass `deps.exposedMetrics()`                |
| The editor's preview check (`handlers/overlay-editor.ts`)                             | Passes `req.app.overlays.metrics.exposed()` |

`createOverlayRouter`'s deps gain `exposedMetrics: () => readonly ExposedMetric[]`, and `createApp` passes `() => app.overlays.metrics.exposed()`.

**Unchanged:**

- the `data.metrics` tree, the aliases, and the field catalogue in `packages/types` with its doc check;
- the metrics API: `exposed` and `slug` already exist on the server's metrics. The hub's editor metrics panel read `/api/metrics`, which is `/api/v1/metrics` here.

## Degraded states

These are the hub's:

| Situation                | What overlays see                               |
| ------------------------ | ----------------------------------------------- |
| No session               | The exposed metrics with no values              |
| Database down            | The last values, marked `stale`                 |
| A metric just edited     | `pending` until it is evaluated again           |
| Before the first rebuild | An empty snapshot: no metrics in `data.metrics` |

No data is `null`, never 0. `/o/*` never evaluates: it reads only the snapshot.

## Tests

Developer-testing rules apply, tagged with `TestTypes`.

| Unit                              | Type                                   | Scenarios                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OverlayMetrics.rebuild`          | orchestration, the injected seams      | The hub's 11 cases (`tests/unit/overlays/metrics/evaluator.test.ts`), ported onto an instance and split one scenario per `it`: the alias targets, neighbours and team evaluated once each, then a redraw; a quick second rebuild evaluating only what is new; a camera cut evaluating only the new car; the series evaluator for a series metric; unoffered metrics left out, and an unexposed one dropped; an edited metric's values dropped; a failed evaluation keeping the old value marked stale; stopping at the first `unavailable`; the 300-evaluation cap; no session clearing values but keeping the list; an unreadable list keeping old values marked stale. |
| `OverlayMetrics.input`, `exposed` | unit                                   | An edited metric's value reads as missing; `exposed` returns the last list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `OverlayMetrics` defaults         | external orchestration, a stubbed pool | The pool's config; the defaults query this pool; a refused connection becomes `MetricError('unavailable')`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `OverlayMetrics` lifecycle        | orchestration, fake timers             | `start` runs a first rebuild; a `lap` triggers one; a `camera` cut triggers one within 1 s; a `live` frame triggers none; `stop` stops the refresher and ends the pool.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `OverlayService`                  | orchestration                          | The feed's inputs carry `metrics` from `input(occupant)`; `notify` reaches both the feed notifier and the metrics refresher; `stop` ends both pools.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Sample routes                     | orchestration, router harness          | `/_data?source=sample`, `/:slug/?source=sample` and the editor preview include sample values for each exposed metric.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

There is no new integration test: the evaluation queries are covered by the metrics integration tests, and the evaluator is tested through its seams.

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

**Smoke test,** with no database:

- overlay-metrics rebuilds fail quietly in the log and run again on the refresher's tick;
- `/o/_data` answers 200 with an empty `data.metrics`;
- SIGTERM stops the server promptly.

## Docs

- **`Docs/Specs/contracts/overlays.md`,** server section: `data.metrics` is filled by a background evaluator on its own pool; the degraded states.
- **`apps/server/AGENTS.md`,** Overlays section, these rules:
  - `/o/*` never evaluates;
  - rebuilds run on their own pool;
  - no data is `null`, never 0;
  - match errors with `isMetricError`.

  Also remove "metrics in overlays come later".

- **`Docs/plans/server-backend-feature-gap.md`:** tick "Metrics in overlays", which completes overlays.
- **`Docs/Specs/overlay-metrics.md`:** its status still reads "Draft… nothing here is built", though the hub built it. It becomes "Implemented (hub); ported to the server in `server-overlays-metrics.md`".

## Delivery

Branch `feat/overlay-metrics` from `replace-hono-preact`, three commits, each passing the gates:

1. `OverlayMetrics` and its tests.
2. The wiring (`OverlayService`, `setupOverlays`, the sample callers, the router dep) and its tests.
3. The docs.
