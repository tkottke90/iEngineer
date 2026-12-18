# iEngineer Reset: Implementation Plan

## Context

[Docs/plans/reset-plan.md](Docs/plans/reset-plan.md) cuts iEngineer down to two products:

- a **Tauri telemetry client**: reads iRacing, shows telemetry locally, publishes it to Redis, and listens for `camera:command`;
- a **hono-preact hub/browser app**: consumes telemetry, analyses fuel and laps, persists to Postgres, runs a realtime dashboard, and publishes camera commands.

Everything for voice, LLM, agents, OBS and Discord goes. We work on branch `chore/reset`.

The codebase survey turned up gaps that the reset plan doesn't mention. This plan fixes them:

- **Camera control isn't wired up.** `CameraController` (`apps/tauri-client/src-tauri/src/camera/commands.rs`) is never called. It also sends the wrong args: camera goes in the group slot. And it uses `FindWindowA("IRSDK")` + `PostMessageA` instead of the SDK's `SendNotifyMessage(HWND_BROADCAST, …)`.
- **The hub pipeline only runs in dev.** `startPipeline()` runs only from the vite dev plugin (`apps/hub-server/vite.config.ts:7-20`). `npm start` runs no consumers.
- **Migrations break once built.** The runner resolves `migrations/` by relative path (`src/db/client.ts:10`), which breaks after `vite build`. The only tables are for the LLM audit.
- **No realtime path to the browser.** The home page is a scaffold. hono-preact has `defineChannel` + `publish` + `route.liveLoader` (SSE), which we use.
- **ts-rs output goes nowhere.** It lands in `src-tauri/bindings/` and nothing imports it. `packages/types` is hand-written.
- **The publisher ignores Redis URL changes.** Only the engineer task (being removed) watches `redis_url_watch_tx`.
- **Latent hub bugs:**
  - `seedFieldState()` is never called, so drivers show as "Car N".
  - `SessionEventProcessor` gets no fuel model.
  - Time-based races assume a hard-coded 90 s lap (`models/fuel-model.ts:91,99`).
- **Docs are stale.** AGENTS.md/ADR name the streams `telemetry:live`/`telemetry:session`; the real names are `iracing:telemetry:*`.

### Decisions (from Q&A)

- **Scope:** do all phases on this branch, in slices, each ending with a green gate. I'll write the hardware-only steps (Windows/iRacing smoke test, real-telemetry measurement) as a checklist for you.
- **Phase 0 evidence:** provisional defaults, all configurable through env and documented as provisional.
  - 1 Hz sampled history
  - 30-day sample retention; sessions, laps and pits kept indefinitely
  - bounded in-memory persistence queue (10k rows, drop oldest, counted and reported)
- **Camera targeting:** one racing client, no per-client targeting. We still keep a presence heartbeat and acks, so the UI can say "not connected", "unsupported" or "failed". The single-client assumption is written into the contract.
- **POCs:** keep the files, take `pocs/*` out of the root workspaces, and add a note on running them standalone.
- **Commits:** one commit per slice on `chore/reset`; no push or PR unless you ask.

---

## Slice 0: Baseline (Phase 0)

1. Run and record pass/fail and timings in `Docs/plans/reset-baseline.md`:
   - `npm ci`, `npm run build`, `npm run typecheck`, `npm run lint`
   - `npm test -w packages/types -w packages/ui -w apps/tauri-client -w apps/hub-server`
   - `cargo test -p iracing-engineer --lib -- --test-threads=1`, which needs `docker compose -f infra/docker-compose.yml up -d redis postgres`
   - Note any failures that existed before the reset.
2. Check the Windows cross-compile: `cargo check --target x86_64-pc-windows-gnu` (the toolchain `scripts/build-windows-push.sh` uses). This becomes the gate for `cfg(windows)` camera code.
3. Find out what reaches the hub, from the Rust session-event / session-stream payloads:
   - Does the session event carry `CameraInfo` groups, driver `CarNumber`, and `SessionUniqueID`/`SubSessionID`?
   - Does a stream carry `CamCarIdx`/`CamGroupNumber`?
   - Record the answers; they drive the additive contract changes in Slice 4.
4. Commit the reset plan, the baseline and this plan's summary.

