# Backend features the hub has and the server lacks

**Status:** complete, 2026-12-14. Every feature below is ported and merged into `replace-hono-preact`, each with its own spec. What remains is the debt at the end: tests that have never run and checks that need a live environment.
**Scope:** work inside `apps/server` only. `apps/frontend` and every UI are out of scope for now.
**Context:** `apps/server` replaces `apps/hub-server`. The Redis layer (`server-redis-parity.md`) and the analysis pipeline (`server-analysis-pipeline.md`) are already ported. This document lists what is left on the backend.

## Summary

Below the UI, the server now matches the hub. When this analysis was written (2026-12-13) it already had Redis, camera control, the analysis pipeline, persistence, the read-only pipeline routes and health checks; every user-facing feature was missing. All of them are now ported: four backend features (overlays in three parts) and the two pieces of groundwork they needed. Leaving the UI out removed only the in-app docs pages.

The "Hub code" column counts lines in `apps/hub-server/src`, tests excluded, to show relative size. A port is not a line-for-line copy. Each hub feature is built on hono-preact loaders, actions and live loaders, which become Express routes and WebSocket events on the server, so every feature needs its own design.

| Done | Feature                   | Backend work                                                                                                                                                              | Hub code                                                              | Depends on                                                       | Spec                                    |
| ---- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------- |
| [x]  | WebSocket channels        | A subscribe and push layer over `WsServer` for the hub's live channels (`dashboard`, `explorer`)                                                                          | `realtime/` (~60)                                                     | none                                                             | `Docs/Specs/server-dashboard-feed.md`   |
| [x]  | Live dashboard feed       | Build `DashboardDTO` and push it over a channel, throttled; add a GET for the first load                                                                                  | `dashboard/`, `pages/home.server.ts` (~310)                           | WebSocket channels                                               | `Docs/Specs/server-dashboard-feed.md`   |
| [x]  | Multi-driver read queries | Port `cars/queries.ts`, the read side of the multi-driver tables (driving time per driver)                                                                                | `cars/queries.ts`                                                     | none                                                             | `Docs/Specs/server-driving-time.md`     |
| [x]  | Configurable metrics      | Definition validation, the query compiler, the evaluator on its own pool, built-ins, and the `/api/metrics` routes                                                        | `metrics/` (~1,400), plus the manage page's actions                   | none                                                             | `Docs/Specs/server-metrics.md`          |
| [x]  | Session explorer feed     | Background series cache and refresher, slicing, metric lines, a live push and a GET for a slice                                                                           | `explorer/` (~1,290)                                                  | WebSocket channels, configurable metrics                         | `Docs/Specs/server-explorer-feed.md`    |
| [x]  | Overlay serving           | `OverlayStore`, Nunjucks rendering, the context builder, `/o/*` serving, the `/o/_data` feed, shared-style injection, the browser runtime and filters, the first-run seed | `overlays/` serving half (~2,100)                                     | Configurable metrics                                             | `Docs/Specs/server-overlays-serving.md` |
| [x]  | Overlay editor API        | Create, update, delete and duplicate overlays and styles, file uploads, previews (`/o/_preview/*`)                                                                        | `editor-api.ts`, `previews.ts` (~280), plus the editor pages' actions | Overlay serving                                                  | `Docs/Specs/server-overlays-editor.md`  |
| [x]  | Metrics in overlays       | The background evaluator and cache that fill `data.metrics`, and the aliases                                                                                              | `overlays/metrics/` (~510)                                            | Overlay serving, configurable metrics, multi-driver read queries | `Docs/Specs/server-overlays-metrics.md` |

## Features

Each section below is the analysis as written before the work started; the table above links the spec that settled it. Where the port changed the hub's behaviour on purpose, the spec says so (for example: the dashboard, metrics, explorer and overlay editor need a signed-in user on the server).

### WebSocket channels

The hub's live loaders run on signal channels (`apps/hub-server/src/realtime/channels.ts`): a page subscribes, and the server pushes when the data changes. The server has `WsServer.broadcast` and event routers, but nothing for subscriptions.

The dashboard and the explorer both need a small layer:

- clients subscribe to a named channel;
- the server pushes to that channel's subscribers;
- pushes are throttled, with `createChangeNotifier`, which already exists.

Contract: `Docs/Specs/contracts/browser-feed.md` and `explorer-feed.md` describe the feeds; the transport changes from hono-preact signals to WebSocket events.

### Live dashboard feed

The hub's home page reads `DashboardDTO` (`packages/types/src/dashboard.ts`) through a live loader on the `dashboard` channel. The DTO carries:

- connection state and client presence;
- persistence health;
- the session and its phase;
- telemetry ages and staleness;
- strategy;
- the field and battles.

Backend work:

- **The builder.** A `DashboardDTO` builder, like `dashboard/build-dto.ts`, reading `app.telemetry`, `app.race`, `app.pipeline.strategy`, `app.persistence.stats()` and camera presence.
- **The push.** A throttled push on `app.pipeline.onChange`, through `createChangeNotifier`.
- **The first load.** A GET that returns the current DTO, so a client has data before the first push.

