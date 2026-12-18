# Design: the session explorer feed on the server

**Status:** **Superseded** 2026-12-18 by `Docs/Specs/live-session-charts.md`: the server's session explorer backend was removed, and its charts are Data Explorer queries. Implemented 2026-12-13 on `feat/explorer-feed`; kept for history.
**Origin:** the "Session explorer feed" row of `Docs/plans/server-backend-feature-gap.md`.
**Scope:** `apps/server` only, backend only (no UI). It ports `apps/hub-server/src/explorer/`.
**Contract:** `Docs/Specs/contracts/explorer-feed.md`. **Design of the feature:** `Docs/Specs/session-explorer.md`. **Types:** `ExplorerSlice` and `ExplorerSnapshot` in `packages/types/src/explorer.ts`, unchanged.

## Intent

The hub's session explorer charts per-car series for a session: lap time, fuel use, position, class position, gap to the leader, and the gaps to the cars ahead and behind. The x-axis is laps into the session, or laps into the stint.

- A background refresher rebuilds an in-memory snapshot of the live session on its own pool, reading only rows newer than a watermark, in time chunks.
- A request is cut from that snapshot.
- Finished sessions are built once and kept.
- Metric reference lines are evaluated through a cache.
- The page receives updates through a live loader on an `explorer` signal channel. Every push re-runs the loader with that browser's own query.

The server already has what this needs:

- the metrics functions the explorer calls (`listSessions`, `listSessionTargets`, `evaluate`, `listMetrics`);
- the tables it reads, which the server's persistence writes;
- `ChannelHub`;
- `app.pipeline.onChange`;
- the shared types.

The port keeps the hub's snapshot, slicing, defaults, semantics and degraded states. It changes these:

- **Transport.** A signal followed by a fetch: after each rebuild the server pushes `explorer:changed`, and each client fetches its own slice with `GET /api/v1/explorer`. That keeps the hub's signal-then-loader model, with no per-socket state on the server.
- **Auth.** Reads require a signed-in user. The contract made them open, like the dashboard; on the server the dashboard and metrics are signed-in only.
- **State.** Stateful modules become one service. The hub anchored its caches on `globalThis` only because Vite dev could load them through two module graphs; the server has one module graph, so the state is ordinary instance fields.

## Layout

| Hub (`apps/hub-server/src/explorer/`)                            | Server (`apps/server/src/`)             | Notes                                                                                     |
| ---------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `series.ts`                                                      | `utils/explorer-series.utils.ts`        | Pure, copied                                                                              |
| `params.ts`                                                      | `utils/explorer-params.utils.ts`        | Pure, copied                                                                              |
| `slice.ts`                                                       | `utils/explorer-slice.utils.ts`         | Pure, copied                                                                              |
| `refresher.ts`                                                   | `entities/refresher.ts`                 | Generic, copied, typed on the server's `ChangeReason`. Overlay metrics will reuse it.     |
| `build.ts`                                                       | `entities/explorer/build.ts`            | Takes a `Pool`, imports the server's `listSessionTargets` (`entities/metrics/queries.ts`) |
| `queries.ts`                                                     | `entities/explorer/queries.ts`          | Takes a `Pool`, copied                                                                    |
| `cache.ts`, `metric-lines.ts`, `feed.ts`, `runner.ts`, `pool.ts` | `entities/explorer/explorer-service.ts` | One class; see the next section                                                           |

`metric-lines.ts`'s `metricFieldFor` is pure, so it goes into `utils/explorer-params.utils.ts` next to the point list. Its `cached` and `metricLines` become service methods.

## `ExplorerService` (`app.explorer`)

`setupExplorer(app)`, in `src/explorer.ts`, creates the service and attaches it as `app.explorer`.

**Constructor.** It takes `(connectionString, logger, deps, factory = (cfg) => new pg.Pool(cfg))`, where `deps` carries:

- `liveSessionKey()`, which returns `app.telemetry.sessionKey`;
- `playerCarIdx()`, which returns `app.telemetry.live?.playerCarIdx ?? null`;
- `publish(event)`, which calls `app.channels.publish('explorer', event)`;
- `subscriberCount()`, which returns `app.channels.subscriberCount('explorer')`.

**The pool** is separate from persistence and metrics: 2 connections, a 3 s connection timeout and a 3 s statement timeout. Its `error` event logs a warning.