## Slice 1: Trim the Tauri client

**Rust** (`apps/tauri-client/src-tauri/src`):

- **First, extract the reusable code from the engineer module:**
  - Move the backoff/resubscribe/URL-watch supervisor loop (`engineer/mod.rs:29-101`) into a generic `redis/supervisor.rs`.
  - Keep `redis/pubsub.rs`.
- **Delete these modules:** `audio/`, `stt/`, `hotkeys/`, `engineer/`, `db/`, `redis/streams.rs`, `telemetry/logger.rs`.
- **`lib.rs`:**
  - Remove the global-shortcut plugin and `PTT_TX`.
  - Remove audio device seeding, the logger and its forwarder, the engineer task, and the STT/PTT setup blocks.
  - Remove the `telemetry_log_dir` sentinel.
- **`commands.rs`:**
  - Remove the audio, hub, LLM, PTT, accessibility, logging and voice-profile commands.
  - Cut `save_config` down to a disk save plus `redis_url_watch_tx.send`; drop the hub-sync pipe and the API-key audit.
- **`state.rs`:**
  - `AppConfig` keeps only `redis_url` and adds `client_id`, a UUID generated on first load.
  - Leave `#[serde(default)]` on so old config files still load.
  - Remove the dead `AppState` fields and rewrite the state tests.
- **`telemetry/debug_snapshot.rs`:**
  - Drop the hub `/healthz` probe and Whisper status.
  - Make `redis_ok` a PING result. It must not depend on the `hub:live-processor` group existing; report lag only when the group exists.
- **`Cargo.toml`:**
  - Drop rusqlite, cpal, rodio, rubato, whisper-rs (both targets), tauri-plugin-global-shortcut, reqwest, thiserror.
  - Drop the `stt*` features and the `Win32_UI_Input_KeyboardAndMouse` feature.
- **Other files:** remove the microphone string from `Info.plist`, plus `src-tauri/models/` and the tauri capability entries for global-shortcut.

**Frontend** (`apps/tauri-client/src`):

- `App.tsx` gets two views: **Live** (a new compact telemetry + connection view) and **Settings** (Redis URL, connection status, the Debug panel).
- Delete the Dashboard/Debrief/Diagnostics placeholders, `HotkeysTab.tsx` and `constants.ts`.
- `Setup.tsx` keeps only the Connection (Redis-only) and Debug tabs.
- Update the tests in `ConnectionTests.test.tsx` and `Diagnostics.test.tsx`, and delete `HotkeysTab.test.tsx`.

**`packages/ui`:** delete `AudioDeviceTestPanel`, `PersonalityPanel`, `BroadcastPlanEditor` and `hooks/useMicLevel.ts`, plus their exports. Keep `SettingsTabs`, `FuelGauge`, `GapTable`, `TireStatus`.

**Gate:**

- `cargo test`
- `cargo check --target x86_64-pc-windows-gnu`
- `npm run build -w apps/tauri-client`
- `npm test -w apps/tauri-client -w packages/ui`

## Slice 2: Trim the hub

- **Delete:**
  - `src/engineer/` (all of it), `prompts/`, `config/engineer-config.json`, `config/radio-blackout-zones.json`
  - `tests/unit/engineer/`, `tests/unit/api/voice-profile.test.ts`, `tests/eval/`
  - the engineer, pit-window-dedup and safe-window integration tests, and the `eval` script
- **`src/api.ts`:** remove the `/api/audio/*` and `/api/voice-profile` routes.
- **`src/server-init.ts`:** remove the engineer, TTS, LLM, voice and override wiring (lines 66-137 and the stop at 163).
- **`src/redis/consumer.ts`:** stop creating the `hub:racing-engineer` and `hub:stream-engineer` groups.
- **Safe/cut-window signals:** remove them from `LiveProcessor`/`DerivedSignals`; only the engineer consumed them. Keep the tire, gap and fuel models. Keep `event-bus.ts`, because Slice 6 reuses it for dashboard events.
- **Migrations:**
  - Delete `migrations/001_*` and `002_*`.
  - Add `003_drop_engineer_events.sql` (`DROP TABLE IF EXISTS engineer_events`) so existing dev databases are cleaned up too.