Already in place:

- every input above;
- `createChangeNotifier`;
- `WsServer.broadcast`;
- the `camera:set` socket event, which covers the hub's camera-switch action.

Contract: `Docs/Specs/contracts/browser-feed.md`.

### Multi-driver read queries

`apps/hub-server/src/cars/queries.ts` reads the multi-driver tables, for example driving time per driver. The pipeline port took only the write side, so the server has no equivalent. Only metrics in overlays (the overlay-metrics evaluator) uses it; configurable metrics does not. Done: `drivingTimeByDriver` runs through `app.metrics.drivingTime` and is served at `/api/v1/metrics/sessions/:key/cars/:carIdx/drivers` (`Docs/Specs/server-driving-time.md`).

### Configurable metrics

Metric definitions are declarative JSON, checked against a field whitelist and compiled to one parameterized SELECT. Never build SQL from user input; a new field is a whitelist edit. Evaluation runs on request, on its own small pool with a short statement timeout. "No data" is `null`, never 0.

Backend work:

- **Definitions:** validation (`whitelist.ts`, `validate.ts`) and the query compiler (`query.ts`).
- **Evaluation:** the evaluator (`evaluate.ts`), on its own pool (`pool.ts`).
- **Storage:** metric CRUD in the `metrics` table (`store.ts`). Built-in metrics are seeded at startup and are read-only.
- **The routes** (`metrics/routes.ts`):

  | Route                                    | Purpose              |
  | ---------------------------------------- | -------------------- |
  | `GET /api/metrics`                       | List                 |
  | `GET /api/metrics/sessions`              | Sessions             |
  | `GET /api/metrics/sessions/:key/targets` | Targets in a session |
  | `GET /api/metrics/:id/evaluate`          | Evaluate             |
  | `POST /api/metrics`                      | Create               |
  | `PUT /api/metrics/:id`                   | Update               |
  | `DELETE /api/metrics/:id`                | Delete               |
  | `POST /api/metrics/:id/clone`            | Clone                |

- **The manage page's actions.** Save, delete and clone in `pages/metrics/manage.server.ts` map onto the routes above.

The `metrics` table is already in the server's Prisma contract. Match errors with `isMetricError`, never `instanceof`.

Contract: `Docs/Specs/contracts/metrics-api.md`. Design: `Docs/Specs/configurable-metrics.md`.

### Session explorer feed

The live session's series are an in-memory snapshot. A background refresher rebuilds it on its own small pool, reading only samples newer than a watermark, in time chunks that fit the statement timeout. A failed rebuild keeps the previous snapshot and marks it `stale`. Loaders slice the cache and never query PostgreSQL for the live session.

Backend work:

- **The cache and refresher:** the series cache (`cache.ts`), the refresher (`refresher.ts`, `runner.ts`), its pool (`pool.ts`) and its queries (`queries.ts`).
- **Building and slicing:** series building (`build.ts`, `series.ts`), bucketing with `bucketKey`, and slicing by session, car and range (`slice.ts`, `params.ts`).
- **Metric lines** (`metric-lines.ts`), cached and refreshed in the background. They are never evaluated per push.
- **The feed:** a push on the `explorer` channel after each rebuild (`feed.ts`), and a GET for a slice.

`null` is a gap, never 0. The `car_samples`, `laps` and `stints` tables are already written by the server's persistence.

Contract: `Docs/Specs/contracts/explorer-feed.md`. Design: `Docs/Specs/session-explorer.md`.

### Overlays

Stream overlays for OBS: Nunjucks templates over live data. OBS loads `/o/*` straight from the server, so this feature needs no frontend at all. Serving is cache-first: `/o/*` reads the in-memory `OverlayStore` and the race state, never PostgreSQL. Writes go to PostgreSQL first, then update the cache.

Backend work:

- **Storage:** `OverlayStore`, the overlay and style tables plus their files (`store.ts`, `files.ts`, `file-rows.ts`).
- **Rendering:** with the Nunjucks callback API (`render.ts`). The synchronous API throws include errors out of its task queue and crashes the process.
- **The context and its catalogue:** the context builder (`context-builder.ts`), and the field catalogue in `packages/types/src/overlay-fields.ts`, which a test keeps in step with it.
- **Serving:** the `/o/*` routes (`routes.ts`). These cover the page, template, files and version; previews; style files; and the browser runtime with its vendored scripts.
- **The data feed:** the versioned `/o/_data` feed (`data-feed.ts`).
- **The browser runtime and filters:** `runtime.js` and `filters.js`. `filters.js` is the one filter implementation, used by both the server and the browser.
- **Editing:**
  - the editor API: create, update, delete and duplicate overlays and styles, plus file uploads (`editor-api.ts`, and `POST /api/overlays/:slug/files` and `/api/styles/:slug/files`);
  - the editor pages' actions;
  - previews (`previews.ts`) and seeded examples (`seed.ts`, `seeds/`).
- **Shared styles:** CSS and assets only. A style's `style.css` is injected ahead of the overlay's own CSS, and a style in use cannot be deleted.
- **Metrics in overlays** (`overlays/metrics/`): a background evaluator, a cache, and aliases (`player`, `camera`, `ahead`, `behind`). It was built in the hub in #17.

