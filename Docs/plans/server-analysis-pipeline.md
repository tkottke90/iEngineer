# Analysis pipeline for `apps/server`

Status: draft, 2026-12-12. Not yet approved.

## Intent

`apps/server` now reads the telemetry streams (`Docs/plans/server-redis-parity.md`, Phases 1–3), but it only keeps the latest frames. The hub's analysis pipeline turns those frames into sessions, laps, pit stops, fuel strategy, driver stints, field race state and race events, and persists them to PostgreSQL. This plan ports that pipeline to `apps/server`.

**The port is faithful.** Every component moves, including outputs nothing reads today (race events, the hero snapshot, the tire model and pit-window signal, the incident detector), because upcoming features will use them. Behaviour, thresholds and record shapes stay as they are. The only changes are the ones the new host forces (no `globalThis`, no hono-preact channels, `app.*` services) and the hub defects listed below.

This reverses decision 2 of the Redis parity plan: the race events (`hub:events`, `hub:events:ring:*`) and the race-state snapshot (`hub:race-state:*`) are ported. That plan's Phase 4 (checkpoints) and Phase 5 (events and snapshot) are delivered here.

## What the pipeline is

About 3,900 lines in the hub, plus about 2,600 lines of tests.

| Component         | Hub source                                                                     | Lines          | Input                                                        | Output                                                                                      | Read by today                                             |
| ----------------- | ------------------------------------------------------------------------------ | -------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Orchestrator      | `pipeline/hub-pipeline.ts`                                                     | 391            | all four streams                                             | routes entries; merges the player car's two record writers                                  | n/a                                                       |
| Session identity  | `session/session-tracker.ts`                                                   | 88             | session events, live `SessionNum`                            | session key, start/end transitions                                                          | everything per-session                                    |
| Player strategy   | `analysis/strategy-engine.ts`, `models/fuel-model.ts`                          | 539 + 232      | live (laps, pit state, flags), session (fuel, remaining)     | `LapRecord`, `PitStopRecord`, `StrategySnapshot`                                            | dashboard, overlays, PostgreSQL                           |
| Every car         | `cars/*` (car tracker, occupancy, stints, laps, incidents, checkpoint)         | ~800           | session frames, session YAML, the player's incident counters | occupancy, stints, laps, pit stops, incidents, car samples, session cars, Redis checkpoints | explorer, metrics                                         |
| Field race state  | `pipeline/session-processor.ts`, `models/gap-model.ts`, `models/tire-model.ts` | 334 + 188 + 63 | session frames, latest live frame                            | `RaceState` (session, field, hero, signals), race events, Redis snapshot                    | dashboard, overlays (`field`, `session`, `activeBattles`) |
| Session info      | `pipeline/session-event-processor.ts`                                          | 90             | session events                                               | `RaceState.session`, seeded field                                                           | as above                                                  |
| Incident detector | `pipeline/live-processor.ts`                                                   | 66             | live frames                                                  | `hero:incident` event                                                                       | nothing yet                                               |
| Race events       | `pipeline/event-bus.ts`                                                        | 58             | the processors                                               | `PUBLISH hub:events`, `hub:events:ring:<id>`                                                | `/api/events/recent`                                      |
| Race state        | `state/race-state.ts`                                                          | 65             | the processors                                               | in-memory `RaceState`, `hub:race-state:*`                                                   | dashboard, overlays, `/api/race-state`                    |
| Persistence       | `persistence/*` (queue, records, pg-writer, sampler)                           | ~680           | records from every component                                 | PostgreSQL, 1 Hz player samples, retention                                                  | explorer, metrics                                         |
| Change notifier   | `realtime/channels.ts`                                                         | 57             | `notify(reason)`                                             | throttled dashboard pushes                                                                  | dashboard, explorer, overlay metrics                      |

## Feature map: `apps/hub-server` → `apps/server`

Hub paths are relative to `apps/hub-server/src`, server paths to `apps/server/src`. **Same name** means the class or function is ported with its name and public methods unchanged.

### Ported by this plan