- **Deps:**
  - Remove `openai`, `music-metadata`, `@opentelemetry/sdk-node`, `@opentelemetry/exporter-trace-otlp-grpc`, `@opentelemetry/sdk-trace-node`, `preact-render-to-string` and `@hono/node-ws`.
  - Declare `@iracing-engineer/types` as a workspace dependency.
  - Add a `typecheck` script (`tsc --noEmit`).
- **`packages/types`:** delete `engineer.ts` and `broadcast-plan.ts` and their index exports.
- **Stale files:** delete `apps/hub-server/pnpm-workspace.yaml`; fix `README.md` (Cloudflare → Node adapter).
- **Gate:** `npm run build`, `npm run typecheck -w apps/hub-server`, `npm test -w apps/hub-server -w packages/types`.

## Slice 3: Trim repo, infra and CI

- **`.env.example`:**
  - Remove `LLM_*`, `ANTHROPIC_API_KEY`, `SPEACHES_URL`, `CHATTERBOX_URL`, `OBS_WS_*`, `DISCORD_WEBHOOK_URL`, `AUTHENTIK_*`.
  - Keep `REDIS_URL`, `DATABASE_URL` and the optional OTel vars.
  - Replace `HUB_PORT` with `PORT`, which the Node adapter actually reads.
  - Slice 6 adds the persistence vars.
- **Compose:**
  - `infra/docker-compose.yml`: drop the speaches, chatterbox and otel comment blocks. Drop the postgres initdb mount of hub migrations; the hub runner owns migrations. Move the hardcoded credentials into env interpolation with defaults.
  - `docker-compose.dev.yml`: drop the speaches and chatterbox overrides.
  - Delete `infra/config/{speaches,chatterbox}`.
- **Scripts:**
  - Delete `scripts/inject-braking-sequence.js` (the safe-window test).
  - Remove the `stt-vulkan` bits from `scripts/build-windows.cmd`.
- **Root `package.json`:** set workspaces to `["apps/*","packages/*"]`, add a `pocs/README.md` standalone note, and regenerate `package-lock.json`.
- **CI** (`.github/workflows/`):
  - `ci.yml`: drop `libasound2-dev`; add the `npm run lint` and `npm run typecheck` steps.
  - `build-windows.yml`: drop the `stt_backend` input, the Vulkan SDK, the whisper model download, the `stt-vulkan` feature and the `005-llm-push-to-talk` trigger.
- **Gate:** full `npm ci && npm run build && npm run typecheck && npm run lint` plus all tests.

## Slice 4: Lock down contracts and types (Phase 1)

New `Docs/Specs/contracts/` (or a fresh `specs/007-reset/contracts/`):

- **`redis-streams.md`:** carry forward `specs/002-.../contracts/redis-streams.md` unchanged (60 Hz live / 15 Hz session, separate streams).
  - Additive v1 fields as Slice 0 requires: `cameraGroups` and driver car numbers in the session event; `CamCarIdx`/`CamGroupNumber`/`CamCameraNumber` on the session stream.
  - Session identity: `sessionKey = {SessionUniqueID or SubSessionID}:{SessionNum}`, falling back to the connect timestamp.
  - Reset on disconnect or SessionNum change.
  - Freshness = hub receive time minus sample time.
- **`camera.md`:** written for one active client.
  - `camera:command` (Pub/Sub): `{v:1, id:uuid, issuedAt:ms, action:"switch_num", carNumber:string /*"0"-"999", leading zeros significant*/, group:int≥0, camera:int≥0 (0 = active cam in group)}`
  - `camera:ack` (Pub/Sub): `{v:1, id, status:"applied"|"rejected"|"unsupported"|"error", reason?, clientId, ts}`
  - Presence key `iracing:client:presence`, refreshed every 2 s with `EX 6`: `{v:1, clientId, platform, cameraSupported, iracingConnected, ts}`
  - Hub outcomes:
    - no presence → `not_connected`
    - `PUBLISH` returned 0 → `not_delivered`
    - no ack within 2 s → `timeout`
  - Multiple subscribers is explicitly unsupported in v1. A later version adds `targetClientId`.