The rules carried over:

- routes live under the fixed `/o/` prefix, and names starting with `_` are reserved for the system;
- match errors with `isOverlayError` / `isRenderError`, never `instanceof`;
- on the hub, the editor and upload endpoints are unauthenticated by design until RBAC lands, so overlay authors' template code runs on the server: keep it on a trusted LAN. On the server the editor API needs a signed-in user (`Docs/Specs/server-overlays-editor.md`); `/o/*` stays public, since OBS loads it without credentials.

Contract: `Docs/Specs/contracts/overlays.md`. Designs: `Docs/Specs/overlays.md`, `overlay-styles.md` and `overlay-metrics.md`.

Split into three parts, each with its own spec and branch: serving, the editor API, and metrics in overlays. Serving is done (`Docs/Specs/server-overlays-serving.md`): storage, rendering, the context, `/o/*`, the data feed, shared-style injection, the runtime and filters, and the `driver-tag` seed. The editor API is done too (`Docs/Specs/server-overlays-editor.md`): REST routes under `/api/v1/overlays` and `/api/v1/styles`, signed-in only, multipart uploads and previews. Metrics in overlays are done as well (`Docs/Specs/server-overlays-metrics.md`): the evaluator runs on its own pool and fills `data.metrics`. Overlays are complete on the server.

## Already done or not needed

| Item                                                                                           | State                                                                                                   |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Redis layer, camera control, stream consumer                                                   | Done (`server-redis-parity.md`)                                                                         |
| Analysis pipeline, persistence, race state, events                                             | Done (`server-analysis-pipeline.md`)                                                                    |
| `/api/strategy`, `/race-state`, `/fuel-model`, `/tire-model`, `/events/recent`                 | Done, under `/api/v1/`                                                                                  |
| Health check                                                                                   | Done: `/api/health` replaces `/healthz`                                                                 |
| The seven pipeline bugs and the thirteen other flagged items carried over in the pipeline port | Settled (`Docs/plans/pipeline-flagged-bugs.md`; the last ten by `Docs/Specs/pipeline-flagged-items.md`) |
| SQL migration runner (`_migrations`)                                                           | Not needed: the server's Prisma contract already includes every hub table                               |
| In-app docs pages (`/docs`)                                                                    | Frontend only, out of scope                                                                             |
| UI pages for the dashboard, metrics, explorer and overlay editor                               | Frontend only, out of scope                                                                             |

## Backend debt outside the hub comparison

| Done | Item                                             | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [x]  | Open flagged items                               | All settled on 2026-12-14 (`Docs/Specs/pipeline-flagged-items.md`).                                                                                                                                                                                                                                                                                                                                                                                              |
| [ ]  | The PostgreSQL integration suites have never run | `apps/server/test/integration/`: `persistence` (8 cases), `metrics` (44), `explorer` (5) and `overlays` (9). They skip unless `DATABASE_TEST_URL` names a database ending in `_test`; each applies the Prisma migrations and drops every table, so it must be a disposable database. Until they run, the SQL of persistence, metrics, the explorer and the overlay store is covered only by unit tests with stubbed pools.                                       |
| [ ]  | The Redis round-trip suite                       | `test/integration/redis-round-trip.test.ts` (3 cases) skips unless `REDIS_TEST_URL` is set. Point it at a database other than 0.                                                                                                                                                                                                                                                                                                                                 |
| [ ]  | The Tauri client's Redis tests write to DB 0     | In `apps/tauri-client/src-tauri`, seven publisher tests (`telemetry/publisher_task.rs`) and the replay end-to-end test (`replay/mod.rs`) hard-code `redis://localhost:6379`, the database the hub and the client use, and delete `iracing:*` streams there; the camera listener test reads `REDIS_URL` but defaults to it too. They should read the URL from the environment and default to a test database before anyone runs them on a machine with live data. |
| [ ]  | Tire compound names from real iRacing            | `tire_compounds` (contract v1.4) is checked with the simulator and unit tests. Seeing real names needs a Windows build of the client and a live session or an `.ibt` replay whose YAML has `DriverTires`.                                                                                                                                                                                                                                                        |

## Order taken

All done, in this order:

1. **WebSocket channels and the dashboard feed:** the smallest feature, and the server already had every input. Done (`Docs/Specs/server-dashboard-feed.md`).
2. **Configurable metrics:** the explorer and the overlays both build on it. Done (`Docs/Specs/server-metrics.md`), with the multi-driver read queries alongside (`Docs/Specs/server-driving-time.md`).
3. **Session explorer feed.** Done (`Docs/Specs/server-explorer-feed.md`).
4. **Overlays:** the largest, and it carries the trusted-LAN rule, so it is split in three:
   1. Serving. Done (`Docs/Specs/server-overlays-serving.md`).
   2. The editor API, with previews. Done (`Docs/Specs/server-overlays-editor.md`).
   3. Metrics in overlays. Done (`Docs/Specs/server-overlays-metrics.md`).
