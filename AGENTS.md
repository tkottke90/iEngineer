# AGENTS.md — iEngineer

This file is authoritative. When an instruction here conflicts with a user request, flag the conflict before proceeding.

## Product

Two cooperating products in an npm-workspaces monorepo (TypeScript + Rust):

- **Tauri client** (`apps/tauri-client`, racing PC): reads iRacing shared memory, shows a compact local view, publishes telemetry to Redis, and executes camera commands it receives over Redis Pub/Sub. Signed in to the server, it links its driver's iRacing account to the user.
- **Hub** (`apps/hub-server`, homelab): consumes telemetry, runs fuel/lap/pit analysis, persists sessions to PostgreSQL, and serves the live race-control dashboard that sends camera commands, plus stream overlays (Nunjucks templates over live data) for OBS.

Redis carries telemetry and camera control between them. The client's identity calls (desktop sign-in, client registration) use the server's HTTPS API, and a token never goes into a Redis payload. The browser never talks to Redis directly.

The reset that produced this scope (voice, LLM, agent, OBS and Discord features removed) is described in `Docs/plans/reset-plan.md`. One part has since returned: Discord, as a general integration through bots that belong to users, which features plug into (`Docs/Specs/discord-core.md`; the endurance schedule's alerts are its first user, `Docs/Product/endurance-schedule-requirements.md`, section 16). The removed pre-reset Discord code stays removed. Docs marked **Superseded** describe the pre-reset product. Read them for history only.

```
apps/tauri-client/   Tauri 2: Rust backend (src-tauri) + Preact webview
apps/hub-server/     hono-preact on Node: pipeline, analysis, persistence, dashboard
packages/types/      Shared TS types; src/generated/ comes from Rust (ts-rs)
packages/ui/         Shared Preact components (the Tauri client only)
packages/shared-styles/ The theme mapping and `ht-*` styles (Tailwind 4), built to `dist/` before the apps
infra/               Docker Compose: redis, postgres, hub
scripts/             Session simulator, fake camera client, .ibt extractor, session recorder, Windows build helpers
pocs/                Historical experiments (not workspaces; see pocs/README.md)
```

## Contracts

Cross-boundary behaviour is specified in `Docs/Specs/contracts/`. Read the relevant contract before changing anything that crosses Redis or reaches the browser:

- `redis-streams.md`: the telemetry streams, event payloads, wire encoding (SDK names, field per column), session key, freshness.
- `camera.md`: `camera:command` / `camera:ack` / per-client presence, targeting and the opt-in, hub outcomes.
- `browser-feed.md`: the dashboard live loader, `DashboardDTO`, the camera action, static assets, and live views (each socket's session and car, `live:scope`, `live:select`, parking). Design: `Docs/Specs/live-views.md`.
- `metrics-api.md`: metric definitions, evaluation semantics (no data vs zero, car vs driver targets, the open stint), the `/api/metrics` routes and errors, and on `apps/server` metrics owned per user (the Metric Builder). Design: `Docs/Specs/configurable-metrics.md`, `Docs/Specs/metric-builder.md`.
- `explorer-feed.md`: the hub's session explorer live loader, `ExplorerSlice`, the fractional-lap axis, null as a gap. Design: `Docs/Specs/session-explorer.md`. `apps/server` draws these charts as Data Explorer queries.
- `explore-api.md`: the Data Explorer's query (a superset of a metric definition), its shapes, limits and cuts, car picks, layers and lap flags, live results (`explore:changed`, refetch rules, the shared cache), the `/api/v1/explore` routes and errors. Design: `Docs/Specs/data-explorer-view.md`, `Docs/Specs/live-session-charts.md`.
- `overlays.md`: overlay URLs, the `/o/_data` feed, the browser runtime and its page API, the generated field reference. Design: `Docs/Specs/overlays.md`.
- Who sees which session (`Docs/Specs/session-bindings.md`): users are bound to sessions in `user_sessions`, by their registered client or by their linked iRacing account. The history APIs, the explorer and the live feeds check it. `browser-feed.md`, `metrics-api.md`, `explorer-feed.md` and `explore-api.md` each say what a caller sees.
- `discord.md`: users' Discord bots: the signed interactions endpoint (raw body, Ed25519, `custom_id` routing, the 3 s deferral) and the bot API. Design: `Docs/Specs/discord-core.md`.
- `desktop-identity.md`: desktop sign-in, `GET /api/v1/auth/desktop`, registering a client to its user (`/api/v1/clients/:clientId`) and the Redis credentials that registration issues. Design: `Docs/Specs/iracing-account-link.md`.

Invariants:

- The 60 Hz `iracing:telemetry:live` and 15 Hz `iracing:telemetry:session` streams stay separate. Analysis consumes both at full rate; only persisted history is downsampled.
- Rust is the source of truth for Redis-bound payloads. Edit the struct, run `npm run types:generate`, and commit `packages/types/src/generated/` (CI fails on drift). The hand-written `LiveFrame`/`SessionFrame` decode lives only in `apps/hub-server/src/telemetry/decode.ts`.
- PostgreSQL is never on the live path. Writes go through the bounded `PersistenceQueue`; a database outage must leave ingestion, analysis and the dashboard running.

## Hub: hono-preact is non-negotiable

`apps/hub-server` is built on hono-preact (`nodeAdapter`). Do not replace or bypass it with raw Hono, Express or another framework. **Read `apps/hub-server/AGENTS.md` before changing the hub.** It covers routes in `src/routes.ts`, colocated `*.server.ts` loaders/actions, Preact (not React), and the recipes in `apps/hub-server/agents/skills/`.

Project specifics:

- `src/api.ts` is the custom Hono app: `/healthz`, `/api/*` and static `public/` files. Importing it starts the pipeline (`src/server/bootstrap.ts`); in dev the Vite plugin starts it through the SSR module graph.
- State shared between the pipeline and page loaders is anchored on `globalThis` (`state/`, `server/runtime.ts`), because Vite dev can load them through different module graphs.
- Realtime updates use a live loader on the `dashboard` signal channel (`src/realtime/channels.ts`). Publish through the throttled notifier; do not publish per telemetry frame. The session explorer has its own `explorer` channel, published after each cache rebuild.
- `vite.config.ts` carries three dev-only workarounds for hono-preact 0.8.0. Keep them until the framework fixes these:
  - `/src/*` module requests are rewritten to `/@fs/…`;
  - the virtual client entry's deps are pre-bundled;
  - HMR runs on its own port (`HUB_HMR_PORT`, default 24678).
- Overlays (`src/overlays/`, `src/pages/overlays/`):
  - Serving is cache-first: `/o/*` reads the in-memory `OverlayStore` and race state, and may read live metric values from Redis. It never reads PostgreSQL. Writes go to PostgreSQL first, then update the cache.
  - Overlay routes live under the fixed `/o/` prefix; `_`-prefixed names are system routes, and slugs and paths can never start with `_`.
  - `overlays/filters.js` is the one filter implementation, imported by the server renderer and served to the browser runtime. Change filters there only.
  - The field catalogue in `packages/types/src/overlay-fields.ts` must match what `context-builder.ts` produces (a unit test checks). After changing it, run `npm run overlays:fields-doc`; CI fails on drift.
  - The editor, upload endpoint and metric definition API are unauthenticated by design until RBAC lands (`Docs/plans/remove-editor-auth-design.md`). Keep the hub on a trusted LAN: overlay writers run template code on it.
  - Match overlay errors with `isOverlayError` / `isRenderError`, never `instanceof`: after a dev SSR reload the `globalThis`-anchored store and renderer throw classes from the old module.
  - Render Nunjucks with the callback API. The synchronous API throws include errors out of its task queue and crashes the process.
  - Shared styles (`Docs/Specs/overlay-styles.md`) hold CSS and assets only (`STYLE_KINDS` in `files.ts`). The hub injects the attached style's `style.css` ahead of the overlay's own CSS (`injectStyle` in `render.ts`); a style in use cannot be deleted (`in_use`).
- Multi-driver tracking (`src/cars/`, design in `Docs/Specs/multi-driver-tracking.md`):
  - `CarTracker` records occupants, stints, laps, pit stops and `car_samples` for every car from the 15 Hz stream. It records the player's car too: `HubPipeline.persistCarRecord` lets `StrategyEngine`'s sound laps and pit stops (fuel, service) win and keeps `CarTracker`'s when the live stream had a gap, which is what the player leaving the car looks like. Per-car work stays off the 60 Hz path.
  - The session YAML lags a driver swap, so a swap is placed by where the car was when it was noticed (see the design). Keep that logic in `cars/occupancy.ts`.
  - Redis holds recovery checkpoints only (`hub:session-identity`, `hub:car-state:<key>`); PostgreSQL is the history. `HubPipeline.recover()` runs before the consumers start.
  - `laps.car_idx = -1` marks rows written before multi-driver tracking.
- Metrics (`src/metrics/`, design in `Docs/Specs/configurable-metrics.md`):
  - Definitions are declarative JSON, validated against the whitelist in `whitelist.ts` and compiled by `query.ts` to one parameterized SELECT. Never build SQL from user input and never add free-form expressions; a new field is a whitelist edit.
  - Evaluation is on request, on its own small pool (`metrics/pool.ts`, short statement timeout). Keep it off the ingestion path and off the shared pool. No data is `null`, never 0.
  - Overlays never call the evaluator per request. A background evaluator, triggered by the analysis pipeline, writes each live session's metric values to Redis, and `/o/*` reads them there (`Docs/Notes/data-explorer.notes.md`, Metric Builder).
  - Class is stored per car in `session_cars`, written by `CarTracker` from the session YAML; keep that write path.
  - Match errors with `isMetricError`, never `instanceof`. Built-ins are seeded at startup and are read-only.
- Session explorer (`src/explorer/`, `src/pages/explorer/`, design in `Docs/Specs/session-explorer.md`):
  - The live session's series are an in-memory snapshot (`explorer/cache.ts`, anchored on `globalThis`) rebuilt by a background refresher (`refresher.ts`) on its own small pool (`pool.ts`). Loaders slice the cache and never query PostgreSQL for the live session. Redis is not used.
  - A rebuild reads only samples newer than a watermark, in time chunks that fit the statement timeout, and leaves the newest tick for the next rebuild. A failed rebuild keeps the previous snapshot and marks it `stale`.
  - Null is a gap, never 0: an unknown gap, a lap without a time or a sample without a distance ends the line.
  - Bucket with `bucketKey` (integer arithmetic): `floor(2.3 / 0.1)` is 22 and merges neighbouring buckets.
  - Metric lines go through `metric-lines.ts` (cached, stale-while-revalidate); never evaluate per browser push. Match errors with `isMetricError`.
  - Preact renders the SVG; D3 supplies `d3-scale`, `d3-shape` and `d3-array` only, never `d3-selection`. The page returns a single root element: a fragment duplicated the server output after hydration.
- Migrations are `apps/hub-server/migrations/NNN_*.sql`, applied in order at startup and tracked in `_migrations`. Add a new file; never edit an applied one.

## Tauri client (Rust)

- The iRacing SDK integration is custom Rust against `irsdk_defines.h`. Use it rather than community SDK crates.
- Camera switching sends `IRSDK_BROADCASTMSG` via `SendNotifyMessage(HWND_BROADCAST, …)`. It is Windows-only by design; other platforms report `unsupported`.
- The app connects to Redis only with the credentials registration issues (`Docs/Specs/client-redis-credentials.md`). They live in memory, never in config or logs (show `redis::credentials::target_of`), and there is no Redis URL setting. Account changes send the connection URL on `redis_url_watch_tx`; an empty URL means signed out, and everything that uses Redis idles on it.
- Redis-backed tasks (camera listener, presence) run under `redis/supervisor.rs`, so they reconnect with backoff and restart when the connection URL changes.
- Rust tests that need Redis read `REDIS_URL` (`redis::test_redis_url()`, default `redis://localhost:6379`), which must be a Redis without ACL users.
- Gate Rust changes with `cargo check --lib --target x86_64-pc-windows-gnu`, since `cfg(windows)` code is not compiled on macOS.
- `.ibt` replay (`src-tauri/src/replay/`, design in `Docs/Specs/ibt-replay.md`): the Replay tab publishes a telemetry file through the real publisher, so the hub runs on recorded data with no iRacing.
  - The watcher and publisher get their snapshots from `replay::source` (replay, else live). Do not add a second encoder for replay; it must go through `publish_tick`.
  - The file holds only the player's car. `replay/image.rs` synthesises the `CarIdx*` arrays for the player's slot (others -1) because `CarTracker` only records cars it finds there. A variable the file cannot source is omitted, never zero.
  - A replay publishes under its own `replay-<uuid>` client id with `session_id` and `sub_session_id` forced to 0, so each run is a new `local-<ts>` session. It is refused while iRacing is running, and a replay ends if iRacing starts.
  - `session_type` is the running session's type (`SessionInfo.Sessions[SessionNum]`), not `WeekendInfo.EventType`.
- UI refresh (design in `Docs/Specs/tauri-ui-refresh.md`): the webview is Preact 11 with Tailwind and `@iracing-engineer/shared-styles`, the same theme as `apps/frontend`.
  - `packages/shared-styles` holds a **copy** of the frontend's `@theme` mapping and `ht-*` classes. Until the frontend uses the package, change both. `npm run build:packages` builds it; the client's `predev`/`prebuild` and every CI/Windows build step run that first.
  - The window is borderless (`decorations: false`): `components/TitleBar.tsx` is the drag region and the minimize/maximize/close buttons. Its buttons must not carry `data-tauri-drag-region`. The window starts hidden and `shell::init` shows it.
  - Opt-in only, never implicit: `keep_in_tray` (config, off by default; close hides to the tray, the tray exists only while it is on) and start with Windows (`tauri-plugin-autostart`, read from the OS by `autostart_status`, never stored in the config, set only by the user's switch in Settings → Window). The startup entry passes `--hidden`, honoured only while `keep_in_tray` is on.
  - One writer for settings: the camera and tray switches go through `set_*` commands (`commands::update_config`), which persist, emit `config://changed` and refresh the tray. `save_config` changes only the server address. The tray's status line (`shell::status_line`) is computed in Rust so it is right while the window is hidden.
  - The title bar shows the version and the Upgrade key (`UpdateControl`); installing still waits for the user's press, and a major mismatch with the server asks first.
  - `packages/ui` tests run on Vitest, which dedupes Preact: the root's Preact 10 (hub) would otherwise be loaded by `@testing-library/preact`.
- Desktop sign-in (`src-tauri/src/account/`, design in `Docs/Specs/iracing-account-link.md`): OIDC with PKCE through the system browser and a loopback redirect, against the server's public provider (`auth.desktop`).
  - The refresh token lives in the OS keychain, one entry per server origin; the access token stays in memory and is used only on the identity calls, never on the telemetry path.
  - `AccountService` (`service.rs`) is the state machine, behind the `Identity` (HTTP) and `TokenStore` (keychain) traits; test it with fakes. The browser, the listener and the `account://changed` event are the runtime's (`mod.rs`).
  - HTTP is `reqwest` with `native-tls`: SChannel on Windows needs no C toolchain under MinGW, unlike rustls' providers.
  - Its loopback tests bind `127.0.0.1`, so they fail where local binding is blocked (e.g. a sandbox).

## Local development

```bash
npm run setup:hub     # .env, npm install, redis + postgres containers (Redis with ACL users, infra/redis/start.sh)
npm run dev:hub       # hub on Vite (pipeline included)
npm run sim -- --laps 10 --pit-lap 4    # synthetic session in the real wire format
npm run sim:camera-client               # stands in for the Windows camera client
npm run stack:up      # whole stack in Docker (needs NPM_TOKEN for the private registry)
```

Gates (as in CI):

- `npm run build && npm run typecheck && npm run lint`
- `npm test`: every workspace's tests; the server's integration suites skip without `DATABASE_TEST_URL`.
- `cargo test --lib -- --test-threads=1` with Redis.
- Hub integration tests, with `REDIS_URL` and a disposable `DATABASE_URL`.

## Windows builds

The client targets Windows but is developed on macOS.

- `./scripts/build-windows-push.sh [--debug]` cross-compiles with MinGW (`x86_64-pc-windows-gnu`, linker settings in the root `.cargo/config.toml`). It builds the frontend first, because `custom-protocol` embeds it, and copies the exe to the mounted SMB share at `/Volumes/Video Editing/`.
- One-time setup: `brew install mingw-w64 && rustup target add x86_64-pc-windows-gnu`.
- `cargo build` is used instead of `tauri build`, because installer tooling (NSIS/WiX) is unavailable on macOS and only the raw exe is needed.
- `scripts/build-windows.cmd` and `.github/workflows/build-windows.yml` build natively with MSVC.

## Versioning and releases

One version covers the server, the web app it serves and the Windows client (design: `Docs/Specs/release-deployment.md`). The root `package.json` is the source; `node scripts/sync-version.mjs` keeps `apps/server`, `apps/frontend`, `apps/tauri-client` (`package.json`, `tauri.conf.json`, `Cargo.toml`, `Cargo.lock`) and the lockfile in step, and CI fails when they drift. Versions are plain `MAJOR.MINOR.PATCH`; there are no prereleases (WiX accepts only numeric ones, and the updater compares semver).

| Part      | Use                                                                                                     | Enforced                   |
| --------- | ------------------------------------------------------------------------------------------------------- | -------------------------- |
| **MAJOR** | A breaking change: an older client or server cannot work with this one, or an upgrade needs user action | yes: a mismatch is refused |
| **MINOR** | Features and changes that break nothing                                                                 | no                         |
| **PATCH** | A quick fix to the same version: a missing dependency, an unexpected failure                            | no                         |

Breaking means any of: a non-additive change to a contract in `Docs/Specs/contracts/`; a migration that drops or renames something an older server version reads; a removed or renamed key in the server config, which users edit by hand; a change to the client's Redis rules (`CLIENT_ACL_RULES`) that an older client cannot meet.

- A client registering on another major gets 409 `version_mismatch` and no Redis credentials; the server drops telemetry whose `_client_version` major differs; the client says so and publishes nothing. Starting the server on a new version revokes every client's Redis credentials, so each registers again. The first release is 1.0.0: under `0.x` the major is always 0 and the gate could never fire.
- The Windows app tells the user when a newer release exists and installs it on a button press. It never updates itself.
- A release is cut with the `release` skill (`.agents/skills/release/`, `bin/release.sh`): it builds first, looks for breaking changes and recommends a major, bumps and tags, writes the notes, creates the GitHub Release after the user confirms, and follows the tag's workflow (`.github/workflows/release.yml`), which attaches the server image tar, the `.msi` and setup `.exe`, `latest.json` and the deploy kit, and pushes the image to the Zot registry. CI publishes; a local machine never does.
- The server runs from one image (`apps/server/Dockerfile`) that serves the built frontend from its `public/`. `infra/docker-compose.yml` runs a released image; its config is `infra/config/config.yaml`, mounted read-only.

## Style

- Comment only a non-obvious why (a hidden constraint, an invariant, a workaround).
- Delete removed features outright; leave no compatibility shims.
- Prefer editing existing files to creating new ones.
- Validate at system boundaries: Redis payloads, browser requests, the session YAML.
