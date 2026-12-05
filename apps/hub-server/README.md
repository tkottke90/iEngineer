# hub-server

The iEngineer hub: a [hono-preact](https://framework.sbesh.com) app on the Node adapter. It consumes iRacing telemetry from Redis, keeps the live race state, analyses fuel and laps, persists sessions to PostgreSQL, and serves the race-control dashboard.

## Develop

From the repo root (starts Redis and PostgreSQL first):

```bash
npm run setup:hub   # once: copy .env, install, start redis + postgres
npm run dev:hub     # vite dev server with the telemetry pipeline
```

## Build and run

```bash
npm run build -w packages/types
npm run build -w apps/hub-server
npm start -w apps/hub-server   # node dist/server/server-entry.js, PORT defaults to 3000
```

`vite build` writes `dist/client/` (static assets, served by the Node adapter) and `dist/server/server-entry.js`.

## Test

```bash
npm test -w apps/hub-server                 # unit tests
npm run test:integration -w apps/hub-server # needs Redis (and DATABASE_URL for DB tests)
npm run typecheck -w apps/hub-server
```

See `AGENTS.md` for the hono-preact conventions (routes in code, `*.server.ts` loaders/actions).