| Hub feature                                                                                                | Hub source                                                                                        | In `apps/server`                                                                                                                                                     | Phase   |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Pipeline orchestration (stream routing, client gating, player-car record merge)                            | `HubPipeline`, `pipeline/hub-pipeline.ts`                                                         | `AnalysisPipeline`, `entities/analysis-pipeline.ts`, on `app.pipeline`; it is the consumer's `StreamHandlers` and calls `TelemetryIngest` first                      | 2, 3, 5 |
| Session identity and transitions                                                                           | `SessionTracker`, `session/session-tracker.ts`                                                    | Same name, `entities/session-tracker.ts`                                                                                                                             | 2       |
| Session restart recovery                                                                                   | `HubPipeline.recover()`, `CheckpointStore`, `cars/checkpoint.ts`                                  | `AnalysisPipeline.recover()`, called in `start()` before the consumer; `CheckpointStore` with keys from `redis.keyPrefix`                                            | 2, 5    |
| Race state (session, field, hero, signals)                                                                 | `state/race-state.ts` (a `globalThis` module)                                                     | `RaceState` class, `entities/race-state.ts`, on `app.race`                                                                                                           | 2       |
| Race events (`hub:events`, `hub:events:ring:<id>`)                                                         | `publishEvent`, `pipeline/event-bus.ts`                                                           | `RaceEventPublisher`, `entities/race-event-publisher.ts`, injected into the processors                                                                               | 2       |
| Race-state snapshot (`hub:race-state:*`)                                                                   | `writeKvSnapshot`, `state/race-state.ts`                                                          | `RaceEventPublisher.writeRaceState`                                                                                                                                  | 2       |
| Player laps, fuel, pit stops, strategy snapshot                                                            | `StrategyEngine`, `analysis/strategy-engine.ts`                                                   | Same name, `entities/strategy-engine.ts`, at `app.pipeline.strategy`                                                                                                 | 3       |
| Fuel model (burn window, laps of fuel, fuel to finish)                                                     | `FuelModelEngine`, `models/fuel-model.ts` (+ `car-class-defaults.ts`)                             | Same name, `entities/fuel-model.ts` (+ `utils/car-class-defaults.utils.ts`)                                                                                          | 3       |
| Field race state, flags and phase, hero snapshot, pit window                                               | `SessionProcessor`, `pipeline/session-processor.ts`                                               | Same name, `entities/session-processor.ts`                                                                                                                           | 4       |
| Session info and field seeding                                                                             | `SessionEventProcessor`, `pipeline/session-event-processor.ts`                                    | Same name, `entities/session-event-processor.ts`                                                                                                                     | 4       |
| Battles and gaps                                                                                           | `GapModelEngine`, `models/gap-model.ts`                                                           | Same name, `entities/gap-model.ts`                                                                                                                                   | 4       |
| Tire degradation                                                                                           | `TireModelEngine`, `models/tire-model.ts`                                                         | Same name, `entities/tire-model.ts`                                                                                                                                  | 4       |
| Incident detection (player)                                                                                | `LiveProcessor`, `pipeline/live-processor.ts`                                                     | Same name, `entities/live-processor.ts`                                                                                                                              | 4       |
| Multi-driver tracking (occupancy, stints, per-car laps and pit stops, incidents, car samples, car classes) | `CarTracker`, `OccupancyTracker`, `StintTracker`, `CarLapTracker`, `IncidentTracker`, `cars/*.ts` | Same names, `entities/car-tracker.ts`, `entities/occupancy.ts`, `entities/stints.ts`, `entities/car-lap-tracker.ts`, `entities/incidents.ts`, at `app.pipeline.cars` | 5       |
| Persistence queue (bounded, boundary-first, drop policy)                                                   | `PersistenceQueue`, `persistence/queue.ts`                                                        | Same name, `entities/persistence-queue.ts`, on `app.persistence`                                                                                                     | 1       |
| Persist records                                                                                            | `persistence/records.ts`                                                                          | Same types, `types/persist-records.ts`                                                                                                                               | 1       |
| PostgreSQL writer (batched upserts, one transaction per batch)                                             | `createPgWriter`, `multiInsert`, `persistence/pg-writer.ts`                                       | Same names, `utils/pg-writer.utils.ts`, on the persistence pool                                                                                                      | 1       |
| Player telemetry samples (1 Hz)                                                                            | `startSampler`, `buildSample`, `persistence/sampler.ts`                                           | Same names, `utils/sampler.utils.ts`, started in `start()`                                                                                                           | 1       |
| Sample retention                                                                                           | `applyRetention`, hourly timer in `server-init.ts`                                                | Same function; the timer is set in `start()` and cleared in `stop()`                                                                                                 | 1       |
| Database pool                                                                                              | `getPool`, `db/client.ts` (shared `pg` pool from `DATABASE_URL`)                                  | A dedicated persistence pool (`max: 2`) built from the `database` config with `connectionUrl()`, `persistence.ts`                                                    | 1       |
| Change notifications                                                                                       | `createDashboardNotifier`, `realtime/channels.ts`; the runtime's `onChange`                       | `ChangeNotifier`, `entities/change-notifier.ts`; `app.pipeline.onChange(listener)`                                                                                   | 2       |
| Tunables                                                                                                   | `envNumber(...)` reads in `server-init.ts`                                                        | The `pipeline` config section (see Configuration)                                                                                                                    | 1       |
| Tracing                                                                                                    | `withSpan`, `telemetry.ts`                                                                        | Same name, `utils/tracing.utils.ts`                                                                                                                                  | 2       |
| `GET /api/strategy`                                                                                        | `api.ts`                                                                                          | `GET /api/v1/strategy`, `handlers/strategy.ts`                                                                                                                       | 3       |
| `GET /api/fuel-model`, `GET /api/tire-model`                                                               | `api.ts` (read unwritten Redis keys)                                                              | `GET /api/v1/fuel-model`, `GET /api/v1/tire-model`, served from the models (decision 2)                                                                              | 3, 4    |
| `GET /api/race-state`                                                                                      | `api.ts` (Redis snapshot, else memory)                                                            | `GET /api/v1/race-state`, from `app.race`                                                                                                                            | 4       |
| `GET /api/events/recent`                                                                                   | `api.ts`                                                                                          | `GET /api/v1/events/recent`, from the events ring                                                                                                                    | 4       |
| `/healthz` PostgreSQL, migration and persistence status                                                    | `server/health.ts`                                                                                | `postgres` and persistence `stats()` in `GET /api/health`; no migration status (Prisma owns migrations)                                                              | 1       |

