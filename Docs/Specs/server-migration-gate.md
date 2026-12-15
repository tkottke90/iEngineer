# Design: Migration gate for the server

**Status:** Approved 2026-12-15; to be built on `feat/server-migration-gate`.
**Scope:** `apps/server` (a gate script before the server starts, its npm scripts, an SQL error helper, the fuel settings store's errors) and `apps/frontend` (the fuel settings error message). No schema change.
**Builds on:** `Docs/Specs/pit-plan-fuel-estimate.md` (the `fuel_settings` table), `apps/server/AGENTS.md` (Database), `Docs/plans/server-redis-parity.md` (no production deployment exists yet).

## Intent

Saving fuel per lap or "stop leaves" on the Spotter answered `The database is unavailable; try again`. The server's log had the cause: `relation "public.fuel_settings" does not exist`. The database was one migration behind its contract: `prisma db verify` found it signed with `d2b0ca2` (after `20261214T2125_race_events`) while the server's contract is `4358841` (after `20261215T1758_fuel_settings`).

Two things let that happen:

- Migrations are applied by hand (`npx prisma db migrate`). Nothing checks or applies them when the server starts. The hub applied its own at startup.
- `FuelSettingsStore.save` reports every database error as `unavailable`, a missing table included.

The server should bring its database to its contract before it starts, the same way in dev and in production, and say so plainly when it could not.

## Non-goals

- A Dockerfile or compose service for `apps/server`: the image comes with replacing the hub. This spec lists what that image needs for the gate (§2).
- Precise errors for other stores (overlays, metrics): they keep reporting `unavailable`. They can use the same helper (§3) when it matters.
- Reading Prisma's own tables from the server: their layout changes between release candidates. The gate goes through the Prisma CLI.

## 1. The gate

`apps/server/src/scripts/db-gate.ts`, run before the server in dev and production.

- **Which database:** it loads the server's config as the server does (`app.config`'s `database` section) and builds the URL with `connectionUrl` (`src/database.ts`). It runs `prisma db migrate --db <url> --json --yes`, so it always migrates the database the server will use. `DATABASE_URL` in `.env` remains only for running the Prisma CLI by hand.
- **Outcomes:** read from Prisma's JSON envelope (`{ ok, error: { code, summary, why, nextActions } }`). The CLI's exit code is 0 even when the run failed.

  | Result | Gate |
  | --- | --- |
  | `ok`, migrations applied | logs each one (`applied 20261215T1758_fuel_settings`); exit 0 |
  | `ok`, nothing pending | one line (`database at 4358841`); exit 0 |
  | `DRIVER.CONNECTION_FAILED` | warns `database unreachable, starting without migrating`; exit 0. A PostgreSQL outage must not stop live telemetry (the persistence invariant). |
  | Any other error (a failed migration, drift, a contract newer than the migrations on disk), or output that is not an envelope | prints Prisma's summary, why and next actions; exit 1, and the server does not start |

- **The `db` ref** (`migrations/app/refs/db.json`, which `prisma db migrate` advances to the database's new contract):
  - Dev passes `--advance-ref db`: the ref follows the database. Every developer's database ends at the newest migration, so the file changes only when a migration package is added, and is committed with it.
  - Production passes `--no-advance-ref`: nothing is written to disk.
  - The choice is a command-line argument, not `NODE_ENV`: a shell may set `NODE_ENV=production` in dev.
- **Speed:** with nothing pending, one connection and a ledger read (about a second).

## 2. Where it runs

`apps/server/package.json`. The gate is chained in the scripts, not put in `predev` / `prestart` hooks, which `ignore-scripts` would skip silently:

```json
"dev": "tsx src/scripts/db-gate.ts --advance-ref && tsx watch src/server.ts",
"start": "node dist/scripts/db-gate.js && node dist/server.js",
"db:migrate": "tsx src/scripts/db-gate.ts --advance-ref"
```

- Dev: once per `npm run dev`. A `tsx watch` restart does not run it again; after pulling a migration, restart `npm run dev` or run `npm run db:migrate`.
- Production: `npm start` runs the built gate (`npm run build` compiles `src/scripts/` into `dist/scripts/`), then the server.
- The image, when it is built, needs: `prisma` in `dependencies` (moved from `devDependencies` in this change), `prisma.config.ts`, `migrations/` and `src/prisma/contract.json`.
- Tests are unaffected: the integration tests apply the migrations to their `_test` database themselves.
- `apps/server/AGENTS.md`, Database: migrations apply on `npm run dev` and `npm start`; `npm run db:migrate` applies them by hand; the gate uses the server's config, not `DATABASE_URL`.

## 3. A schema still behind at run time

Only possible when PostgreSQL was unreachable as the server started and came back later.

Server:

- `src/utils/sql-errors.utils.ts`: `sqlStateOf(error)` reads `sqlState` (Prisma's `SqlQueryError`) or `code` (the `pg` pool's errors); `isSchemaNotReady(error)` is true for `42P01` (no table) and `42703` (no column). The persistence queue's `SCHEMA_NOT_READY` moves here, so there is one list.
- `FuelSettingsStore.save`: a schema-not-ready error raises a new code, `schema_outdated` (503): `Fuel settings could not be saved: the database needs a migration; restart the server to apply it`. Every other error stays `unavailable`.
- `FuelSettingsStore.load` still returns the cached value; its warning says the schema is behind.

Frontend:

- `ApiError` gets an optional `code`, read from the error body's `details.code` (the body is `{ message, details: { code } }`); a body that is not JSON leaves it unset.
- `settingsError`: a 503 with `schema_outdated` shows `The database needs a migration; restart the server`; any other 503 keeps `The database is unavailable; try again`.

## 4. Testing

Server (Mocha, Chai, Sinon, tagged by type):

- `gateOutcome(envelope)`, a pure function from Prisma's envelope to start, warn-and-start or stop with the lines to print: applied, nothing pending, `DRIVER.CONNECTION_FAILED`, a failed migration, drift, output that is not an envelope.
- `runGate(deps)`, with config loading, the Prisma call, the log and the exit injected: the arguments (`--db` with the config's URL, `--json --yes`, `--advance-ref db` or `--no-advance-ref`) and the exit code of each outcome. The envelopes are captured from real runs and labelled with the CLI's version (`prisma@8.0.0-rc.43`).
- `sql-errors` utils: `sqlState`, `code`, `42P01`, `42703`, other states, a value that is not an error. The persistence queue's tests keep passing.
- `FuelSettingsStore`: `{ sqlState: '42P01' }` gives `schema_outdated`; a connection failure stays `unavailable`.

Frontend (Vitest): `ApiError` takes `details.code`, and a body that is not JSON; `settingsError` gives the migration message.

Real runs, on `iracing_engineer_test` only (never the user's database):

- An empty database: all four migrations applied.
- Run again: nothing pending.
- An unreachable URL: a warning, and the server starts.
- A database at `20261214T2125_race_events`: `fuel_settings` applied.
- `npm start` after a build runs the built gate.

Gates: the server's typecheck, lint, unit and integration tests; the frontend's typecheck, tests and build.

## 5. Rollout

The user's database gets `fuel_settings` on the first `npm run dev` after this lands (or `npx prisma db migrate` before then).

One commit per step, each green:

1. `sql-errors` utils, the fuel store's `schema_outdated`, the persistence queue on the shared list; tests.
2. The frontend's `ApiError` code and migration message; tests.
3. The gate and its tests; the `dev`, `start` and `db:migrate` scripts; `prisma` to `dependencies`.
4. Docs: `apps/server/AGENTS.md` Database, this spec's status and results.
