# AGENTS.md — apps/server

Express 5 + `ws` API server (ESM, Node 24) with Prisma 8 on PostgreSQL and OIDC login. Run scripts from this directory or with `-w apps/server`; the root scripts do not cover this workspace yet. Gate a change with `npm run typecheck && npm run lint && npm test`.

## Bootstrap

`createApp()` in `src/app.ts` wires everything in order: config → logger → database → DAOs → Redis → telemetry → auth → WebSockets → camera → `/api` routes → static `public/`. Each step attaches a service to the Express `app` (`app.config`, `app.logger`, `app.database`, `app.dao`, `app.redis`, `app.telemetry`, `app.streams`, `app.camera`), typed in `src/types/express.ts`. `start()` listens, then starts the stream consumer and camera service. `stop()`, run on `SIGTERM`/`SIGINT`, stops them and closes the sockets, the HTTP server and Redis. Reach services through `app` (or `req.app`), and use `req.logger`: a per-request child logger carrying the request id.

## Config

- `@tkottke90/config-manager` loads the schema in `src/types/config.ts` from `CONFIG_DIR` (default `../../.config-local`, the repo root's). Every section has a zod default so the server starts with no config file.
- A new section is a schema added to `ConfigSchema`, read with `app.config.getSection('<name>', Schema)`.
- The Prisma CLI does not read this config: it connects with `DATABASE_URL` from `.env` (`prisma.config.ts`). Keep the two pointing at the same database.

## Database

- Contract-first Prisma 8 (release candidate). The models live in `src/prisma/contract.prisma`; after editing it, run `npm run contract:emit` and commit the regenerated `contract.json` / `contract.d.ts`.
- Schema changes are migrations: `npx prisma migration plan` writes a package under `migrations/app/` (with snapshots under `migrations/snapshots/`), and `npx prisma db migrate` applies it. Planned packages and snapshots are generated; use `npx prisma migration new` for a hand-written one.
- The contract was introspected from the hub's database, so it also describes the `apps/hub-server` tables and `_migrations`.
- `src/database.ts` builds the runtime client from `app.config`. `src/prisma/db.ts` builds a second client from `DATABASE_URL` and exists for the `Db` type: import it with `import type` only.

## Redis

Redis is the only boundary with the Tauri client. Read `Docs/Specs/contracts/redis-streams.md` and `camera.md` before changing anything here. The design and the remaining work are in `Docs/plans/server-redis-parity.md`.

- `RedisService` (`src/entities/redis-service.ts`, on `app.redis`) owns every connection. Use `command` for non-blocking commands. Anything that blocks or subscribes takes its own connection from `duplicate(purpose)`, which `close()` also quits. Connections retry forever: a Redis outage must not stop the server starting.
- The `redis` config section holds the URL (overridden by `REDIS_URL`), the consumer name and `keyPrefix`. Consumer groups are `<keyPrefix>:<processor>`. A second server sharing a Redis (say, next to `apps/hub-server`) needs its own prefix: two servers in one group split the telemetry between them.
- `StreamConsumer` (`src/entities/stream-consumer.ts`, on `app.streams`) reads the four streams. Every entry is acked once its handler has run (retried `maxAttempts` times, then dropped), so the pending list only holds what a crash interrupted. At startup it processes that backlog, ignoring entries more than a minute old, then seeds the newest event per client, then reads new entries.
- `parseEntries` (`src/utils/stream-entries.utils.ts`) is the wire format, and `src/utils/telemetry-decode.utils.ts` is the only place SDK names map to `LiveFrame`/`SessionFrame`. Keep both in step with the hub's copies until the hub is gone.
- `TelemetryIngest` applies the one-client-at-a-time rule and writes `TelemetryStore` (`app.telemetry`). Keep the 60 Hz path to a decode and a store write.
- `CameraService` (`app.camera`) validates, targets a client from presence, publishes `camera:command` and waits for its `camera:ack`. Every request ends in exactly one outcome. The `camera:*` WebSocket events wrap it, and each change is broadcast as `camera:status`.
- The server never writes `hub:events`, `hub:events:ring:*` or `hub:race-state:*`. Those were the hub's, and nothing read them.

## DAOs and DTOs

- A DAO extends `BaseDao<Collection>` (`src/entities/base-dao.ts`: CRUD by numeric `id`), implements the `collection` getter, and is registered in `DaoList` (`src/dao/index.ts`) so it is reachable as `app.dao.<name>`. Derive row types with `RowOf<>` / `CreateOf<>` / `UpdateOf<>` so they track the contract.
- DTOs (`src/dto/`) are a zod schema plus a mapper from the row to the API shape.
- Users: the OIDC claims are the source of truth for identity and are never stored. The `users` row holds only what the app owns (`sub`, a fallback `displayName`, `iracing_id`); `toUserDTO` joins it with the current claims.

## Auth

- OIDC (Authentik) through `openid-client` + passport, all in `src/entities/auth-strategies.ts`. With `auth.open_id_config` unset, auth is disabled and logs a warning.
- Protect a route with `passport.authenticate(COOKIE_STRATEGY_NAME, { session: false })`; `req.user` is then a `UserDTO`.
- Tokens live in httpOnly cookies and refresh happens in middleware ahead of the cookie strategy, with one shared grant per refresh token. The comments in that file carry the provider quirks behind each choice; read them before changing the flow.

## HTTP

- Routes mount under `/api`; versioned endpoints go in `src/routes/v1/` (`/api/v1/...`), and handlers in `src/handlers/` as Express handlers or routers.
- Validate requests with the zod middleware in `src/middleware/validation.ts` (`ZodBodyValidator`, `ZodQueryValidator`, `ZodParamValidator`, `ZodIdValidator`). It reports failures as `BadRequestError` (`src/errors/http.ts`).

## WebSockets

- Clients connect on `/ws`. Every message is JSON `{ type, message?, details?, ... }` (`src/types/websockets.ts`), routed by `type` through a `WebSocketRouter` (`src/entities/websocket-server.ts`).
- A router mounted with `use(prefix, router)` exposes its events as `<prefix>:<event>`; register event groups in `src/events/index.ts`.
- A handler returns an event to reply to the sender (sent as `<event>:reply` when it has no `type`) or nothing to stay silent. Bad messages, unknown events and thrown errors reply as `system:error:*`. `WsServer.broadcast` sends to every client.
- A handler that needs a signed-in user awaits `req.user()`, which resolves the socket's user from the access-token cookie on first use (`createSocketAuthenticator`), or `undefined`. An upgrade cannot set cookies, so the socket never refreshes a token itself. With auth unconfigured there is never a user, so `camera:set` is refused.
- Event routers that need services are built by factories that take them (`createEventsRouter(app)`), not module-level singletons.

## Testing

- Mocha + Chai + Sinon. Specs sit beside the code (`src/**/*.test.ts`) or in `test/`.
- Tag every `it` name with a `TestTypes` value (`test/helpers/test-types.ts`: unit, orchestration, external orchestration, as defined by the `developer-testing` skill) so suites filter with `mocha --grep`.
- `test/integration/` holds integration tests against real services. They skip unless their URL is set. The Redis one deletes the `iracing:*` streams, so it reads `REDIS_TEST_URL` (never `REDIS_URL`), which must name a database other than 0: `REDIS_TEST_URL=redis://localhost:6379/15 npx mocha test/integration/redis-round-trip.test.ts`.
- DAO tests stub the Prisma collection and name the Prisma API version they were written against in a `// Contract:` comment.

## ESM conventions

- Relative imports in TypeScript use the `.js` extension (`import { x } from './x.js'`).
- Use `import.meta.dirname` for paths relative to a module.