### How hub mechanisms translate

These are the hub's runtime mechanisms rather than features. Each has one equivalent in `apps/server`, used across every phase.

| Hub mechanism                                                                                                        | In `apps/server`                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `globalThis`-anchored singletons (race state, telemetry store, runtime), needed because Vite dev loads modules twice | Services attached to the Express `app` (`app.race`, `app.telemetry`, `app.pipeline`, ...), typed in `types/express.ts` |
| `server/runtime.ts` (`getRuntime()` / `setRuntime()`)                                                                | `app` (or `req.app`)                                                                                                   |
| `startPipeline()` in `server-init.ts`, started by `server/bootstrap.ts` on import                                    | `setup*` functions in `createApp()`; the work starts in `start()` and stops in `stop()`                                |
| Module-level `logger` (`logger.ts`) with `[hub]` prefixes                                                            | A child of `app.logger` per service (`createChildLogger`)                                                              |
| hono-preact signal channels (`defineChannel`, `publish`)                                                             | `WsServer.broadcast`, added by each consumer's plan on top of `app.pipeline.onChange`                                  |
| hono-preact loaders and actions                                                                                      | Express handlers under `/api/v1` and WebSocket events                                                                  |
| SQL migration runner at startup (`runMigrations`, `migrations/NNN_*.sql`)                                            | Prisma migrations, applied with `npx prisma db migrate`                                                                |
| Environment variables read ad hoc (`process.env`)                                                                    | Config sections loaded by `@tkottke90/config-manager`                                                                  |

### Already ported (Redis parity plan)

