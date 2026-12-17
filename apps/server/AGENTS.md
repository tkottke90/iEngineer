# AGENTS.md — apps/server

Express 5 + `ws` API server (ESM, Node 24) with Prisma 8 on PostgreSQL and OIDC login. Run scripts from this directory or with `-w apps/server`; the root scripts do not cover this workspace yet. Gate a change with `npm run typecheck && npm run lint && npm test`.

## Bootstrap

`createApp()` in `src/app.ts` wires everything in order: config → logger → database → DAOs → Redis → persistence → metrics → telemetry (session registry and router, stream consumer) → auth → WebSockets (`app.wss`, `app.channels`) → dashboard feed → session explorer → overlays → camera → `/api` routes → `/o` routes → static `public/`. Each step attaches a service to the Express `app` (`app.config`, `app.logger`, `app.database`, `app.dao`, `app.redis`, `app.persistence`, `app.metrics`, `app.sessions`, `app.raceEvents`, `app.streams`, `app.wss`, `app.channels`, `app.dashboard`, `app.explorer`, `app.overlays`, `app.camera`), typed in `src/types/express.ts`. `start()` listens, seeds the built-in metrics in the background, starts the explorer's refresher, loads the overlays in the background, starts persistence and the camera service, recovers the live sessions (`app.sessions.recover()`) and starts the idle sweep, then starts the stream consumer. `stop()`, run on `SIGTERM`/`SIGINT`, stops them and the dashboard feed and closes the sockets, the HTTP server and Redis. Reach services through `app` (or `req.app`), and use `req.logger`: a per-request child logger carrying the request id.

## Config