- **`browser-feed.md`:** the dashboard DTO the live loader pushes (see Slice 7).
- **Type generation:**
  - Set the ts-rs export dir to `packages/types/src/generated/` with `TS_RS_EXPORT_DIR` in `src-tauri/.cargo/config.toml`.
  - Add `#[derive(TS)]` to the camera command/ack/presence structs and the connection/session event structs.
  - Telemetry stream payloads stay hand-written in `packages/types/src/telemetry.ts` for now, because the field-per-column encoding has no single Rust struct. They get a contract test (see Slice 6).
  - Add an npm script `types:generate` (`cargo test export_bindings`) and a CI step that fails if `git diff --exit-code packages/types/src/generated` shows changes.
  - Delete `src-tauri/bindings/`.
  - Re-export the generated types from `packages/types`, and switch the Tauri frontend's hand-written `AppConfig`/debug types over to them.

## Slice 5: Tauri hardening and the camera path (Phase 2)

- **Fix `CameraController`** into `switch_camera(car_number: &str, group: u16, camera: u16)`:
  - Port pyirsdk's car-number padding (leading zeros encoded).
  - `wparam = MAKELONG(CamSwitchNum, padded)`, `lparam = MAKELONG(group, camera)`.
  - Send with `SendNotifyMessageA(HWND_BROADCAST, RegisterWindowMessageA("IRSDK_BROADCASTMSG"), …)`.
  - On non-Windows, return `Err(Unsupported)` instead of `Ok`.
  - Put the pure encoding (padding and param packing) in a cross-platform function with unit tests.
- **New `camera/listener.rs`:**
  - Supervised by `redis/supervisor.rs`.
  - Subscribes to `camera:command`, validates `v`, the ranges, and iRacing being connected and live.
  - Calls the controller and publishes to `camera:ack`.
- **New `presence.rs`:** heartbeat task, also restarted when the URL changes.
- **Publisher URL watch:** `telemetry/publisher_task.rs` also watches `redis_url_watch_tx` and reconnects when the URL changes.
- **Publisher status event:** emit `redis://publisher-status`, carrying connected or backoff plus the last error, for the Live view.
- **Tests, added in `publisher_task.rs`:**
  - reconnect after Redis restart
  - the session-change snapshot
  - unavailable values
  - live and session staying on separate keys
  - camera message validation table tests
- **Live view:** iRacing status, session and car, key telemetry with age, the Redis publisher state, and camera support (shows "Windows only" on other OSes).
- **Gate:** `cargo test`, the Windows `cargo check`, and frontend tests.

## Slice 6: Hub telemetry foundation (Phase 3)

- **Startup:**
  - Create a `src/server/bootstrap.ts` with `ensurePipelineStarted()`, guarded by `globalThis`. Call it from the vite dev plugin and when `src/api.ts` loads, so prod also starts the pipeline.
  - Make the logged migration failure explicit: the hub keeps running live, and `/healthz` reports `db: down`.
- **Migrations:** load SQL with `import.meta.glob('../../migrations/*.sql', { query: '?raw', eager: true })` so the files are bundled and path-independent. Keep `_migrations` tracking.
- **Session lifecycle:** a `SessionTracker` keyed by `sessionKey` (Slice 4). On a new session or a reconnect, clear per-session analysis state. Call `seedFieldState()` from the session event, and pass the fuel model to `SessionEventProcessor`.
- **Analysis** (`src/analysis/`; pure functions plus a small stateful engine; extend `models/fuel-model.ts` rather than replacing it):
  - **Lap segmentation** from hero `LapCompleted`. A lap is excluded from fuel stats if any of these hold:
    - it's an in-lap or out-lap
    - the car was on pit road
    - fuel went up during the lap
    - it was under caution
    - it spans a session change or disconnect
    - a sample is missing
  - **Fuel:** per-lap use, rolling estimate (last 5 valid laps), fuel remaining, laps remaining. The finish margin uses the rolling average lap time for timed races, replacing the 90 s constant. Confidence: `none` (<1 valid lap), `low`, `medium` (≥3), `high` (≥5). Data age comes from the last sample.
  - **Laps:** last, best and average of valid laps; trend as the slope of the last 5 laps; outlier flag at >107% of the median.
  - **Pit recommendation:**
    - fuel needed to finish, plus a configurable margin (default 0.5 lap)
    - suggested add = max(0, needed − current), capped by tank capacity when `DriverCarFuelMaxLtr` is known
    - lists its inputs, its assumptions and any missing fields
    - repair/service state from `PitRepairLeft`, `PitOptRepairLeft`, `PitSvFuel` and `PitSvFlags` if they're on the stream
    - advisory only
  - **Pit-stop detection:** on pit road → service → exit. Record fuel before and after, duration and lap.
