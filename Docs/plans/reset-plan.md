# iEngineer Reset Plan

**Status:** Proposed architecture, based on the agreed direction to retain and trim the current stack  
**Last updated:** 2026-12-05

## Purpose

Reduce iEngineer to two cooperating products:

1. A Tauri application that reads iRacing telemetry, displays it locally, publishes it to Redis, and listens for camera commands on Redis Pub/Sub.
2. A browser application that consumes telemetry, persists useful telemetry and analysis in PostgreSQL, displays realtime race information, publishes camera commands, and serves its static assets.

The goal is a dependable telemetry and race-control foundation, including realtime fuel and lap analysis that can inform pit-stop decisions. This is a reduction of the existing system, not a rewrite.

## Existing Starting Point

- The Tauri Rust integration reads iRacing shared memory. `telemetry/publisher_task.rs` publishes live telemetry at 60 Hz and session telemetry at 15 Hz to separate Redis Streams.
- Fuel, lap timing, session, and pit-service fields are currently among the session-rate fields. The streams must remain distinct; their rates represent different data needs.
- The hub has Redis stream consumers and in-memory race state. It has a race-state API and an existing PostgreSQL connection/migration system.
- PostgreSQL currently stores engineer audit events, not raw telemetry or lap/pit records.
- The current browser home page is a scaffold, not the requested race dashboard.
- The Tauri camera controller can issue the iRacing camera-switch broadcast message. The current controller does not subscribe to a camera Redis channel.
- The hub uses `hono-preact`; this is a project constraint and remains the browser/server framework.
- The `iRacing_Py` dashboard demonstrates the desired information and camera-control affordances. It is a visual and workflow reference, not a production dependency.

## Product Boundaries

### Tauri Application

Keep:

- The custom Rust iRacing SDK/shared-memory reader.
- The Redis client, telemetry stream publisher, reconnect behavior, and session/connection events.
- A compact local live telemetry and connection-status view.
- Essential connection configuration and diagnostics needed to connect to iRacing and Redis.
- A Redis Pub/Sub listener for the camera command channel, dispatching validated commands to the existing camera controller.

Remove from the end-state product:

- Voice capture/playback, PTT and STT flows, TTS clip handling, and their UI/configuration.
- Racing Engineer and Stream Engineer agent orchestration, LLM configuration and prompt paths.
- Audio device configuration and tests that exist only for voice features.
- Local telemetry logging controls if the server-side storage path fully covers the required use cases. Reassess only if offline/local capture remains a requirement.
- UI panels and IPC commands that only support removed capabilities.

The camera controller is Windows-specific because iRacing's broadcast-message integration is Windows-only in the current implementation. Other platforms should present camera control as unavailable rather than imply it is supported.

### Browser Application / Hub

Keep and focus:

- `hono-preact` routing, page rendering, and server-side code boundaries.
- Redis stream consumption and the existing 60 Hz live / 15 Hz session stream contract.
- Race/session state needed by the dashboard and analysis.
- PostgreSQL migrations and a database layer, extended for telemetry-derived records.
- A realtime browser update path, using the existing framework/server boundary.
- A server-side camera command endpoint/action that publishes to Redis Pub/Sub.
- Static asset hosting for application HTML, JavaScript, CSS, SVG, and image assets.
- Logging and health/status visibility for Redis and PostgreSQL connectivity.

Remove after confirming no remaining dependencies:

- LLM and prompt orchestration, STT/TTS integrations, voice profile upload, and audio clip serving.
- Racing/Stream Engineer agent decision paths and their derived models where not needed by fuel/lap analysis.
- OBS control, broadcast-plan automation, Discord integration, and integrations outside the target requirements. (Discord later returned, narrowly, as one-way alerts for the endurance schedule. See `Docs/Product/endurance-schedule-requirements.md`, section 16. The pre-reset Discord code is still removed.)
- Routes, pages, packages, configuration, migrations, environment variables, and Compose services used exclusively by removed features.

Do not delete historical POCs. Preserve `iRacing_Py` as a reference and keep its implementation independent of production packages.

## Proposed Architecture

