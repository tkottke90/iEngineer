# AGENTS.md

## Layout

npm workspace (ESM, Node 24).

- `backend/` is a TypeScript Express 5 REST API that also serves static files from `backend/public/`.
- `frontend/` is a Preact + Vite + Tailwind v4 + shadcn SPA (routing via `preact-iso`, Three.js for 3D). Pages live in `src/routes/`, components in `src/components/` (shadcn in `components/ui/`), helpers in `src/utilities/`. React-only libraries work through `preact/compat` (aliased in `tsconfig.json` and by `@preact/preset-vite`). Use the `@/` alias for imports. Builds to `frontend/dist/`; packaging it into the backend is a separate step.

## Commands (run from repo root)

- `npm run dev` / `build` / `start` — backend dev server (tsx watch), compile, run compiled output
- `npm run dev:ui` / `build:ui` / `test:ui` — frontend Vite dev server (proxies `/api` to `API_URL`, default `http://localhost:3000`), build, Vitest
- `npm test` — Mocha + Chai (backend) and Vitest (frontend)
- `npm run lint`, `npm run typecheck`, `npm run format`

## API handler rules

- **All API handlers must be tested independently of Express.** Do not add Supertest or start an HTTP server in tests.
- Handlers are plain functions in `backend/src/handlers/`: they take a plain `{ params, query, body }` object and return `{ status, body }`. They must not import `express` or touch `Request`/`Response`.
- Express is only a thin adapter (`backend/src/http/adapt.ts`) that maps a request to the handler input and the handler result to a response. Routes in `backend/src/routes/` only wire paths to adapted handlers.
- Every new handler needs a Mocha test in `backend/test/` that calls it directly.

## ESM conventions

- Relative imports in TypeScript source use the `.js` extension (e.g. `import { x } from './x.js'`).
- No `__dirname`; use `import.meta.dirname`.