- **Persistence** (`src/persistence/`):
  - `migrations/004_telemetry.sql` creates four tables:
    - `sessions` (session_key PK, track, car, type, started_at, ended_at)
    - `laps` (session_key, lap, lap_time, fuel_start, fuel_end, fuel_used, valid, flags; PK (session_key, lap))
    - `pit_stops` (session_key, lap, entered_at, exited_at, fuel_before, fuel_after, service jsonb)
    - `telemetry_samples` (session_key, ts, speed, fuel_level, lap, lap_dist_pct, … plus extra jsonb; index (session_key, ts), BRIN on ts)
  - `PersistenceQueue`: bounded (`PERSIST_QUEUE_MAX=10000`) with drop-oldest. It flushes every `PERSIST_FLUSH_MS=1000` as batched multi-row INSERTs, off the analysis path, and counts `queued/written/dropped/lastError`.
  - The 1 Hz sampler (`PERSIST_SAMPLE_HZ=1`) reads the hero snapshot.
  - Lap, pit and session records are always enqueued, but drop-oldest drops samples before boundary records: two internal queues, with priority for boundary records.
  - Retention: an hourly job deletes `telemetry_samples` older than `TELEMETRY_RETENTION_DAYS=30`.
- **Health:** `/healthz` returns `{redis, postgres, persistence:{queued,dropped,lastError}, lastLiveSampleAgeMs, lastSessionSampleAgeMs}`.
- **Tests (mocha):**
  - deterministic analysis fixtures: steady laps, refuel mid-session, pit in/out laps, session reset, missing fuel field, outlier lap
  - persistence queue with a failing fake pool: drops are counted and analysis is unaffected
  - integration tests, gated on `DATABASE_URL`: migrations apply to an empty DB; `scripts/inject-session-telemetry.js` → rows in `sessions`, `laps` and `telemetry_samples`
  - a `consumer-parse` contract test against `packages/types` telemetry shapes

## Slice 7: Browser dashboard and camera controls (Phase 4)

- **Realtime:**
  - `src/realtime/channels.ts` defines `raceChannel = defineChannel('race')<void>()`.
  - The pipeline calls `publish(raceChannel.key())`, throttled to 5 Hz, plus immediately on a lap, pit, session or camera-ack event.
  - In `pages/home.server.ts`, `route.liveLoader({ topic, load })` builds a `DashboardDTO` from the in-memory state: connection/session, hero telemetry with ages, fuel, laps, pit recommendation, camera state and groups, presence. It runs no database reads.
- **Page:** `pages/home.tsx` replaces the scaffold and uses `loader.View(render, {initial, reduce})`.
  - **Sections**, following the iRacing_Py hierarchy:
    - a status/header bar (Redis, iRacing, Tauri presence, data age, stale badge when age > 2 s)
    - session context (track, car, driver, type, laps/time)
    - telemetry overview
    - fuel strategy (`FuelGauge` from `packages/ui`)
    - lap table and trend
    - pit recommendation with its assumptions
    - camera panel
  - Responsive CSS grid for desktop and tablet. Fix the `{{name}}` title in `Layout.tsx`.
- **Camera:**
  - `serverActions.switchCamera` validates with the same rules as Slice 4 and checks presence.
  - It `PUBLISH`es `camera:command`, then awaits the ack through a pending map. The hub subscribes to `camera:ack` on a dedicated ioredis subscriber connection.
  - It returns `applied`, `rejected`, `unsupported`, `not_connected`, `not_delivered` or `timeout`.
  - **UI:**
    - group buttons from `cameraGroups` and the car picker from the field
    - shows the current selection from the `Cam*` fields and a pending state
    - disabled when presence is missing or `cameraSupported=false`