| Hub feature                                                                                | In `apps/server`                                            |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Redis connections (`redis/client.ts`)                                                      | `RedisService`, on `app.redis`                              |
| Stream consumer groups (`redis/consumer.ts`)                                               | `StreamConsumer`, on `app.streams`                          |
| Telemetry decode (`telemetry/decode.ts`)                                                   | `utils/telemetry-decode.utils.ts`                           |
| Telemetry store and the one-client rule (`state/telemetry-store.ts`, `HubPipeline.accept`) | `TelemetryStore` (`app.telemetry`), `TelemetryIngest`       |
| Camera control (`camera/camera-service.ts`, the dashboard's camera action)                 | `CameraService` (`app.camera`), `camera:*` WebSocket events |

### Left to later plans

These hub features consume the pipeline's output and are out of scope here. The second column is the expected direction, not a decision; each plan makes its own.

| Hub feature                                                                       | Hub source                                         | Expected direction                                                                      |
| --------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Race-control dashboard and its live feed (`DashboardDTO`, `browser-feed.md`)      | `pages/home.tsx`, `home.server.ts`, `dashboard/*`  | An `apps/frontend` page fed over the WebSocket from `app.pipeline.onChange`             |
| Stream overlays (`/o/*`, the data feed, renderer, editor, uploads, shared styles) | `overlays/*`, `pages/overlays/*`, `pages/styles/*` | Server-side rendering and the data feed in `apps/server`, the editor in `apps/frontend` |
| Overlay metrics (background evaluator, `drivingTimeByDriver`)                     | `overlays/metrics/*`, `cars/queries.ts`            | Ported with overlays; subscribes through `app.pipeline.onChange`                        |
| Session explorer (cache, refresher, slices, metric lines)                         | `explorer/*`, `pages/explorer/*`                   | Refresher and slices in `apps/server`, charts in `apps/frontend`                        |
| Configurable metrics (definitions, whitelist, evaluator, `/api/metrics`)          | `metrics/*`, `pages/metrics/*`                     | `/api/v1/metrics` with Prisma DAOs for definitions; the evaluator keeps its own pool    |
| In-app docs                                                                       | `docs/*.mdx`, `pages` route `/docs`                | To be decided                                                                           |

## Starting point in `apps/server`

- `StreamConsumer` delivers the four streams to a `StreamHandlers` implementation, today `TelemetryIngest`, which decodes, applies the one-client-at-a-time rule and writes `TelemetryStore` (`app.telemetry`).
- `RedisService` (`app.redis`) is available for the event bus, the snapshot and the checkpoints.
- The Prisma contract (`src/prisma/contract.prisma`) and the baseline migration already describe and own every pipeline table: `sessions`, `laps`, `pit_stops`, `telemetry_samples`, `car_occupancy`, `stints`, `car_incidents`, `car_samples`, `session_cars`. No schema work is needed.
- `pg` is already a dependency. There is no persistence code and no `pipeline` config section.

## Design

### Shape

- **`AnalysisPipeline`** (`src/entities/analysis-pipeline.ts`, on `app.pipeline`) is the port of `HubPipeline`. It becomes the `StreamHandlers` the consumer calls, in place of `TelemetryIngest`.
- **`TelemetryIngest` stays the boundary.** Its handlers change to return the decoded frame or event when the entry came from the accepted client, and `null` otherwise. `AnalysisPipeline` calls the ingest first and runs analysis only on a non-null result. The decode, validation and client rule keep their own tests and live in one place.
- **Component classes keep their hub names and public methods**: `SessionTracker`, `StrategyEngine`, `FuelModelEngine`, `TireModelEngine`, `GapModelEngine`, `SessionProcessor`, `SessionEventProcessor`, `LiveProcessor`, `CarTracker` and its helpers, `CheckpointStore`, `PersistenceQueue`. A reviewer can diff each one against its hub original. They go in `src/entities/` (stateful classes) and `src/utils/` (pure helpers), as the Redis port did.
- **`RaceState`** (`src/entities/race-state.ts`, on `app.race`) replaces the `globalThis` module in `state/race-state.ts` with a class that has the same functions as methods. `apps/server` has one module graph, so the `globalThis` anchoring the hub needed for Vite does not carry over. The same goes for the runtime handle: services are reached through `app`.

### Redis side effects

- **Race events.** `publishEvent` becomes a `RaceEventPublisher` (`src/entities/race-event-publisher.ts`) over `app.redis.command`. It keeps the same channel, list key, trim length (100), TTL (7200 s) and fire-and-forget calls. `VALID_EVENT_TYPES` is exported but not enforced, as in the hub (`hero:lap_complete` is not in it). Processors receive the publisher instead of a raw Redis connection, so tests stub one method.
- **Race-state snapshot.** `writeKvSnapshot` becomes `RaceEventPublisher.writeRaceState(sessionId, snapshot)`, so every Redis write the processors make goes through one injected object. Same keys, same 7200 s TTL, once per session-processor cycle.
- **Checkpoints.** `CheckpointStore` is ported with its keys built from the `redis.keyPrefix` config (default `hub`). `AnalysisPipeline.recover()` runs in `start()` after Redis is configured and before `app.streams.start()`, exactly as in the hub.

### Persistence

- **`PersistenceQueue`, `records.ts`, `pg-writer.ts` and the sampler are ported as they are**, with the same drop policy, boundary-first flushing, SQLSTATE classification, one transaction per batch, per-table upsert keys and in-batch deduplication.
- **The writer uses its own `pg` pool**, not Prisma (decision 1). It is built from the `database` config with the existing `connectionUrl()`, and is small (`max: 2`). A slow flush cannot starve request handlers, and the pool is closed in `stop()`.
- **Drift guard.** The writer's raw SQL names tables and columns that Prisma's contract owns. A unit test compares every table and column the writer uses with `src/prisma/contract.json`, so a schema change cannot silently break persistence.
- **PostgreSQL stays off the live path.** `enqueue` never awaits. A database outage leaves ingestion, analysis, the Redis outputs and the WebSocket running, and the queue reports it through `stats()`.
- **Startup.** The hub runs its SQL migrations at startup. `apps/server` does not: Prisma migrations are applied with `npx prisma db migrate`. The writer assumes the tables exist; if they don't, its data errors are dropped and counted, as in the hub.
- **Retention.** The hourly job deletes player and per-car samples older than `retentionDays`. It runs on the persistence pool and its timer is cleared in `stop()`.

### Change notifications

- `createDashboardNotifier` is ported as `ChangeNotifier` (`src/entities/change-notifier.ts`), with the same coalescing: boundary reasons push at once, `live`/`session` at most every 200 ms, and a 1 s heartbeat.
- `app.pipeline.onChange(listener)` subscribes and returns an unsubscribe function, as the hub's runtime `onChange` does. Nothing in `apps/server` listens yet: the dashboard feed, the explorer refresher and the overlay metrics evaluator subscribe here when they are ported. Their WebSocket messages are part of their own plans, not this one.

### Configuration

A `pipeline` config section replaces the hub's environment tunables, with the same defaults:

| Key                         | Hub variable               | Default |
| --------------------------- | -------------------------- | ------- |
| `safetyMarginLaps`          | `FUEL_SAFETY_MARGIN_LAPS`  | 0.5     |
| `carSampleIntervalS`        | `CAR_SAMPLE_INTERVAL_S`    | 5       |
| `persistence.queueMax`      | `PERSIST_QUEUE_MAX`        | 10000   |
| `persistence.flushMs`       | `PERSIST_FLUSH_MS`         | 1000    |
| `persistence.sampleHz`      | `PERSIST_SAMPLE_HZ`        | 1       |
| `persistence.retentionDays` | `TELEMETRY_RETENTION_DAYS` | 30      |

### HTTP routes

The hub's pipeline routes move under `/api/v1` as Express handlers in `src/handlers/`:

| Route                       | Source                                                                       |
| --------------------------- | ---------------------------------------------------------------------------- |
| `GET /api/v1/strategy`      | `app.pipeline.strategy.snapshot()`                                           |
| `GET /api/v1/race-state`    | `app.race` (memory; the Redis snapshot is still written for outside readers) |
| `GET /api/v1/fuel-model`    | see decision 2                                                               |
| `GET /api/v1/tire-model`    | see decision 2                                                               |
| `GET /api/v1/events/recent` | the newest 20 entries of `hub:events:ring:<sessionId>`                       |

`/api/health` gains `postgres` (a `SELECT 1` on the persistence pool, 1 s timeout) and the queue's `stats()`. Following the hub, a PostgreSQL problem reports `degraded` but does not return 503; only Redis being down does.

### Tracing

`SessionProcessor` wraps each cycle in `withSpan` (`@opentelemetry/api`). Add that dependency and port `withSpan` to `src/utils/tracing.utils.ts`. Without a registered SDK it does nothing, as in the hub today.

### Hub defects to fix in the port, not copy

- **`/api/fuel-model` and `/api/tire-model` always return 404.** They read Redis keys nothing writes (decision 2).

Nothing else is changed. Anything else that looks wrong during the port is written down and raised, not fixed in place. One behaviour to carry over knowingly: when a session ends, `SessionEventProcessor` marks it `PostRace`, but the field and the hero stay in `RaceState` until the next session starts. That may be intended (final standings). The dashboard plan decides what readers show between sessions.

### Invariants to keep

From the root `AGENTS.md` and the multi-driver design:

- The 60 Hz live and 15 Hz session streams stay separate inputs. Analysis consumes both at full rate; only persisted history is downsampled.
- PostgreSQL is never on the live path. Per-car work stays off the 60 Hz path.
- `StrategyEngine`'s sound laps and pit stops win for the player's car. `CarTracker`'s are kept when the live stream had a gap. The 500 ms hold on the player's pit stops stays.
- The YAML-lag swap placement stays in the occupancy tracker.
- Null is missing, never 0.
- `laps.car_idx = -1` keeps meaning a row written before multi-driver tracking.

## Decisions

1. **Persistence layer.** Recommended: raw SQL on a `pg` pool, ported from `pg-writer.ts`. The writer depends on multi-row `INSERT … ON CONFLICT` with a different key and action per table, a mixed-table batch in one transaction, and PostgreSQL error codes to tell an outage from bad data. Re-expressing that through Prisma 8, a release candidate, would change behaviour in the place this port promises to keep it. Reads for future features can still use Prisma DAOs over the same tables.
2. **The two dead endpoints.** Recommended: serve `/fuel-model` and `/tire-model` from the in-memory `FuelModelEngine` and `TireModelEngine` snapshots, which is evidently what they were for. Alternatives: port them unchanged (always 404), or write the `hub:fuel-model:*` / `hub:tire-model:*` keys every cycle.
3. **Running next to the hub.** Recommended: when both servers run, point `apps/server` at its own database, and give it its own `redis.keyPrefix`. Two writers on one database would duplicate rows: `pit_stops`, `telemetry_samples` and `car_samples` are keyed on timestamps, which differ between the two servers. Sharing a key prefix would also split the telemetry between them.
4. **Route access.** Recommended: leave the pipeline routes unauthenticated and read-only, as in the hub. Overlays will need the same data without a login.
5. **Event types.** Recommended: reuse `RaceEvent` / `EventType` from `@iracing-engineer/types`, as the hub does, rather than define server-side copies.

## Plan

Each phase is one PR and ends with `npm run typecheck && npm run lint && npm test` in `apps/server`. Each phase ports its hub tests with the code (see Testing).

### Phase 1: Persistence

- Port `records.ts`, `PersistenceQueue`, `pg-writer.ts` (including `multiInsert`, the dedupe and `applyRetention`) and the sampler.
- Add the persistence pool (`src/persistence.ts`, `setupPersistence(app)` → `app.persistence`), the `pipeline` config section, the hourly retention job, and the health fields.
- Add the contract drift-guard test.
- Done when an integration test (below) writes a batch of every record kind to a disposable database and reads it back, and a dropped connection requeues instead of losing the batch.

### Phase 2: Pipeline skeleton, session identity and race state

- `RaceState`, `ChangeNotifier`, `RaceEventPublisher` (events, ring, snapshot), `withSpan`.
- `SessionTracker`, and an `AnalysisPipeline` that routes the four streams through `TelemetryIngest`. It applies session transitions: reset hooks, `session_start` / `session_end` records, and `hub:session-identity` save, clear and expire.
- Swap `TelemetryIngest` for `AnalysisPipeline` as the stream handler in `setupTelemetry`, change the ingest to return accepted frames, and wire `recover()` into `start()`.
- Done when a simulated session (`npm run sim`) produces matching `sessions` rows and session keys, and a restart mid-session resumes the same key.

### Phase 3: Player strategy

- `StrategyEngine` with `FuelModelEngine`.
- The `onLap` / `onPitStop` handling in `AnalysisPipeline`: persistence, the tire model's lap feed, and the `hero:lap_complete` / `hero:fuel_critical` events.
- `/api/v1/strategy` and `/api/v1/fuel-model`.
- Done when `npm run sim -- --laps 10 --pit-lap 4` gives the same `laps` and `pit_stops` rows (exclusions, fuel, validity flags) as the hub, and the same strategy snapshot.

### Phase 4: Field race state

- `SessionEventProcessor`, `SessionProcessor` (field, flags and phase, hero, pit window, snapshot), `GapModelEngine`, `TireModelEngine`, `LiveProcessor`.
- `/api/v1/race-state`, `/api/v1/tire-model`, `/api/v1/events/recent`.
- Done when the simulated session gives the same `RaceState` and the same sequence of race event types as the hub.

### Phase 5: Every car

- `CarTracker` with occupancy, stints, the lap tracker, incidents and car samples, plus `CheckpointStore` (car state).
- `persistCarRecord` and the held player pit stops in `AnalysisPipeline`, and car-state recovery in `recover()`.
- Done when a recorded multi-driver session (the session recorder or `.ibt` replay) gives the same `car_occupancy`, `stints`, `laps` (all cars), `pit_stops`, `car_incidents`, `car_samples` and `session_cars` rows as the hub. Also done when a restart mid-session keeps the open stints.

### Phase 6: Parity check and docs

- **A repeatable parity harness** (`scripts/`):
  1. Run the hub and `apps/server` side by side, on separate databases and separate key prefixes.
  2. Feed both the same simulated or replayed session.
  3. Diff the tables, ignoring surrogate ids and server-clock timestamps.
  4. Diff the race-event type sequence and the final strategy snapshot.

  Phases 3–5 use it for their "done" checks. This phase leaves it as a script that can be rerun.

- Update `apps/server/AGENTS.md` (pipeline section; remove "the server never writes `hub:events`…"), and mark Phases 4 and 5 of the Redis parity plan as delivered here.

## Testing

Tests use Mocha + Chai + Sinon, with every `it` tagged by `TestTypes`, per the `developer-testing` skill. The hub's suites are Mocha, so they port with their code:

| Phase | Hub tests to port                                                                                                                                                         | Lines                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1     | `tests/unit/persistence/queue.test.ts`, plus new pg-writer and sampler tests                                                                                              | 139                       |
| 2     | `tests/unit/session/session-tracker.test.ts`, the session parts of `tests/unit/pipeline/hub-pipeline.test.ts`                                                             | 91 + part of 380          |
| 3     | `tests/unit/analysis/strategy-engine.test.ts` (with its `sim.ts` helper), `tests/unit/models/fuel-model.test.ts`                                                          | 189 + 171 + 103           |
| 4     | `tests/unit/pipeline/session-processor.test.ts`, `session-event-processor.test.ts`, `live-processor.test.ts`, `tests/unit/models/gap-model.test.ts`, `tire-model.test.ts` | 118 + 116 + 45 + 157 + 63 |
| 5     | `tests/unit/cars/*` (car tracker, occupancy, stints, lap tracker, incidents, checkpoint), the rest of `hub-pipeline.test.ts`                                              | ~560 + rest               |

**Integration tests on a real database.** These follow the Redis lesson from this branch: a test that writes or deletes shared data must never be able to reach live data.

- `tests/integration/persistence.test.ts` (474 lines) ports to `apps/server/test/integration/`.
- It reads `DATABASE_TEST_URL`, never the `database` config or `DATABASE_URL`, and it is skipped when that is unset.
- It refuses any database whose name does not end in `_test`.
- It creates its tables by applying the Prisma migrations to that database, and drops them afterwards.

## Out of scope

- The consumers of the pipeline's output: the dashboard feed (`browser-feed.md`, `DashboardDTO`), overlays (including the overlay metrics evaluator and `cars/queries.ts`), the session explorer, and the metrics API. Each subscribes through `app.pipeline.onChange` or reads PostgreSQL, and each gets its own plan.
- Per-car analysis beyond what the hub does. The one-client-at-a-time rule stays until `Docs/Specs/multi-client-telemetry.md` is taken up.
- The hub's SQL migration runner. Prisma migrations own the schema in `apps/server`.