```mermaid
flowchart LR
  Sim[iRacing shared memory] --> Tauri[Tauri Rust reader]
  Tauri --> LocalUI[Tauri telemetry UI]
  Tauri -->|60 Hz live stream| Redis[(Redis)]
  Tauri -->|15 Hz session stream| Redis
  Redis --> Hub[Hub telemetry consumer and analysis]
  Hub -->|realtime state| Browser[Browser race dashboard]
  Hub -->|lap, pit, and selected telemetry records| PG[(PostgreSQL)]
  Browser -->|camera command request| Hub
  Hub -->|camera:command Pub/Sub| Redis
  Redis -->|camera:command Pub/Sub| Tauri
  Tauri -->|Windows camera SDK message| Sim
  Hub --> Assets[Static assets]
```

Redis remains the boundary between the racing PC and the web application. The browser does not connect directly to Redis. The hub validates browser-originated camera requests and publishes them; the Tauri client validates the message again before invoking the platform-specific camera controller.

## Telemetry Processing and Persistence

### Realtime analysis

- Keep the incoming telemetry rates available to the hub's live processing. Do not downsample the stream before the calculations that use it.
- Use the existing 60 Hz and 15 Hz streams as separate inputs. In particular, do not combine them into one stream or silently change their semantics.
- Begin with existing 15 Hz fuel and lap fields for strategy calculations. Validate their quality against representative sessions before changing the publisher rate. If the measured fuel estimate or lap-boundary precision is insufficient, promote only the required fields to a higher-rate path.
- Run calculations in the hub's telemetry-processing path, not in browser code. Publish current values and freshness/confidence indicators to both the browser and, where useful, the local Tauri UI.
- Keep database writes off the critical analysis path. A database outage must not stop telemetry ingestion, current-session analysis, or the browser's live state. Batch or queue persistence separately and report dropped/deferred persistence clearly.

### Initial analysis outputs

Calculate and show at least:

- Fuel consumed per completed lap and a recent rolling estimate.
- Fuel remaining, estimated laps remaining, and estimated finish margin where session data supports the calculation.
- Recent, best, and average lap times, plus lap-to-lap trend.
- A pit-stop recommendation view that makes inputs and assumptions visible: projected fuel needed, suggested fuel to add, and relevant service/repair state available from telemetry.
- Data age and calculation confidence, including an explicit unavailable/insufficient-data state.

Use completed laps and valid session transitions to segment calculations. Reject or qualify invalid samples around session changes, disconnects, pit service, refuelling, and unavailable iRacing fields. Avoid treating a raw fuel-level change during pit service as normal on-track consumption. Initial recommendations are advisory; do not automate car setup changes or pit commands.

### PostgreSQL persistence

Persist durable, queryable records that support current session review and future analysis:

- Session metadata and lifecycle, keyed by a stable session identifier.
- Per-lap summaries, including lap time and fuel-at-boundary / fuel-consumed values where available.
- Pit-stop summaries and service transitions, including observed fuel/service changes and timestamps.
- A sampled telemetry history for charts and debugging, with the initial sample cadence selected after volume measurement. A 1 Hz persisted sample is a reasonable starting candidate, not a requirement to reduce realtime processing to 1 Hz.
- Optional raw/event records only where they are needed to reconstruct a decision or validate a derived metric.

The storage design should retain important boundaries and events even when ordinary samples are downsampled. Determine retention duration, indexes, session cleanup, and expected database growth before committing the schema. Do not persist every 60 Hz frame by default; measure the operational value and storage cost first.

## Redis Contracts

### Telemetry

- Retain the current stream names, payload fields, and distinct rates unless a measured requirement justifies a versioned change.
- Keep Rust as the source of truth for Redis-bound payload structs and generate TypeScript contracts using the repository's existing export process.
- Add or update contract documentation and tests when fields or event shapes change.

### Camera Pub/Sub

- Use the established `camera:command` channel name from the repository architecture.
- Define a small versioned JSON payload contract for camera selection, including the target car and camera/group values needed by the controller.
- Validate payload shape and supported ranges at the hub boundary and again in Tauri before issuing an SDK message.
- Publish an acknowledgement/status event to the browser through the hub's realtime channel, or otherwise expose command failure, so controls do not imply a successful switch when the client is disconnected or camera control is unsupported.
- Define behavior for multiple Tauri subscribers explicitly. The initial product may target one active racing client; do not accidentally direct a command to every connected client without a targeting rule.

## Browser Experience

Use the `iRacing_Py` dashboard for its information hierarchy and camera-control workflow, then adapt it to the current product and framework. Do not copy its five-second full-page refresh behavior.