- **Static assets:**
  - Add `apps/hub-server/public/` (favicon, logo SVG/PNG). Vite copies it into `dist/client`, which the Node adapter serves.
  - Verify content types for html, js, css, svg and png with `curl -I` against `npm start`.
  - Only built-in assets; no upload feature.
- **Tests:** DTO builder unit tests, and camera action tests with a fake Redis covering all outcome paths.

## Slice 8: Infrastructure and docs (Phase 5)

- **Hub container:** `apps/hub-server/Dockerfile`, a multi-stage build: `npm ci` with workspaces → build types → build hub → `node dist/server/server-entry.js`.
- **Compose:** add a `hub` service to `infra/docker-compose.yml` with `depends_on` (redis and postgres healthy), env from `.env`, and a healthcheck curling `/healthz`. Keep the dev override for hot reload.
- **Root `package.json`:** the `setup:hub` script starts the core stack. Add `stack:up`.
- **Docs:**
  - Rewrite the root `README.md` (the two products, setup, run, Windows notes).
  - Update `AGENTS.md`: correct stream names; drop the LLM, audio and agent sections; add the camera contracts.
  - Update `ROADMAP.md`: mark M4, M5, M6, M8, M10 and M11 superseded; add a reset milestone.
  - Update `Docs/Architecture/*`: Tech Stack, Integration Map, the mermaid diagram.
  - Fix `Docs/ADR/ADR.md`: the ts-rs path and the stream names. Mark #8–12, 16–20, 22 and 25 "Superseded by reset (2026-12)", and reframe #21.
  - Add a "Superseded" banner to `Docs/Product/*`, `Docs/Specs/{Racing,Stream} Engineer…`, `04-broadcast-plan-schema.md`, `Docs/Research/{OBS-websockets,TTS,llm-audio-playback}.md`, `specs/004-006`, and `apps/hub-server/src/docs/data-model.mdx` (the M5 section).
  - Point `CLAUDE.md` at the new contracts/reset plan instead of `specs/006-…/plan.md`.
- **Gate:** `docker compose -f infra/docker-compose.yml up --build` comes up healthy from a clean clone with `.env.example` copied.

---

## Verification

**After every slice:**

```
npm ci && npm run build && npm run typecheck && npm run lint
npm test -w packages/types -w packages/ui -w apps/tauri-client -w apps/hub-server
(cd apps/tauri-client/src-tauri && cargo test -p iracing-engineer --lib -- --test-threads=1 \
  && cargo check --target x86_64-pc-windows-gnu)
```

Also check that no removed identifiers remain:

```
rg -i "whisper|cpal|rodio|tts|llm|personality|voice|obs_ws|discord|engineer:query"
```

Excluded from that check: `Docs/`, `specs/`, `pocs/`, superseded banners.

**End to end on Mac (as far as I can take it):**

1. `docker compose up` (redis, postgres, hub). `/healthz` should show everything green.
2. `node scripts/inject-session-telemetry.js` with fuel/lap options. The dashboard should update without reloads, fuel-per-lap should match the injected burn within 0.01 L, and a refuel injection should not skew the rolling estimate.
3. `psql`: `sessions`, `laps` and `telemetry_samples` rows exist for the session key.
4. Stop postgres. The dashboard should stay live and `/healthz` should show persistence drops. Restart postgres and writes should resume.
5. Run Tauri on Mac. Presence should show `cameraSupported=false`, the camera panel should be disabled with "unsupported", and the camera action should return `unsupported`/`not_connected` correctly.
6. `redis-cli SUBSCRIBE camera:command` shows the payloads. A manual `PUBLISH camera:ack …` should resolve the pending UI state.

