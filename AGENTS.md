# AGENTS.md — iEngineer

This file is authoritative. When an instruction here conflicts with a user request, flag the conflict before proceeding.

## Product

Two cooperating products in an npm-workspaces monorepo (TypeScript + Rust):

- **Tauri client** (`apps/tauri-client`, racing PC): reads iRacing shared memory, shows a compact local view, publishes telemetry to Redis, and executes camera commands it receives over Redis Pub/Sub. Signed in to the server, it links its driver's iRacing account to the user.
- **Server** (`apps/server`, homelab) and its web app (`apps/frontend`): the server consumes telemetry, runs fuel/lap/pit analysis, persists sessions to PostgreSQL, serves stream overlays (Nunjucks templates over live data) to OBS, and serves the web app: Race Control (live strategy, sending camera commands), Stream Control (the overlay editor and the user's OBS), the Data Explorer and endurance schedules.

Redis carries telemetry and camera control between them. The client's identity calls (desktop sign-in, client registration) use the server's HTTPS API, and a token never goes into a Redis payload. The browser never talks to Redis directly.

The reset that produced this scope (voice, LLM, agent, OBS and Discord features removed) is described in `Docs/plans/reset-plan.md`. Two parts have since returned. OBS control: the client relays a user's own OBS, and only that user sees or switches it (`Docs/Specs/obs-connection.md`). And Discord, as a general integration through bots that belong to users, which features plug into (`Docs/Specs/discord-core.md`; the endurance schedule's alerts are its first user, `Docs/Product/endurance-schedule-requirements.md`, section 16). The removed pre-reset Discord code stays removed. Docs marked **Superseded** describe the pre-reset product. Read them for history only.

```
apps/tauri-client/   Tauri 2: Rust backend (src-tauri) + Preact webview
apps/server/         Express on Node: pipeline, analysis, persistence, the API and WebSocket, overlays (/o/*)
apps/frontend/       Preact web app (Vite), built into the server's image and served by it
apps/docs/           User documentation (11ty, Nunjucks, Tailwind), published at docs.iengineer.racing
packages/types/      Shared TS types; src/generated/ comes from Rust (ts-rs)
packages/ui/         Shared Preact components (the Tauri client only)
packages/template-format/ The web app editor's formatter: template re-indenting and CSS
packages/shared-styles/ The theme mapping and `ht-*` styles (Tailwind 4), built to `dist/` before the apps
infra/               Docker Compose: redis, postgres, server
scripts/             Session simulator, fake camera client, fake OBS, .ibt extractor, session recorder, scenario report, Windows build helpers
fixtures/            Recorded telemetry for tests and the simulator (crash-telemetry/: real tow and repair runs, with labels)
pocs/                Historical experiments (not workspaces; see pocs/README.md)
```

## Contracts

Cross-boundary behaviour is specified in `Docs/Specs/contracts/`. Read the relevant contract before changing anything that crosses Redis or reaches the browser:

- `redis-streams.md`: the telemetry streams, event payloads, wire encoding (SDK names, field per column), session key, freshness.
- `camera.md`: `camera:command` / `camera:ack` / per-client presence, targeting and the opt-in, the outcome of each command.
- `browser-feed.md`: the dashboard feed (`DashboardDTO` over the WebSocket), the `camera:set` event, and live views (each socket's session and car, `live:scope`, `live:select`, parking). Design: `Docs/Specs/live-views.md`.
- `metrics-api.md`: metric definitions, evaluation semantics (no data vs zero, car vs driver targets, the open stint), the `/api/v1/metrics` routes and errors, and metrics owned per user (the Metric Builder). Design: `Docs/Specs/configurable-metrics.md`, `Docs/Specs/metric-builder.md`.
- `explore-api.md`: the Data Explorer's query (a superset of a metric definition), its shapes, limits and cuts, car picks, layers and lap flags, live results (`explore:changed`, refetch rules, the shared cache), the `/api/v1/explore` routes and errors. Design: `Docs/Specs/data-explorer-view.md`, `Docs/Specs/live-session-charts.md`.
- `team-report.md`: the Insights drawer's team report and the per-session incident limits. Design: `Docs/Specs/spotter-insights-views.md`.
- `overlays.md`: overlay URLs, the `/o/_data` feed, the browser runtime and its page API, the generated field reference. Design: `Docs/Specs/overlays.md`.
- Who sees which session (`Docs/Specs/session-bindings.md`): users are bound to sessions in `user_sessions`, by their registered client or by their linked iRacing account. The history APIs, the Data Explorer and the live feeds check it. `browser-feed.md`, `metrics-api.md` and `explore-api.md` each say what a caller sees.
- `mcp.md`: `POST /mcp`, the MCP server users' LLM agents connect to with a scoped token: tools, scopes, limits and what an agent never reaches. Design: `Docs/Specs/mcp-server.md`.
- `discord.md`: users' Discord bots: the signed interactions endpoint (raw body, Ed25519, `custom_id` routing, the 3 s deferral) and the bot API. Design: `Docs/Specs/discord-core.md`.
- `obs.md`: `obs:command` / `obs:ack` / `obs:state`, one channel each per client, and the `obs:*` socket events. Only the client's own user sees or commands it. Design: `Docs/Specs/obs-connection.md`.
- `shots.md`: a scene and a camera taken together (`shots:*` socket events), saved shots, history and Back. No Redis channel of its own. Design: `Docs/Specs/obs-shots.md`.
- `triggers.md`: broadcast triggers (`triggers:*` socket events): rules that take a saved shot on a game event, the master switch and the scene delay. Design: `Docs/Specs/broadcast-triggers.md`.
- `desktop-identity.md`: desktop sign-in, `GET /api/v1/auth/desktop`, registering a client to its user (`/api/v1/clients/:clientId`) and the Redis credentials that registration issues. Design: `Docs/Specs/iracing-account-link.md`.

Invariants:

- The 60 Hz `iracing:telemetry:live` and 15 Hz `iracing:telemetry:session` streams stay separate. Analysis consumes both at full rate; only persisted history is downsampled.
- Rust is the source of truth for Redis-bound payloads. Edit the struct, run `npm run types:generate`, and commit `packages/types/src/generated/` (CI fails on drift). The hand-written `LiveFrame`/`SessionFrame` decode lives only in `apps/server/src/utils/telemetry-decode.utils.ts`.
- PostgreSQL is never on the live path. Writes go through the bounded `PersistenceQueue`; a database outage must leave ingestion, analysis and the dashboard running.

## Server and web app

Read `apps/server/AGENTS.md` before changing the server and `apps/frontend/AGENTS.md` before changing the web app. They hold each app's rules: the pipeline, persistence, metrics, the Data Explorer, overlays, schedules, auth and the database for the server; signals, routing and the e2e suites for the web app.

## Tauri client (Rust)

- The iRacing SDK integration is custom Rust against `irsdk_defines.h`. Use it rather than community SDK crates.
- Camera switching sends `IRSDK_BROADCASTMSG` via `SendNotifyMessage(HWND_BROADCAST, …)`. It is Windows-only by design; other platforms report `unsupported`.
- The app connects to Redis only with the credentials registration issues (`Docs/Specs/client-redis-credentials.md`). They live in memory, never in config or logs (show `redis::credentials::target_of`), and there is no Redis URL setting. Account changes send the connection URL on `redis_url_watch_tx`; an empty URL means signed out, and everything that uses Redis idles on it.
- Redis-backed tasks (camera listener, presence) run under `redis/supervisor.rs`, so they reconnect with backoff and restart when the connection URL changes.
- Rust tests that need Redis read `REDIS_URL` (`redis::test_redis_url()`, default `redis://localhost:6379`), which must be a Redis without ACL users.
- Gate Rust changes with `cargo check --lib --target x86_64-pc-windows-gnu`, since `cfg(windows)` code is not compiled on macOS.
- OBS control (`src-tauri/src/obs/`): `session.rs` owns the connection and is free of Tauri and Redis, so test it against the in-process fake (`fake.rs`). The password lives only in the keychain. It connects only while the switch is on and the account that turned it on (`obs_owner`) is signed in; another account signing in turns it off and deletes the password.
- `.ibt` replay (`src-tauri/src/replay/`, design in `Docs/Specs/ibt-replay.md`): the Replay tab publishes a telemetry file through the real publisher, so the server runs on recorded data with no iRacing.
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
  - `packages/ui` tests run on Vitest, which dedupes Preact: the root's Preact 10 (npm's pick for `@testing-library/preact`) would otherwise be loaded.
- Desktop sign-in (`src-tauri/src/account/`, design in `Docs/Specs/iracing-account-link.md`): OIDC with PKCE through the system browser and a loopback redirect, against the server's public provider (`auth.desktop`).
  - The refresh token lives in the OS keychain, one entry per server origin; the access token stays in memory and is used only on the identity calls, never on the telemetry path.
  - `AccountService` (`service.rs`) is the state machine, behind the `Identity` (HTTP) and `TokenStore` (keychain) traits; test it with fakes. The browser, the listener and the `account://changed` event are the runtime's (`mod.rs`).
  - HTTP is `reqwest` with `native-tls`: SChannel on Windows needs no C toolchain under MinGW, unlike rustls' providers.
  - Its loopback tests bind `127.0.0.1`, so they fail where local binding is blocked (e.g. a sandbox).

## Local development

```bash
npm run setup         # .env, npm install, redis + postgres containers (Redis with ACL users, infra/redis/start.sh)
npm run dev:server    # the server on :3000, after applying pending migrations
npm run dev:frontend  # the web app on Vite, proxying /api, /ws and /o to the server
npm run sim -- --laps 10 --pit-lap 4    # synthetic session in the real wire format
npm run sim:camera-client               # stands in for the Windows camera client (--obs: its OBS too)
npm run sim:obs                         # stands in for OBS's WebSocket server
npm run stack:up      # whole stack in Docker (needs NPM_TOKEN for the private registry)
```

Gates (as in CI):

- `npm run build && npm run typecheck && npm run lint`
- `npm test`: every workspace's tests; the server's integration suites skip without `DATABASE_TEST_URL` (CI's `integration` job sets it).
- `cargo test --lib -- --test-threads=1` with Redis.

## Documentation screenshots

Images in the docs site are generated from code, never taken by hand: read `apps/docs/AGENTS.md` before adding or changing one. `npm run docs:shots` retakes those that changed (Docker required); `npm run docs:shots:check` compares, and CI's `docs-shots` job fails a pull request whose images are out of date. So a change to how a page of the web app looks comes with its retaken images.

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
- When a Release run succeeds, `.github/workflows/deploy-docs.yml` publishes `apps/docs` to `latest/` and to `v/MAJOR.MINOR/`, keeping 15 minor versions (design: `Docs/Specs/docs-site.md`). Docs publish only with a release, so write them in the change that needs them.
- The server runs from one image (`apps/server/Dockerfile`) that serves the built frontend from its `public/`. `infra/docker-compose.yml` runs a released image; its config is `infra/config/config.yaml`, mounted read-only.

## Style

- Comment only a non-obvious why (a hidden constraint, an invariant, a workaround).
- Delete removed features outright; leave no compatibility shims.
- Prefer editing existing files to creating new ones.
- Validate at system boundaries: Redis payloads, browser requests, the session YAML.