The first useful browser screen should be a live race-control dashboard with:

- Connection/session status and track, car, driver, and session context.
- A compact telemetry overview with freshness timestamps.
- Fuel strategy and lap-time analysis, including trends and the assumptions behind pit recommendations.
- Camera selection controls with current selection, pending/failed state, and disabled states when no compatible Tauri client is connected.
- A responsive layout suitable for desktop and tablet use during a session.

Implement updates through the hub's realtime channel. Use the existing hono-preact page and server-module conventions; keep server-only Redis/Postgres code out of browser bundles. Serve built application assets and supported static files through stable hub URLs with correct content types. Static hosting does not imply a user-upload or arbitrary file-management feature.

## Infrastructure and Configuration

- Keep Redis and PostgreSQL as the core infrastructure dependencies.
- Add the hub server as a first-class service in the deployment Compose stack, with environment-based Redis/Postgres configuration and health checks, rather than relying on an undocumented host process.
- Remove Speaches, Chatterbox, and other service definitions from the default stack when no in-scope component uses them. Preserve an optional development override only if a remaining use justifies it.
- Keep credentials out of committed Compose files; consolidate required variables in `.env.example` and document local setup.
- Keep migrations in the hub package's established migration path and make startup/migration failure behavior explicit.

## Implementation Sequence

### Phase 0: Inventory and measurement

1. Record current build, typecheck, Rust test, hub test, and lint baselines.
2. Trace imports, commands, routes, Redis keys/channels, database tables, Compose services, scripts, docs, and UI references belonging to the two target products.
3. Capture or replay representative telemetry. Compare fuel-per-lap estimates and lap-time boundaries computed from existing 15 Hz session fields with the best available session/lap reference values.
4. Estimate Redis throughput and PostgreSQL storage for candidate persistence cadences and session retention windows.

**Exit:** Confirm the existing 15 Hz fields are sufficient or identify the exact fields requiring a higher publish rate. Choose a provisional persistence cadence and retention policy based on observed data.

### Phase 1: Lock contracts and data model

1. Specify telemetry/session identifiers, reconnect/session-reset behavior, and freshness semantics.
2. Specify versioned `camera:command` payloads, client targeting, acknowledgements, and failure states.
3. Design PostgreSQL session, lap, pit-stop, and sampled-telemetry records with indexes, retention, and migration strategy.
4. Add or update Rust-generated shared types and contract tests; do not hand-maintain duplicate Redis-bound types.

**Exit:** The Tauri publisher, hub consumer, database, browser feed, and camera control all agree on contracts before implementation proceeds across boundaries.

### Phase 2: Slim and harden Tauri

1. Keep the existing iRacing reader and Redis stream publisher intact while adding tests around reconnect, session transitions, unavailable values, and stream separation.
2. Add the Redis camera subscriber and dispatch validated messages to `CameraController`.
3. Expose useful current telemetry and connection state to the Tauri UI.
4. Remove voice/audio/agent UI and commands in bounded slices, deleting their Rust modules and dependencies only after references and tests are cleared.
5. Keep essential Redis configuration and diagnostics; remove configuration that only supports deleted integrations.

**Exit:** On a supported Windows machine with iRacing, telemetry appears locally and reaches both Redis streams; a valid camera message triggers a switch, and unsupported/disconnected cases are reported.

### Phase 3: Build the hub telemetry foundation

1. Reduce startup wiring to Redis, PostgreSQL, telemetry ingestion, analysis, browser realtime delivery, and health/status reporting.
2. Add robust session lifecycle handling and preserve an in-memory current state for the live path.
3. Implement fuel-per-lap and lap-time calculations with deterministic tests for session changes, missing values, pit/refuel intervals, and outlier laps.
4. Add asynchronous/batched persistence for lap, pit-stop, and sampled telemetry records.
5. Verify the app remains live when PostgreSQL is unavailable and persistence resumes or reports loss according to the chosen queue policy.

**Exit:** A representative session produces validated calculations and queryable PostgreSQL records without database writes blocking live processing.

### Phase 4: Deliver browser dashboard and camera controls

1. Replace the placeholder home page with the live race-control dashboard.
2. Add server-backed realtime updates and clear stale/disconnected states.
3. Add camera controls that submit to the hub, publish to Redis Pub/Sub, target the intended Tauri client, and surface acknowledgements/errors.
4. Configure static asset delivery for HTML/build output, JavaScript, CSS, SVG, and images.
5. Adapt the useful controls and information hierarchy from `iRacing_Py`; retain no runtime dependency on that project.