- `@tkottke90/config-manager` loads the schema in `src/types/config.ts` from `CONFIG_DIR` (default `../../.config-local`, the repo root's). Every section has a zod default so the server starts with no config file.
- A new section is a schema added to `ConfigSchema`, read with `app.config.getSection('<name>', Schema)`.
- The Prisma CLI does not read this config: run by hand, it connects with `DATABASE_URL` from `.env` (`prisma.config.ts`). The migration gate passes the config's database instead (see Database), so only hand-run CLI commands depend on `DATABASE_URL`.

## Database

- Contract-first Prisma 8 (release candidate). The models live in `src/prisma/contract.prisma`; after editing it, run `npm run contract:emit` and commit the regenerated `contract.json` / `contract.d.ts`.
- Schema changes are migrations: `npx prisma migration plan` writes a package under `migrations/app/` (with snapshots under `migrations/snapshots/`). Planned packages and snapshots are generated; use `npx prisma migration new` for a hand-written one.
- The migration gate (`src/scripts/db-gate.ts`, design in `Docs/Specs/server-migration-gate.md`) applies pending migrations before the server starts: `npm run dev` and `npm start` run it first, and `npm run db:migrate` runs it alone. It migrates the database in the server's config, reading `prisma db migrate --json` (the CLI exits 0 even when it fails). An unreachable database warns and the server starts anyway; any other failure stops it.
- Dev passes `--advance-ref`, so `migrations/app/refs/db.json` follows the database to the newest migration; commit it with the migration package that moves it. Production advances no ref.
- The contract was introspected from the hub's database, so it also describes the `apps/hub-server` tables and `_migrations`.
- `src/database.ts` builds the runtime client from `app.config`. `src/prisma/db.ts` builds a second client from `DATABASE_URL` and exists for the `Db` type: import it with `import type` only.

## Redis

Redis is the only boundary with the Tauri client. Read `Docs/Specs/contracts/redis-streams.md` and `camera.md` before changing anything here. The design and the remaining work are in `Docs/plans/server-redis-parity.md`.

- `RedisService` (`src/entities/redis-service.ts`, on `app.redis`) owns every connection. Use `command` for non-blocking commands. Anything that blocks or subscribes takes its own connection from `duplicate(purpose)`, which `close()` also quits. Connections retry forever: a Redis outage must not stop the server starting.
- The `redis` config section holds the URL (overridden by `REDIS_URL`), the consumer name and `keyPrefix`. Consumer groups are `<keyPrefix>:<processor>`. A second server sharing a Redis (say, next to `apps/hub-server`) needs its own prefix: two servers in one group split the telemetry between them.
- `StreamConsumer` (`src/entities/stream-consumer.ts`, on `app.streams`) reads the four streams. Every entry is acked once its handler has run (retried `maxAttempts` times, then dropped), so the pending list only holds what a crash interrupted. At startup it processes that backlog, ignoring entries more than a minute old, then seeds the newest event per client, then reads new entries.
- `parseEntries` (`src/utils/stream-entries.utils.ts`) is the wire format, and `src/utils/telemetry-decode.utils.ts` is the only place SDK names map to `LiveFrame`/`SessionFrame`. Keep both in step with the hub's copies until the hub is gone.
- `SessionRouter` (`src/entities/session-router.ts`) is the stream consumer's handler: it decodes each entry once, records every client's latest frames (`ClientFrames`, `app.sessions.clients`), and routes the entry to its session's `SessionContext` (design: `Docs/Specs/concurrent-sessions.md`). Keep the 60 Hz path to a decode, a store write and the context's live handler.
- `CameraService` (`app.camera`) validates, targets a client from presence, publishes `camera:command` and waits for its `camera:ack`. Every request ends in exactly one outcome. The `camera:*` WebSocket events wrap it, and each change (a presence change, a command's outcome) pushes the dashboard feed, whose camera panel carries that state.
- Only the server writes `<keyPrefix>:*` keys, including each live session's members (`<keyPrefix>:session-members:<key>`), which gate who may watch. Redis runs with ACL users (`infra/redis/start.sh`): `iengineer-server` has everything; a client can only `XADD` telemetry, `SETEX` its presence, `SUBSCRIBE camera:command` and `PUBLISH camera:ack`, and the default user is off. A new command a client sends must be added to `CLIENT_ACL_RULES` and to the `iracing-client` line in `start.sh` (a test keeps them equal).
- Each registered client has its own Redis user, `client-<clientId>` (`ClientCredentials`, `src/entities/client-credentials.ts`, `Docs/Specs/client-redis-credentials.md`). Registration sets a new password and answers it once; DELETE deletes the user. Those users live only in Redis's memory, so `rebuild()` restores them from `clients.redis_password_hash` at start and on every `ready` of the command connection, and deletes `client-*` users with no registration. `redis.clientUrl` is the address handed to clients (no credentials); unset, registration answers `redis: null`. The shared `iracing-client` user is for development tools only, and `start.sh` creates it only while `REDIS_CLIENT_PASSWORD` is set.
- The analysis pipeline writes race events (`<keyPrefix>:events`, `<keyPrefix>:events:ring:<sessionId>`), the race-state snapshot (`<keyPrefix>:race-state:*`) and recovery checkpoints, all with the hub's keys under the default prefix.

## Analysis pipeline

A faithful port of the hub's pipeline (`Docs/plans/server-analysis-pipeline.md`, whose feature map lists where each hub piece went). Ported classes keep their hub names, methods, thresholds and comments so they can be diffed against the hub; suspected hub bugs were carried over deliberately, not fixed. Change behaviour only on purpose, and then in both places or not at all until the hub is retired.

- Deliberate differences from the hub:
  - A value the pipeline did not measure is `null`, never 0 (hero state, the race-event envelope, the fuel model), and a live frame more than 2 s old counts as unmeasured (`TelemetryStore.freshLive`). See `Docs/Specs/unknown-is-null.md`.
  - The gap model pairs only classified cars, drops pairs that are no longer adjacent, rates gaps in s/lap over a time window and fires each `gap:*` event once per episode. See `Docs/Specs/gap-model-battles.md`.
  - `StrategyEngine` estimates our fuel when no in-car reading arrives (a team race with the client's driver out of the car): it follows our car in the session frame's field arrays and counts down from an anchor (a lap's first reading, a stop's assumed fill, a full tank at the start) at fuel per lap measured this session or set per car and track. `fuel.source`/`perLapSource`/`anchor` say which; `hero:fuel_critical` fires only on a measured level. The hub reports provenance only. See `Docs/Specs/pit-plan-fuel-estimate.md`.
  - `CarStatusTracker` (`src/entities/car-status.ts`, owned by `SessionProcessor`) gives every car a `CarState.status` from a 3 s window of its progress: racing, pit, out, or trouble (off track, stopped, slow, towing). Without a fresh live frame a car keeps its status. Entering or leaving trouble publishes `hero:`/`competitor:status_change`. Rules: `Docs/Specs/race-control-spotter-view.md` §1a.
- **Sessions.** Each live session base has one `SessionContext` (`src/entities/session-context.ts`): its own `TelemetryStore`, `RaceState` and `AnalysisPipeline`, and the client that drives it (the first to send, until silent 5 s; the others are recorded only). A context touches no globals and no other context. `SessionRegistry` (`app.sessions`) holds them: `get(key)`, `list()` (oldest first), `ofClient(id)`, and listeners (`onChange(reason, ctx)`, `onTransition`, `onAcceptedChange`, `onOpened`, `onClosed`) that span every context. Live consumers read the context of the caller's view (`contextOf` in `src/sessions.ts`), never a "current" one.
  - An offline session's base is `local-<clientId>-<ts>`. At most `pipeline.maxLiveSessions` (100) contexts are open; over the cap a session is recorded only, with one warning. A session with no entry for `pipeline.idleSessionMs` (120 s) is ended (`session_end`) and closed. A context whose handlers fail 50 times in a row is closed.
  - Recovery: each context checkpoints its identity in the hash `<keyPrefix>:session-identities` (base → key, session number, driving client); `recover()` reopens them, up to the cap, before the consumer starts.
  - `/api/health` reports `sessions` (live and open counts, event-loop p99, handling time per context), also logged every minute.
- `AnalysisPipeline` is a context's analysis. Its handlers take decoded frames and events, are not idempotent (the consumer gives them one attempt), and `dispose()` drops its shared listeners when the context closes.
- Components: `SessionTracker` (session key), `StrategyEngine` + `FuelModelEngine` (the player's laps, fuel, pit stops), `SessionProcessor` / `SessionEventProcessor` / `LiveProcessor` + the gap and tire models (field race state, flags, events, the snapshot), `CarTracker` and its helpers (every car's drivers, stints, laps, pit stops, incidents, samples), `CheckpointStore` (Redis recovery). `RaceState` (per context) and `RaceEventPublisher` (`app.raceEvents`, shared) are injected instead of the hub's `globalThis` modules.
- The player's car has two writers: `StrategyEngine`'s sound laps and pit stops win; `CarTracker`'s are kept when the live stream had a gap (`AnalysisPipeline.persistCarRecord`).
- Subscribe to changes with `app.sessions.onChange` (it names the context); wrap browser pushes in `createChangeNotifier` (it coalesces 60 Hz changes).
- Persistence (`app.persistence`) is the hub's bounded queue and raw-SQL writer on its own small `pg` pool, never on the live path. The writer's SQL names tables Prisma owns; `pg-writer.utils.contract.test.ts` fails if they drift. Tunables are in the `pipeline` config section. While PostgreSQL is down the queue holds up to `pipeline.persistence.boundaryMax` (2,000) laps, pit stops and other boundary records and `queueMax` samples; a missing table or column is retried like an outage, other data errors drop the batch. Retention runs at start and hourly and deletes samples only. `RaceEventPublisher` also enqueues every race event (`race_event`, a boundary record) into `race_events`, so a session's whole event history is kept, not only Redis's last 100. On shutdown `stop()` drains the queue for up to `pipeline.persistence.shutdownDrainMs` (5 s) and logs anything left unwritten; a container should allow a stop grace period of about 20 s, since a batch already sent can take up to the 10 s statement timeout.
- Read-only routes: `/api/v1/strategy`, `/race-state`, `/fuel-model`, `/tire-model`, `/events/recent`.
- Fuel settings per car and track: `fuel_settings`, `FuelSettingsDao`, and `FuelSettingsStore` (`app.fuelSettings`, `src/entities/fuel-settings.ts`), an in-memory cache written PostgreSQL-first, so the strategy never waits on the database. The pipeline gives the strategy the setting for the session's car and track on each session event; a save reaches it at once. `GET/PUT /api/v1/fuel-settings/current` (signed-in, `src/handlers/fuel-settings.ts`).
- `GET /api/v1/sessions/:key/events` (signed-in, `src/handlers/sessions.ts`) pages through a session's stored race events, oldest first: `type` (types or `prefix:`), `carIdx`, `after` (cursor), `limit` (1–1000, default 200). `RaceEventsDao` keysets on `(ts, id)`.
- `scripts/pipeline-parity.mts` replays a simulated session into both the hub's pipeline and this one and diffs every output. Run it after changing either: `npx tsx scripts/pipeline-parity.mts --redis redis://localhost:6379/15`. It needs a Redis database other than 0. It blanks the fields the two differ on by design (`blankKnownDivergences`); extend that list only for a documented difference, never to silence an unexplained one.

## Metrics

A faithful port of the hub's configurable metrics (`Docs/Specs/server-metrics.md`, contract `Docs/Specs/contracts/metrics-api.md`). File names follow the hub's, so each can be diffed against its original.

- Definitions are declarative JSON, validated against the whitelist (`src/utils/metrics-whitelist.utils.ts`, `metrics-validate.utils.ts`) and compiled to one parameterized SELECT (`metrics-query.utils.ts`). Never build SQL from user input and never add free-form expressions; a new field is a whitelist edit.
- `MetricsService` (`src/entities/metrics/metrics-service.ts`, `app.metrics`) runs the store, evaluator and session queries on its own pool: two connections, a 3 s statement timeout, apart from persistence. Evaluation runs only on request, never on the ingestion path. A database outage becomes `MetricError('unavailable')` (503).
- No data is `null`, never 0. Built-ins are seeded on start (retrying while PostgreSQL is down) and are read-only.
- Driving time per driver (`drivingTimeByDriver`, `src/entities/car-queries.ts`, the hub's `cars/queries.ts`) runs on the same pool through `app.metrics.drivingTime` and is served at `/api/v1/metrics/sessions/:key/cars/:carIdx/drivers`; the overlay-metrics evaluator will use it for teammates.
- `/api/v1/metrics` (`src/handlers/metrics.ts`) needs a signed-in user for every route. `MetricError` is an `HTTPError`: its status follows its code, and `{ code, errors }` reaches the client as `details`.

## Session explorer

A port of the hub's explorer (`Docs/Specs/server-explorer-feed.md`, contract `Docs/Specs/contracts/explorer-feed.md`). The pure logic keeps the hub's names (`src/utils/explorer-series.utils.ts`, `explorer-params.utils.ts`, `explorer-slice.utils.ts`); the cache, metric lines, loader and runner are `ExplorerService` (`src/entities/explorer/explorer-service.ts`, `app.explorer`) on a pool of its own.

- Each live session's series are an in-memory snapshot, rebuilt only while a socket watches that session, by a background refresher (`src/entities/refresher.ts`, the shared rate-limited rebuild helper): at most every 5 s on laps, pit stops and session changes, at least every 10 s, never on telemetry frames. A rebuild reads only samples newer than a watermark, in chunks that fit the statement timeout; a failed one keeps the previous snapshot as `stale`.
- Slices are cut from memory: never query PostgreSQL per request for the live session. A finished session is built once and kept (three at most).
- Null is a gap, never 0. Bucket with `bucketKey` (integer arithmetic): `floor(2.3 / 0.1)` is 22 and merges neighbouring buckets.
- Metric reference lines go through the service's cache (stale-while-revalidate); never evaluate per push.
- Transport: after each rebuild `explorer:changed` goes to that session's `explorer:<sessionKey>` room, and each client fetches its own slice from `GET /api/v1/explorer`. Both need a signed-in user; the GET always answers 200, a database problem being an `unavailable` or `stale` slice.

## Overlays

A port of the hub's overlays (`Docs/Specs/server-overlays-serving.md`, `server-overlays-editor.md`, `server-overlays-metrics.md`, contract `Docs/Specs/contracts/overlays.md`). The store, renderer, context builder, data feed, editor helpers, previews and metric evaluator keep the hub's names under `src/entities/overlays/`; `OverlayService` (`overlay-service.ts`, `app.overlays`) owns them, the store on a pool of its own. `createOverlayRouter` (`src/handlers/overlays.ts`) serves `/o/*`; `createOverlayEditorRouter` and `createStyleEditorRouter` (`src/handlers/overlay-editor.ts`) serve `/api/v1/overlays` and `/api/v1/styles`.

- Serving is cache-first: `/o/*` reads the in-memory `OverlayStore` and the race state, and may read live metric values from Redis. It never reads PostgreSQL. Writes go to PostgreSQL first, then update the cache. The store loads at startup with a backoff retry; until then pages answer `503`.
- Routes live under the fixed `/o/` prefix and are public (OBS has no credentials) and CORS-open. `_`-prefixed names are system routes; slugs and file paths can never start with `_`. The router is strict, because relative URLs inside an overlay depend on the trailing slash.
- `browser/filters.js` is the one filter implementation, imported by the renderer and served to the browser runtime. Change filters there only. `browser/runtime.js` and `browser/filters.js` stay byte-identical to the hub's while both exist.
- `tsc` does not emit `.js` or `.njk` from `src`: `npm run build` copies `src/entities/overlays/browser/` and `seeds/` into `dist/` (`scripts/copy-overlay-assets.mjs`). Add any new non-TypeScript overlay file there. The vendored Nunjucks slim build and idiomorph are read from `node_modules` at startup.
- Render Nunjucks with the callback API. The synchronous API throws include errors out of its task queue and crashes the process.
- Match errors with `isOverlayError` / `isRenderError`, as on the hub. `OverlayError` is an `HTTPError`: its status follows its code, and `code` plus any details reach the client as `details`.
- The editor API needs a signed-in user; `/o/*`, previews included, stays public. Every editor route gets the store from `app.overlays.requireStore()`, which answers 503 until it has loaded.
- Paths and OBS URLs (`Docs/Specs/overlay-public-urls.md`): an overlay or style is named by its path, `<owner public id>/<slug>` (`users.public_id` is SHA-256 of the sub, 16 hex characters; slugs are unique per owner). The store holds items by id and rebuilds its path index after any write that moves one. An overlay is served only at `/o/<path>/<key>/`, its `_data` and `_style/` included: `store.serve(path, key)` checks the key and the key's user's access in memory, from `users.groups`, a snapshot `loadUser` writes because OBS carries no token. Every failure is the same 404. Keys live in `overlay_keys`, one per user per overlay, made by `PUT …/url`. `api.publicUrl` (optional, an http(s) origin) is the address Copy URL puts in front of the path; unset, the browser's own (`Docs/Specs/overlay-public-url-origin.md`).
- Ownership (`Docs/Specs/overlay-ownership.md`): each overlay and style has one fixed owner (`owner_id`) and viewers (`overlay_viewers`, `overlay_style_viewers`: a user or an OIDC group per row), cached as the bundle's `grants`. `accessOf` (`access.ts`) gives the caller's role from the grants and the token's current groups; check it with the router's `can(kind, level)` on every `:slug` route. No access is a 404, never a 403, so a route never tells a caller what exists. Unowned items are claimed by the next OIDC sign-in (`claimFor`).
- Editor bodies are checked for type with zod at the router (`parseBody`); value rules (slugs, paths, kinds, limits, ranges) stay in the store and `files.ts`. The editor routes have their own 10 MB JSON parser, mounted before the global one in `createApp`.
- Metrics in overlays (`metrics/overlay-metrics.ts`, `app.overlays.metrics`): a background evaluator keeps the exposed metrics evaluated per alias in an in-memory snapshot per live session, on its own pool (two connections, 3 s timeouts) so rebuilds never hold the metric routes' connections. Its refresher rebuilds at most every 5 s on laps, pit stops and session changes, within 1 s of a camera cut, and every 10 s; one rebuild evaluates at most 300 entries, two at a time. `/o/*` never evaluates: the feed reads `input()`, and sample data reads `exposed()`. No data is `null`, never 0; a failed evaluation keeps the old value marked stale. Match errors with `isMetricError`.
- Previews live in memory (`app.overlays.previews`: 10 minutes after the last update, 50 sessions) and are served at `/o/_preview/<id>/`.
- Uploads go through multer (`src/handlers/overlay-upload.ts`): memory storage, 5 MB a file, 200 files, a 26 MB request cap checked before parsing, and `defParamCharset: 'utf8'` so file names are not read as latin1.
- Whose data (`Docs/Specs/concurrent-sessions.md` §3): a keyed URL shows its key holder's live view (`overlays.liveFeed(userId)`, the view cached 1 s), a preview its editor's; with none, sample data. There is one data feed per view, versioned through a change notifier on its context (at most 5 times a second, plus a 1 s heartbeat); the context and its JSON are built once per version, however many overlays poll. The context builder's `heroIdx` gives car data only when the view's car is the player car.
- The CSP on pages comes from `overlayCsp(overlays.cspExtra)`.

## DAOs and DTOs

- A DAO extends `BaseDao<Collection>` (`src/entities/base-dao.ts`: CRUD by numeric `id`), implements the `collection` getter, and is registered in `DaoList` (`src/dao/index.ts`) so it is reachable as `app.dao.<name>`. Derive row types with `RowOf<>` / `CreateOf<>` / `UpdateOf<>` so they track the contract.
- DTOs (`src/dto/`) are a zod schema plus a mapper from the row to the API shape.
- Users: the OIDC claims are the source of truth for identity and are never stored. The `users` row holds only what the app owns (`sub`, a fallback `displayName`, `iracing_id`); `toUserDTO` joins it with the current claims.

## Auth

- OIDC (Authentik) through `openid-client` + passport, all in `src/entities/auth-strategies.ts`. With `auth.open_id_config` unset, auth is disabled and logs a warning.
- After sign-in, a failed sign-in (`?login=failed`) and logout, the browser goes to the app: `auth.redirectUrl`, else `api.publicUrl`, else the callback's host (`appUrlOf`, `src/config.ts`; `Docs/Specs/auth-redirects.md`). In dev, set `auth.redirectUrl` to the Vite address so the API at :3000 sends you back to it.
- Protect a route with `passport.authenticate(COOKIE_STRATEGY_NAME, { session: false })`; `req.user` is then a `UserDTO`.
- Desktop sign-in (`Docs/Specs/contracts/desktop-identity.md`): the Tauri client signs in against a separate public provider (`auth.desktop: { issuer, clientId }`; unset turns it off). `requireDesktopUser` (`src/entities/desktop-auth.ts`) checks its bearer JWT against that provider's JWKS (issuer, `aud` = the desktop client id) and only looks the user up by `sub`: it never creates users or writes their groups. It is separate from the cookie strategy, and `desktopUserOf(res)` gives the caller.
- `ClientRegistry` (`src/entities/client-registry.ts`) maps desktop clients to users: memory for the session path, PostgreSQL first on writes, loaded in `start`. `IracingLinker` links a registered client's live `player_user_id` to its user; `SessionRouter` calls it on every client's session event, and it runs off the session path, once per sighting. The rules (link, pending `different`/`taken`, accept) are in `UserDao.noteIracing`/`acceptIracing`, in one locked transaction each.
- **Who sees which session** (`Docs/Specs/session-bindings.md`).
  - **Bindings.** `user_sessions` binds users to sessions. Its source is `client` (an owned client streamed the session) or `iracing_id` (the user's linked account drove in it), and each row carries the user's car.
  - **Admins.** `auth.adminGroup` names the OIDC group of admins, who see everything. Unset means no admins.
  - **History routes.** `src/entities/session-access.ts` (`sessionAccess`, `requireSession`, `viewerOf`) is the one check. A session the caller may not see answers 404, like a missing one.
  - **Car data.** Fuel, inputs and pit service are limited to the caller's cars. The metric compiler adds a bound `car_idx = ANY($n)` (for telemetry: an `EXISTS` on `car_occupancy`), and the explorer slice blanks other cars'.
  - **`SessionMembership`** (`src/entities/session-membership.ts`, `app.sessionMembership`) keeps each live session's members in Redis, as `<keyPrefix>:session-members:<sessionKey>` (`userId → car`).
    - It is fed by `SessionRouter` (every client's session event, with its context's base), each pipeline's session start and end, and occupancy records.
    - `liveViewOf(userId)` is a user's live view: the oldest live session they are bound to, with their car. Live feeds, REST reads, the explorer, metrics, fuel settings and overlays all start from it; `clientsIn(sessionKey, carIdx)` targets camera commands.
    - Each new binding is a `user_session` record on the persistence queue. Nothing in it touches PostgreSQL or throws.
  - **Account changes.** Linking, taking or unlinking an iRacing account backfills, moves or drops its `iracing_id` rows in the same `UserDao` transaction. `onIracingChange` then updates the live hash.
  - **`LiveViewers`** (`src/entities/live-viewers.ts`, `app.liveViewers`, `Docs/Specs/live-views.md`) gives each live socket a view: the viewer's live session (`liveViewOf`) and their car (a member's from the hash; an admin's `live:select` pick within their own session, else their car, else the player car), or none (parked: `system:error:not_bound`, still subscribed).
    - Sockets sit in rooms named after their view (`roomOf` in `src/utils/live-view.utils.ts`). The server moves them, with `live:scope` and `<feed>:reset`, on `<keyPrefix>:session-members:changed` (joins and removals), on a context's transitions (5 s grace), on contexts opening and closing, and on `onAcceptedChange`.
    - `raceView`/`dashboardView`/`eventVisible` cut a view: only the player car has car data (hero fuel and inputs, strategy, `hero:*` events). `/strategy`, `/fuel-model` and `/tire-model` answer only the player car's view (`requirePlayerView`).
    - Camera control is per car: `SessionMembership.clientsIn(carIdx)` is what a socket may see and command.
- Tokens live in httpOnly cookies and refresh happens in middleware ahead of the cookie strategy, with one shared grant per refresh token. The comments in that file carry the provider quirks behind each choice; read them before changing the flow.

## HTTP

- Routes mount under `/api`; versioned endpoints go in `src/routes/v1/` (`/api/v1/...`), and handlers in `src/handlers/` as Express handlers or routers.
- Validate requests with the zod middleware in `src/middleware/validation.ts` (`ZodBodyValidator`, `ZodQueryValidator`, `ZodParamValidator`, `ZodIdValidator`). It reports failures as `BadRequestError` (`src/errors/http.ts`).
- Errors reach the client through `error_middleware` as `{ message, details }`, where `details` is the error's metadata. A 5xx answers `Internal server error` unless the error is an `HTTPError` with `expose` set (`MetricError` does), for messages the client must see such as "the database is not reachable".

## WebSockets

- Clients connect on `/ws`. Every message is JSON `{ type, message?, details?, ... }` (`src/types/websockets.ts`), routed by `type` through a `WebSocketRouter` (`src/entities/websocket-server.ts`).
- A router mounted with `use(prefix, router)` exposes its events as `<prefix>:<event>`; register event groups in `src/events/index.ts`.
- A handler returns an event to reply to the sender (sent as `<event>:reply` when it has no `type`) or nothing to stay silent. Bad messages, unknown events and thrown errors reply as `system:error:*`. `WsServer.broadcast` sends to every client.
- A socket's user is looked up from the access-token cookie as soon as it connects (`createSocketAuthenticator`) and remembered; a handler awaits `req.user()` for it, or `undefined`. An upgrade cannot set cookies, so the socket never refreshes a token itself. With auth unconfigured there is never a user, so `camera:set` and `dashboard:subscribe` are refused.
- Sockets join the room under their user's `sub` (an anonymous one under `anon:<uuid>`), so one user's tabs share an entry. `/logout` identifies the user before ending the session and calls `app.wss.disconnectUser(sub)`, which closes all their sockets with 4001 `Logged out`.
- Feeds are channels (`ChannelHub`, `app.channels`): a socket subscribes, `publish` goes only to that channel's open subscribers, and a closed socket leaves every channel. Use a channel for anything pushed repeatedly; `broadcast` is for rare messages every client needs.
- The live feeds (`dashboard`, `race`, `events`, `explorer`) are per view: their handlers are one factory (`src/events/live.ts`), sockets join through `app.liveViewers`, and a publisher loops over `activeViews(feed)`, building once per view and publishing to `roomOf(feed, view)`. Never publish per telemetry frame, and never build per socket.
- The dashboard feed (`src/dashboard.ts`, `Docs/Specs/server-dashboard-feed.md`): `dashboard:subscribe` (signed-in) replies with the view's `DashboardDTO`; `dashboard:update` pushes follow pipeline and camera changes through `createChangeNotifier`, live telemetry coalesced to 200 ms, a 1 s heartbeat, and no work while no view has a subscriber. `GET /api/v1/dashboard` returns the caller's view.
- Protect an HTTP route with `requireUser` (`src/middleware/auth.ts`) rather than `passport.authenticate` directly: it answers 401 when auth is not configured instead of failing on an unknown strategy.
- Event routers that need services are built by factories that take them (`createEventsRouter(app)`), not module-level singletons.

## Testing

- Mocha + Chai + Sinon. Specs sit beside the code (`src/**/*.test.ts`) or in `test/`.
- Tag every `it` name with a `TestTypes` value (`test/helpers/test-types.ts`: unit, orchestration, external orchestration, as defined by the `developer-testing` skill) so suites filter with `mocha --grep`.
- `test/integration/` holds integration tests against real services. They skip unless their URL is set, and never read the server's own `REDIS_URL` / `DATABASE_URL`, since they delete data:
  - Redis: `REDIS_TEST_URL` must name a database other than 0 (`REDIS_TEST_URL=redis://localhost:6379/15 npx mocha test/integration/redis-round-trip.test.ts`).
  - PostgreSQL: `DATABASE_TEST_URL` must name a database ending in `_test`; the test applies the Prisma migrations to it and drops the tables afterwards (see its header).
- DAO tests stub the Prisma collection and name the Prisma API version they were written against in a `// Contract:` comment.

## ESM conventions

- Relative imports in TypeScript use the `.js` extension (`import { x } from './x.js'`). `tsx` resolves one without it; the built server (`node dist/…`) does not.
- Use `import.meta.dirname` for paths relative to a module.