**The snapshot cache**, ported from `cache.ts`:

| State                                                   | Meaning                                    |
| ------------------------------------------------------- | ------------------------------------------ |
| `entries: Map<sessionKey, { snapshot, state, usedAt }>` | The cached snapshots                       |
| `chain: Promise`                                        | Builds run one at a time on the small pool |

| Method                             | Behaviour                                                                                                                                             |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refreshSession(sessionKey, live)` | Rebuilds after any build already running. A failure keeps the previous snapshot with `stale: true` and logs a warning; with nothing cached it throws. |
| `ensureCompleted(sessionKey)`      | Builds a finished session on its first request, then serves it from cache                                                                             |
| `getCached(sessionKey)`            | Returns the cached snapshot and refreshes `usedAt`                                                                                                    |
| eviction                           | Keeps the three most recently used finished sessions; a live session is always kept                                                                   |

**The metric-line and session caches**, from `metric-lines.ts`'s `cached(key, ttlMs, load)`:

- an entry is served while it is fresh; once it expires, the old value is served while one refresh runs;
- the TTL is 10 s on a live session and unlimited (`null`) once a session is complete;
- the session list is cached under `'sessions'` for 10 s.

**`slice(query): Promise<ExplorerSlice>`** is the hub's `loadExplorer(query)`:

1. Parse the query with `parseParams`.
2. Take the session from `params.session`, else the live session, else the newest stored one.
3. Serve the live session from memory. A finished session goes through `ensureCompleted`.
4. When no cars are chosen, use the player's car for the live session, else the first car with laps.
5. Slice with `sliceSnapshot`, then add `metricLines`. These call the server's `evaluate` and `listMetrics` on the explorer pool and match errors with `isMetricError`, as the hub does.

A database failure with nothing cached returns an `unavailable` slice; no session returns an `empty` slice. It never throws.

**`start()`** creates the refresher, as the hub's `runner.ts` does, and subscribes it with `app.pipeline.onChange((reason) => refresher.notify(reason))`. The refresher's defaults:

- at most one rebuild every 5 s, triggered by `lap`, `pit_stop`, `session` or `session_event`;
- at least one rebuild every 10 s;
- never a rebuild for `live` frames.

Each run:

1. When the live key has changed since the last run, rebuilds the previous session once more, in full, as finished. A failure there is logged.
2. Rebuilds the live session, when there is one.
3. When `subscriberCount() > 0` and there is a live session, publishes `{ type: 'explorer:changed', details: { sessionKey, builtAt, stale } }` from the new snapshot. A failed publish is logged.

**`stop()`** stops the refresher and ends the pool (`catch(() => {})`).

**Lifecycle.**

- `createApp` calls `setupExplorer(app)` after telemetry (`app.pipeline`), WebSockets (`app.channels`) and metrics.
- `start()` calls `app.explorer.start()`.
- `stop()` calls `await app.explorer.stop()` before the database pools close.

## Transport

### Events

These live in `src/events/explorer.ts`, as `createExplorerEvents(app)`, registered as `explorer` in `src/events/index.ts`:

| Event                  | Direction       | Behaviour                                                                                                                                                                                                                                                                               |
| ---------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `explorer:subscribe`   | client → server | Calls `await req.user()`. Without a user, replies `{ type: 'system:error:unauthorized', message: 'Sign in to see the explorer' }` and does not subscribe. Otherwise subscribes this socket to `explorer` and replies `explorer:subscribe:reply` with `{ details: { liveSessionKey } }`. |
| `explorer:unsubscribe` | client → server | Unsubscribes the socket. No reply.                                                                                                                                                                                                                                                      |
| `explorer:changed`     | server → client | `{ details: { sessionKey, builtAt, stale } }`, sent to subscribers after each rebuild of the live session                                                                                                                                                                               |

A client viewing a finished session can ignore `explorer:changed`, because finished sessions never change. A client viewing the live session refetches its slice.

A rebuild with no subscriber still runs, to keep the cache warm as the hub does, but publishes nothing.

### `GET /api/v1/explorer`

`createExplorerRouter({ requireUser })`, in `src/handlers/explorer.ts`, is mounted on the v1 router as `/explorer` with the real `requireUser`.

- `GET /` calls `res.json(await req.app.explorer.slice(query))`, where `query` holds the string values of `req.query`: `session`, `cars`, `drivers`, `point`, `axis`, `scope`, `metric` and `lines`.
- The answer is always `200` with an `ExplorerSlice`. Its `state` is `ok`, `empty` or `unavailable`, and `stale` marks old data. A database outage is a degraded slice, never an error status.
- The query is never rejected: `parseParams` falls back to defaults for unknown or out-of-range values, and nothing in it reaches SQL.
- Without a session, `requireUser` answers 401; while auth is unconfigured, it answers 401 to everyone.

## Unchanged

- The snapshot model and the 0.1-lap buckets (`CACHE_BUCKET_LAPS`, `bucketKey` integer arithmetic).
- Slicing, re-bucketing to at most 1,000 points, the defaults and limits (12 cars, 12 drivers, `lines` up to 60), and the semantics: null is a gap, the fractional-lap axis, stint ownership, gaps to the cars ahead and behind, lap flags, and rows without a car.
- The degraded states.
- The types in `packages/types`.
- The hub.

## Tests

Developer-testing rules apply, tagged with `TestTypes`.

| Unit                                                         | Type                                              | Scenarios                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `explorer-series.utils`, `explorer-slice.utils`, `refresher` | unit                                              | The hub's `tests/unit/explorer/series.test.ts` (24), `slice.test.ts` (11) and `refresher.test.ts` (17), ported with imports changed and tags added. `chart.test.ts` covers the page's chart model (frontend) and is not ported.                                                                                                    |
| `ExplorerService`, cache                                     | orchestration, stubbed pool and an injected build | A rebuild replaces the snapshot. A failed rebuild keeps the previous one with `stale: true`. A failure with nothing cached makes `slice` return `unavailable`. A finished session is built once and then served from cache. Only three finished sessions are kept. A session that has just ended gets one final full read.         |
| `ExplorerService`, feed                                      | orchestration, fake timers                        | A `lap` change triggers a rebuild and a `live` frame does not. After a rebuild, `explorer:changed` is published with `sessionKey`, `builtAt` and `stale`. Nothing is published with no subscribers.                                                                                                                                |
| `ExplorerService`, slicing                                   | orchestration                                     | The live session falls back to the player's car. No session gives an `empty` slice. Metric lines are cached for 10 s on a live session.                                                                                                                                                                                            |
| `explorer` events                                            | orchestration                                     | `subscribe` without a user replies `system:error:unauthorized` and does not subscribe. With a user it subscribes and replies with `liveSessionKey`. `unsubscribe` removes the socket.                                                                                                                                              |
| `createExplorerRouter`                                       | orchestration, router harness                     | The query is passed to `slice` and the slice comes back with 200. A refusing `requireUser` gives 401 and `slice` is not called.                                                                                                                                                                                                    |
| Integration                                                  | real PostgreSQL                                   | The hub's `tests/integration/explorer.test.ts` (5), ported to `test/integration/explorer.test.ts`. It uses the service's build and cache in place of the module functions, is gated on `DATABASE_TEST_URL` (a database ending in `_test`), and applies the Prisma migrations like the other integration tests. It skips otherwise. |

The service's build is injectable through an optional constructor dependency, so cache tests can stub it without a database.

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

## Docs

- **`Docs/Specs/contracts/explorer-feed.md`:** add a "Server (`apps/server`)" section covering the events, `GET /api/v1/explorer`, the signed-in requirement, and the explorer pool. The hub section stays.
- **`apps/server/AGENTS.md`:**
  - add a "Session explorer" section with the rules:
    - null is a gap;
    - the live session is sliced from memory and never queried per request;
    - metric lines go through the cache and are never evaluated per push;
    - buckets are keyed with integer arithmetic;
  - add `app.explorer` to the bootstrap list.
- **`Docs/plans/server-backend-feature-gap.md`:** tick "Session explorer feed" with this spec.

## Delivery

Branch `feat/explorer-feed` from `replace-hono-preact`, with three commits, each passing the gates:

1. The pure logic (series, params, slice), the refresher, and their ported tests.
2. The build and queries, `ExplorerService`, the events, the GET, the wiring, and the integration test.
3. The docs.

**Verification limits.** A smoke test with auth unconfigured and no database shows the GET answering 401 and `explorer:subscribe` refused. Rebuilds fail quietly with nothing cached, and the server keeps running. The database path is covered by the unit tests, and by the integration tests once a `_test` database exists.