**Exit:** Browser telemetry updates without page reloads, camera commands round-trip to the active client, and static assets load at stable URLs.

### Phase 5: Infrastructure, removal, and cleanup

1. Add the hub to the core Compose stack and validate clean startup with Redis and PostgreSQL.
2. Remove unused services, dependencies, environment variables, routes, UI, packages, migrations, and tests.
3. Update root and app-level READMEs, architecture diagrams, setup scripts, API/Redis docs, and CI commands to describe only the supported system.
4. Preserve POC records and historical decisions; label superseded product architecture clearly rather than rewriting the experimental record.

**Exit:** A new developer can start the supported stack from documented instructions, and workspace checks do not reference removed features.

## Verification and Acceptance Criteria

- Tauri reads telemetry from iRacing and displays current values and connection state.
- Tauri publishes live and session telemetry at their defined rates to separate Redis streams and recovers after a Redis interruption without crashing the session reader.
- Hub calculations consume incoming rates without early downsampling; fuel-per-lap and lap-time outputs match reference values within explicitly chosen tolerances.
- Pit/refuel transitions do not corrupt normal fuel-consumption estimates; recommendations expose missing inputs and confidence.
- PostgreSQL contains session, lap, pit-stop, and sampled history records that can be queried by session. Retention and storage growth match the selected policy.
- A PostgreSQL outage does not block realtime analysis or browser updates; persistence degradation is observable.
- Browser updates are realtime and include stale/disconnected states; no full-page polling refresh is required.
- A browser camera command is validated, published on `camera:command`, received by the correct Tauri client, and acknowledged or reported failed.
- Static HTML/build assets and HTML, JS, CSS, SVG, and image resources are served with correct content types.
- Unused voice, LLM, audio, OBS, Discord, and agent functionality is removed without deleting POCs or breaking retained features.
- Required gates pass: workspace build/typecheck/lint, hub unit and integration tests, Rust tests, generated-type checks, migration tests, and an end-to-end Windows/iRacing smoke test.

## Constraints and Risks

- Do not replace `hono-preact` with raw Hono, Express, or another web framework.
- Do not merge the 60 Hz live and 15 Hz session Redis streams.
- Do not replace the custom Rust iRacing SDK integration with a community SDK crate.
- Camera switching remains Windows-only unless a separately approved implementation changes that platform constraint.
- High-frequency telemetry volume can grow quickly. Separate realtime processing from persistence and make retention explicit.
- Redis Pub/Sub is ephemeral: commands sent without a subscriber are not queued. The hub must expose client presence/acknowledgement or clearly report that the command was not delivered.
- A single Redis Pub/Sub channel can reach multiple clients. Add client targeting before supporting multiple active racing clients.
- Fuel estimates depend on valid lap boundaries and fuel samples; session resets, pit service, disconnects, and missing values need explicit handling.

## Decisions for Implementation

The following are intentionally left for Phase 0/1 evidence rather than assumed:

- Exact telemetry sample cadence and history retention duration in PostgreSQL.
- Tolerances and confidence rules for fuel-per-lap and lap-time calculations.
- Whether selected fuel fields need promotion from 15 Hz to 60 Hz after measurement.
- Camera command payload details and how the active Tauri client is identified.
- Whether static hosting is limited to built-in application assets or includes operator-managed custom assets.
- Persistence behavior during a prolonged PostgreSQL outage: bounded buffering and drop policy versus durable Redis-backed retry.

## Approaches Considered

### Retain and trim the current architecture — selected

Keep the Tauri telemetry publisher, Redis streams, hub consumer, Postgres integration, and hono-preact. Remove out-of-scope capabilities and add the missing telemetry persistence, browser dashboard, and camera Pub/Sub path. This preserves proven boundaries and limits migration risk.

### Replace the hub with a new minimal web service — not selected

Would create a clean-slate server but discard existing Redis/Postgres integrations, typed contracts, telemetry processing, and the required hono-preact architecture. It would duplicate working infrastructure without reducing the essential complexity of the requested system.

### Keep the full engineer product and hide features — not selected

Feature flags or navigation removal alone would leave unused dependencies, startup paths, services, and maintenance burden in place. The requested reset is to reduce the supported product, not just its visible surface.
