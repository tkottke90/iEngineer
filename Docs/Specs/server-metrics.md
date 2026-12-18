# Design: configurable metrics on the server

**Status:** Implemented 2026-12-13 on `feat/configurable-metrics`.
**Origin:** the "Configurable metrics" row of `Docs/plans/server-backend-feature-gap.md`.
**Scope:** `apps/server` only, backend only (no UI). It is a faithful port of `apps/hub-server/src/metrics/`.
**Contract:** `Docs/Specs/contracts/metrics-api.md`. **Design of the feature:** `Docs/Specs/configurable-metrics.md`.

## Intent

The hub lets a user define metrics as declarative JSON: a source, field, aggregation, filters, a window and an optional series shape. Each definition is validated against a field whitelist and compiled to one parameterized SELECT, then evaluated on request for a session and a car or driver target. Built-in metrics are seeded at startup.

The module is self-contained: about 1,400 lines in 12 files, importing nothing from the hub except its logger. The `/metrics` pages' loaders and actions call the same store functions as the routes, so the routes are the whole backend.

The port keeps the logic and changes only these:

| Change            | Decision                                                                                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it plugs in | Express, the server's file layout, and `app.metrics`                                                                                                                   |
| Auth              | Every route requires a signed-in user. The hub's routes were open and LAN-only.                                                                                        |
| Errors            | Errors use the server's format, `{ message, details }`, not the hub's `{ error, code, errors }`                                                                        |
| Paths             | Routes live under `/api/v1/metrics`                                                                                                                                    |
| Pools             | One dedicated pool serves reads and writes. The hub sent writes to its main pool; the server has no shared raw pool, and single-row writes fit within the 3 s timeout. |

The rules stay as they are:

- never build SQL from user input; every value is a bound parameter, and a new field is a whitelist edit;
- evaluation runs only on request, on its own pool, never on the ingestion path;
- no data is `null`, never 0;
- built-ins are read-only.

## Layout

The hub's file names are kept so each file can be diffed against its original.

| Hub (`apps/hub-server/src/metrics/`) | Server (`apps/server/src/`)           | Notes                                                                 |
| ------------------------------------ | ------------------------------------- | --------------------------------------------------------------------- |
| `types.ts`                           | `types/metrics.ts`                    | Unchanged, except that `MetricError` extends `HTTPError` (see Errors) |
| `whitelist.ts`                       | `utils/metrics-whitelist.utils.ts`    | Pure, copied                                                          |
| `validate.ts`                        | `utils/metrics-validate.utils.ts`     | Pure, copied                                                          |
| `query.ts`                           | `utils/metrics-query.utils.ts`        | Pure, copied                                                          |
| `evaluate.ts`                        | `entities/metrics/evaluate.ts`        | Takes a `Pool`, as in the hub                                         |
| `queries.ts`                         | `entities/metrics/queries.ts`         | Takes a `Pool`                                                        |
| `store.ts`                           | `entities/metrics/store.ts`           | Takes a `Pool`, including `seedBuiltins`                              |
| `builtins.ts`                        | `entities/metrics/builtins.ts`        | Copied                                                                |
| `pool.ts`                            | `entities/metrics/metrics-service.ts` | See `MetricsService`                                                  |
| `routes.ts`                          | `handlers/metrics.ts`                 | See Routes                                                            |
| `format.ts`, `action.ts`             | not ported                            | Display formatting and the page-action wrapper belong to the frontend |
| (new)                                | `entities/metrics/errors.ts`          | `toMetricError`, from the hub's `fail()`                              |

## `MetricsService` (`app.metrics`)

`setupMetrics(app)`, in `src/metrics.ts`, creates the service and attaches it as `app.metrics`.

**The pool.** The service builds its own `pg` pool from the `database` config section, the way `Persistence` does (`connectionUrl` from `src/database.ts`):

- 2 connections, a 3 s connection timeout and a 3 s statement timeout;
- the pool's `error` event is logged as a warning, so an idle client failing cannot crash the process;
- the pool is separate from persistence, so a slow metric can never starve the ingestion writer.

**The methods** are thin wrappers that pass the pool to the ported functions:

| Method                                 | Calls                                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------- |
| `list()`                               | `listMetrics`                                                                    |
| `get(id)`                              | `getMetric`                                                                      |
| `create(input)`                        | `createMetric`                                                                   |
| `update(id, input)`                    | `updateMetric`                                                                   |
| `delete(id)`                           | `deleteMetric`                                                                   |
| `clone(id)`                            | `cloneMetric`                                                                    |
| `sessions(limit)`                      | `listSessions`                                                                   |
| `targets(sessionKey)`                  | `listSessionTargets`                                                             |
| `evaluate(metric, sessionKey, target)` | `evaluateSeries` when the definition's `shape` is `series`, otherwise `evaluate` |
| `liveSessionKey()`                     | Returns `app.telemetry.sessionKey`; it does not touch the pool                   |
| `seed()`                               | See Seeding                                                                      |
| `stop()`                               | Cancels a pending seed retry and ends the pool                                   |

**Seeding.** `seed()` calls the ported `seedBuiltins`. That function is idempotent, keeps built-ins current, and lets a built-in reclaim its slug. A failure is logged and retried after `min(30_000, 2_000 × 2^attempt)` ms, the hub's backoff, with an unref'd timer. `start()` calls it without awaiting, so a database outage at startup never blocks the server.

**Lifecycle.**

- In `createApp`, `setupMetrics(app)` runs after `setupPersistence(app)`.
- `start()` calls `void app.metrics.seed()`.
- `stop()` calls `await app.metrics.stop()` after persistence stops.

## Routes

`createMetricsRouter({ requireUser })`, in `src/handlers/metrics.ts`, returns a router whose first handler is `requireUser`. Passing it in lets tests inject it, so they do not depend on the process-wide auth state. The v1 router mounts it as `/metrics`, with the real `requireUser` from `src/middleware/auth.ts`. Every route answers 401 without a session, and 401 to everyone while auth is unconfigured.

