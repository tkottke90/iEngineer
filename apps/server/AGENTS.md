# AGENTS.md — apps/server

Express 5 + `ws` API server (ESM, Node 24) with Prisma 8 on PostgreSQL and OIDC login. Run scripts from this directory or with `-w apps/server`; the root scripts do not cover this workspace yet. Gate a change with `npm run typecheck && npm run lint && npm test`.

## Bootstrap

`createApp()` in `src/app.ts` wires everything in order: config → logger → database → DAOs → auth → WebSockets → `/api` routes → static `public/`. Each step attaches a service to the Express `app` (`app.config`, `app.logger`, `app.database`, `app.dao`), typed in `src/types/express.ts`. Reach services through `app` (or `req.app`), and use `req.logger`: a per-request child logger carrying the request id.

## Config

- `@tkottke90/config-manager` loads the schema in `src/types/config.ts` from `CONFIG_DIR` (default `../../.config-local`, the repo root's). Every section has a zod default so the server starts with no config file.
- A new section is a schema added to `ConfigSchema`, read with `app.config.getSection('<name>', Schema)`.
- The Prisma CLI does not read this config: it connects with `DATABASE_URL` from `.env` (`prisma.config.ts`). Keep the two pointing at the same database.

## Database

- Contract-first Prisma 8 (release candidate). The models live in `src/prisma/contract.prisma`; after editing it, run `npm run contract:emit` and commit the regenerated `contract.json` / `contract.d.ts`.
- Schema changes are migrations: `npx prisma migration plan` writes a package under `migrations/app/` (with snapshots under `migrations/snapshots/`), and `npx prisma db migrate` applies it. Planned packages and snapshots are generated; use `npx prisma migration new` for a hand-written one.
- The contract was introspected from the hub's database, so it also describes the `apps/hub-server` tables and `_migrations`.
- `src/database.ts` builds the runtime client from `app.config`. `src/prisma/db.ts` builds a second client from `DATABASE_URL` and exists for the `Db` type: import it with `import type` only.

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

## Testing

- Mocha + Chai + Sinon. Specs sit beside the code (`src/**/*.test.ts`) or in `test/`.
- Tag every `it` name with a `TestTypes` value (`test/helpers/test-types.ts`: unit, orchestration, external orchestration, as defined by the `developer-testing` skill) so suites filter with `mocha --grep`.
- DAO tests stub the Prisma collection and name the Prisma API version they were written against in a `// Contract:` comment.

## ESM conventions

- Relative imports in TypeScript use the `.js` extension (`import { x } from './x.js'`).
- Use `import.meta.dirname` for paths relative to a module.