**Your checklist for Windows/iRacing (hardware I can't reach):**

- telemetry shows up in the Tauri Live view and in both streams
- a dashboard camera click switches the iRacing camera (group and car) and acks `applied`
- killing Redis and bringing it back recovers the publisher without restarting the reader
- record one real session, then re-tune `PERSIST_SAMPLE_HZ`, retention and fuel tolerances, and update the "provisional" notes in the contracts doc

## Risks and notes

- The hono-preact `publish()` call from the pipeline (outside an action) is supported for "server agents". If it doesn't wake loaders on the Node adapter, fall back to a `liveLoader` generator that polls in-memory state at 5 Hz.
- The car-number padding and broadcast packing are only verifiable on Windows with iRacing. The unit tests cover the encoding against pyirsdk's algorithm.
- Removing safe/cut-window signals changes the `DerivedSignals` type. I'll update the tire/gap tests if they touch it.

---

## Implementation status (2026-12-05)

All slices are implemented on `chore/reset`, one commit per slice. The verification that ran is listed per gate below; the hardware-bound items are still open.

### Verified locally (macOS)

- Workspace build, typecheck and lint are clean. Lint was failing with 27 errors before the reset.
- Unit tests:
  - Rust 72
  - hub 72
  - Tauri UI 11
  - types 12
  - ui 5
- Windows cross-check: `cargo check --target x86_64-pc-windows-gnu`.
- Real Redis:
  - the Rust `camera:command` → `camera:ack` round trip
  - the hub wire-format consumer round trip
  - pending-entry reclaim
- Real PostgreSQL:
  - migrations from an empty database, idempotent on re-run
  - writer upserts
  - retention
  - an unreachable database keeps data queued
- End to end against the built server (`node dist/server/server-entry.js`) with `scripts/simulate-session.mjs`:
  - **Fuel:** fuel per lap matches the injected burn exactly. Refuel, in-laps and out-laps are excluded. The pit stop is recorded.
  - **Persistence:** rows are queryable by session.
  - **Postgres outage:** stopping PostgreSQL mid-session leaves analysis and the dashboard live, with `/healthz` reporting `degraded` and records queued. After a restart everything drained with 0 dropped.
  - **Dashboard feed:** the SSE feed pushes at about 5 Hz.
  - **Camera action:** every outcome (applied, invalid, not_connected, timeout, unsupported, rejected, not_delivered) was exercised over real Redis with `scripts/fake-camera-client.mjs`.
  - **Static assets:** served with correct content types; a missing asset returns 404.

### Deviations from the plan

- **Migrations** are located on disk (`resolveMigrationsDir`: source, `dist/server`, cwd or `MIGRATIONS_DIR`). The planned `import.meta.glob` was dropped because it would not work under the mocha/tsx tests.
- **The hub's telemetry processing was reworked, not just extended.** The pre-reset processors expected camelCase JSON, which the Rust publisher never produced, and derived a new session id on every session-info update. `telemetry/decode.ts`, `SessionTracker`, `StrategyEngine` and `HubPipeline` replace that path. `FuelModelEngine` was extended, not replaced.
- **Session events gained v1 fields** (ids, drivers, camera groups, tank capacity), needed for the session key, field seeding and camera validation. The stream payloads are unchanged.
- **`docker-compose.dev.yml` was removed.** In development the hub runs on the host (`npm run dev:hub`) against the compose Redis and PostgreSQL. The old override pointed at a Dockerfile that did not exist.
- **`client_id`** was added in Slice 5 (with presence) rather than Slice 1.
- **Test injectors:** the camelCase `inject-*.js` scripts were replaced by `simulate-session.mjs` and `fake-camera-client.mjs`.
- **Publisher reconnect** is covered by the shared supervisor tests and manual checks. `spawn_publisher_task` still needs a Tauri `AppHandle`, so it has no direct unit test.

### Open: needs your hardware or credentials

- [ ] **Docker image:** `NPM_TOKEN=… npm run stack:up`. The private `@tkottke90` registry returns 401 without a token, so the image build could not be verified here.
- [ ] **Windows + iRacing smoke test:**
  - telemetry appears in the Tauri Live view and reaches both streams;
  - a dashboard camera click switches the car and group, and the result reads "Camera switched";
  - killing and restarting Redis recovers the publisher without restarting the app.
- [ ] **Record one real session**, then:
  - compare fuel per lap and lap times with iRacing's values;
  - re-tune `PERSIST_SAMPLE_HZ`, `TELEMETRY_RETENTION_DAYS` and `FUEL_SAFETY_MARGIN_LAPS`;
  - decide whether any fuel field needs the 60 Hz stream;
  - update the "provisional" notes in `reset-baseline.md` and the contracts.