| Route                                                    | Response                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /api/v1/metrics`                                    | `{ metrics }`, built-ins first                                                                |
| `GET /api/v1/metrics/sessions?limit=`                    | `{ live, sessions }`. `limit` is `Number(limit) \|\| 30`, as in the hub                       |
| `GET /api/v1/metrics/sessions/:key/targets`              | `{ cars, drivers }`                                                                           |
| `GET /api/v1/metrics/:id/evaluate?session=&car=&driver=` | `{ metricId, sessionKey, target, ...result }`. `session` defaults to `liveSessionKey()`.      |
| `POST /api/v1/metrics`                                   | `201` and the `MetricRow`. The body is `{ name, description?, definition, exposed?, slug? }`. |
| `PUT /api/v1/metrics/:id`                                | The updated `MetricRow`                                                                       |
| `DELETE /api/v1/metrics/:id`                             | `204`                                                                                         |
| `POST /api/v1/metrics/:id/clone`                         | `201` and the copy                                                                            |

- `/sessions` routes are registered before the `/:id` routes, so `sessions` is never read as an id.
- The hub's input checks, each a `MetricError('invalid')` (400):
  - an id that is not a positive integer (`'bad metric id'`);
  - no `session` and no live session (`'no session: pass ?session='`);
  - a `car` that is empty or not an integer (`'car must be an integer'`);
  - a body that is not a JSON object (`'body must be a JSON object'`). With `express.json()`, that means `req.body` is not a plain object.
- Definitions are checked by the ported validator, which collects every field-level error at once.
- Express 5 passes a rejected handler to the error middleware, so the routes use no try/catch. Errors from the service are passed through `toMetricError` before they are thrown.

## Errors

**`MetricError`** extends `HTTPError` (`src/errors/http.ts`). The status comes from the code:

| Code          | Status |
| ------------- | ------ |
| `invalid`     | 400    |
| `builtin`     | 403    |
| `not_found`   | 404    |
| `conflict`    | 409    |
| `unavailable` | 503    |
| `timeout`     | 504    |

`code` and `errors` (field paths to messages) go in `metadata`. `error_middleware` therefore answers `{ message, details: { code, errors } }`.

**`toMetricError(err)`** returns the error unchanged when it is already a `MetricError`. When the database is unreachable, it returns `MetricError('unavailable', 'the database is not reachable')`. "Unreachable" is the hub's test: an SQLSTATE matching `^(08|57P|53|ECONN|ETIMEDOUT|ENOTFOUND)`, or the pool's connection-timeout and termination messages. Any other error is returned unchanged.

The ported evaluator already turns SQLSTATE `57014`, a cancelled statement, into `timeout`.

**Showing a 5xx message.** `HTTPError` gains a readonly `expose` flag, `false` by default; `MetricError` sets it to `true`.

- For an exposed error, `error_middleware` sends `{ message, details }` on a 5xx as well.
- Every 5xx is still logged as an error.
- An error that is not exposed keeps answering `{ message: 'Internal server error' }`.

## Unchanged

- The definition format, the whitelist and evaluation semantics, and the response bodies.
- The hub.
- `packages/types`: the metric types stay in the server until a second consumer needs them.

## Tests

Developer-testing rules apply: tagged with `TestTypes`, Sinon stubs restored in `afterEach`.

| Unit                                            | Type                                   | Scenarios                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `metrics-validate.utils`, `metrics-query.utils` | unit                                   | The hub's `tests/unit/metrics/validate.test.ts` (20) and `query.test.ts` (21), ported as they are and tagged                                                                                                                                                       |
| `toMetricError`                                 | unit                                   | Each "unreachable" code or message becomes `unavailable`. A `MetricError` passes through. Any other error passes through unchanged.                                                                                                                                |
| `store`, `evaluate`, `queries`                  | external orchestration, stubbed `Pool` | The SQL and parameters sent. A unique violation (`23505`) on the name becomes `conflict`; on the slug, `conflict` with the `slug` path. Updating or deleting a built-in becomes `builtin`. No row becomes `not_found`. `57014` becomes `timeout`.                  |
| `MetricsService`                                | orchestration                          | Each method passes its pool. `evaluate` picks the series path by `shape`. `liveSessionKey` reads telemetry. `seed` retries after 2 s, then 4 s, capped at 30 s (fake timers), and stops once it succeeds. `stop` cancels a pending retry and ends the pool.        |
| `createMetricsRouter`                           | orchestration, stubbed `app.metrics`   | Each route's status and body. The four 400 cases. `/sessions` is not taken as an id. A refusing `requireUser` answers 401 and the service is never called.                                                                                                         |
| `error_middleware`                              | unit                                   | An exposed 5xx answers with its message and details. A 5xx that is not exposed still answers `Internal server error`.                                                                                                                                              |
| Integration                                     | external, real PostgreSQL              | The hub's `tests/integration/metrics.test.ts`, ported to `test/integration/metrics.test.ts`. It is gated on `DATABASE_TEST_URL` (a database ending in `_test`) and applies the Prisma migrations, like `test/integration/persistence.test.ts`; it skips otherwise. |

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

## Docs

- **`Docs/Specs/contracts/metrics-api.md`:** add a "Server (`apps/server`)" section covering the `/api/v1/metrics` prefix, the signed-in requirement for every route, and the error body `{ message, details: { code, errors } }` with the same codes and statuses. The hub sections stay.
- **`apps/server/AGENTS.md`:**
  - add a "Metrics" section with the rules above and the layout;
  - add `app.metrics` to the bootstrap list;
  - add the `expose` rule for errors whose 5xx message the client should see.
- **`Docs/plans/server-backend-feature-gap.md`:**
  - tick "Configurable metrics" with this spec;
  - change "Multi-driver read queries" from a metrics dependency to an overlays one: only the overlay-metrics evaluator uses `cars/queries.ts`.

## Delivery

Branch `feat/configurable-metrics` from `replace-hono-preact`, with three commits, each passing the gates:

1. The types, the pure logic (whitelist, validate, query) and their ported unit tests.
2. The store, evaluator, queries and built-ins, `MetricsService` and seeding, the routes, the `MetricError` and `expose` error handling, and the integration test.
3. The docs.

**Verification limits.** A smoke test with auth unconfigured shows the routes answering 401, and seeding retrying while the database is absent without blocking startup. The database path is covered by the unit tests and by the integration test once a `_test` database exists. Local PostgreSQL access is not available to the agent, the same limit as for persistence.
