# Redis parity for `apps/server`

Status: approved 2026-12-12, with the recommendation taken for every decision.

## Intent

`apps/server` (Express 5 + `ws`) is replacing `apps/hub-server` (hono-preact). The hub's Redis usage has to move with it. This plan lists everything the hub does with Redis today, what `apps/server` needs to match it, and the order to build it in.

Redis stays the only boundary between the Tauri client and the server. The contracts in `Docs/Specs/contracts/redis-streams.md` and `camera.md` do not change. The Tauri client must not notice which server is running.

## What the hub does with Redis today

| #   | Use                            | Redis primitives                                                                     | Hub source                                             |
| --- | ------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| 1   | Connections                    | two `ioredis` clients, duplicates for blocking reads and Pub/Sub                     | `src/redis/client.ts`, `src/server-init.ts`            |
| 2   | Telemetry ingestion            | Streams + consumer groups: `XGROUP`, `XAUTOCLAIM`, `XREVRANGE`, `XREADGROUP`, `XACK` | `src/redis/consumer.ts`                                |
| 3   | Camera control                 | Pub/Sub (`camera:command`, `camera:ack`), presence keys (`SCAN` + `MGET`)            | `src/camera/camera-service.ts`                         |
| 4   | Recovery checkpoints           | `SET`/`GET`/`DEL`, `HSET`/`HGETALL`, `EXPIRE`                                        | `src/cars/checkpoint.ts`, `HubPipeline.recover()`      |
| 5   | Race events and state snapshot | `PUBLISH hub:events`, `LPUSH`/`LTRIM`/`EXPIRE` ring, `SETEX` snapshot                | `src/pipeline/event-bus.ts`, `src/state/race-state.ts` |
| 6   | Health                         | `PING`, connection `status`                                                          | `src/server/health.ts`, `src/dashboard/current.ts`     |

### Connections

- `REDIS_URL` (default `redis://localhost:6379`).
- Retry: `min(1000 × 2^attempt, 15000)` ms, logged on each attempt, never gives up.
- A **command** connection is used for every non-blocking command and for acks.
- A **consumer** connection is duplicated once per stream loop, because a blocking `XREADGROUP` holds its connection.
- A **subscriber** connection is duplicated from the command connection for `camera:ack`, because a subscribed connection cannot run other commands.
- On `SIGTERM`/`SIGINT`, the hub stops the loops and `quit()`s both connections.

### Telemetry ingestion

| Stream                              | Group                            | Encoding         |
| ----------------------------------- | -------------------------------- | ---------------- |
| `iracing:telemetry:live` (60 Hz)    | `hub:live-processor`             | field per column |
| `iracing:telemetry:session` (15 Hz) | `hub:session-processor`          | field per column |
| `iracing:events:session`            | `hub:session-event-processor`    | `payload` JSON   |
| `iracing:events:connection`         | `hub:connection-event-processor` | `payload` JSON   |

Startup, in order:

1. Restore checkpoints (`recover()`), before any consumer starts.
2. `XGROUP CREATE <stream> <group> $ MKSTREAM` for each pair, ignoring `BUSYGROUP`. Destroy the legacy groups `hub:racing-engineer` (session, live) and `hub:stream-engineer` (live).
3. `XAUTOCLAIM` entries idle for more than 30 s to the consumer `hub-server-1`.
4. Seed: for the connection and session event streams, read the newest 20 entries with `XREVRANGE`, keep the newest per client (`client_id`), and replay them oldest first.

Running: one loop per stream, all concurrent.

- `XREADGROUP GROUP <group> hub-server-1 BLOCK 100 STREAMS <stream> >`.
- `parseEntries` turns both encodings into one JSON string. A `payload` field is passed through. Field-per-column values are converted: `''` → `null`, `[..]` → parsed array, `true`/`false` → boolean, numeric → number, anything else stays a string.
- For each entry: run the handler, then `XACK`. A handler that throws is logged, and its entry is left unacked.
- `NOGROUP` (Redis restarted without the key, or the key was deleted): recreate the group and continue. Any other error: log, wait 1 s, retry.

The handlers are `HubPipeline.onLive`, `onSession`, `onSessionEvent` and `onConnectionEvent`. They decode the entry (`telemetry/decode.ts`), apply the one-client-at-a-time rule from the streams contract, and drive the telemetry store, session tracker, analysis, car tracker and persistence.

### Camera control

Specified fully in `camera.md`. In short:

- Every 1 s, list presence with `SCAN MATCH iracing:client:presence:* COUNT 100` (never `KEYS`), then `MGET`. Keep entries that parse and have `v === 1`. Notify the dashboard when the set changes, ignoring `ts`.
- A switch request is validated for shape, range and the current session's drivers and camera groups. The server then picks a target from presence, checks `cameraSupported` and `cameraEnabled`, and `PUBLISH`es a `CameraCommand`. A publish that reaches 0 subscribers is `not_delivered`.
- An ack on `camera:ack` settles the pending command only if `ack.clientId` matches the target. Otherwise the command times out after 2 s.
- Every request resolves to exactly one outcome. The last result is kept and shown on the dashboard.

Validation reads the latest session event, so camera control depends on ingestion.

### Recovery checkpoints

- `hub:session-identity`: JSON `{ base, sessionNum, key, savedAt }`, written at session start and deleted at session end. On load it is ignored if older than 24 h or malformed.
- `hub:car-state:<sessionKey>`: a hash, one field per `carIdx`, holding the `CarTracker` checkpoint entry. It is rewritten at most every 5 s and only when something changed. At session end it gets `EXPIRE 86400`.
- All writes are fire-and-forget. PostgreSQL is the history; these keys only let a restarted server carry on the session it was in.

This depends on `SessionTracker` and `CarTracker`.

### Race events and state snapshot

- `publishEvent` runs `PUBLISH hub:events <json>` and `LPUSH hub:events:ring:<sessionId>`, then `LTRIM 0 99` and `EXPIRE 7200`. It is called for lap complete, fuel critical, incidents (`LiveProcessor`), and flag, phase, pit and position events (`SessionProcessor`, `SessionEventProcessor`).
- Each session-processor cycle runs `SETEX hub:race-state:<sessionId> 7200` and `SETEX hub:race-state:latest 7200` with the whole race state.
- The only readers are the hub's own `/api/race-state` and `/api/events/recent`, plus an integration test. Nothing subscribes to `hub:events`. These writes are left over from the voice/LLM features the reset removed.

### Health

- `/healthz` runs `PING` with a 1 s timeout. It returns 503 when Redis is down, and only reports PostgreSQL as degraded.
- The dashboard DTO carries `redisReady` (`status === 'ready'`). When it is false, the dashboard says "Hub is not connected to Redis".

### Defects in the hub to fix in the port, not copy

1. **Reclaimed entries are never processed.** `XAUTOCLAIM` assigns idle entries to the consumer and discards the result. The loop then reads only `>`, so those entries, and every entry whose handler threw, stay pending forever.
2. **Dead endpoints.** `/api/fuel-model` and `/api/tire-model` read `hub:fuel-model:*` and `hub:tire-model:*`, which nothing writes. Both always return 404.
3. **Bypassed runtime handle.** API routes call `createCommandConnection()` on each request rather than using the runtime's connection.
4. **Contract drift.** The consumer-group table in `redis-streams.md` omits `hub:connection-event-processor`. Fixed with this plan.

## What `apps/server` has today

- No Redis dependency, config section or service.
- `createApp()` attaches services to `app` (`config`, `logger`, `database`, `dao`), typed in `src/types/express.ts`.
- Config sections are zod schemas with defaults in `src/types/config.ts`.
- `/api/health` returns a static `ok`.
- A `WsServer` on `/ws` with `broadcast()`, and a stub `CameraEvents` router (`camera:current`, `camera:set`) that returns placeholders.
- No shutdown handling: nothing closes the WebSocket server, the database or (later) Redis on `SIGTERM`.
- No dependency on `@iracing-engineer/types`, which holds the camera constants and the generated event types.
- `server.listen(3000)` ignores `api.port`.

## Decisions

These need an answer before the matching phase starts. A recommendation is given for each.

1. **Client library.** Recommended: `ioredis`, as in the hub. The consumer, camera and checkpoint code then port with few changes, and `XAUTOCLAIM` and `duplicate()` work as they do now.
2. **Race events and snapshot (use 5).** _Reversed 2026-12-12: the analysis pipeline is ported faithfully, events and snapshot included (`Docs/plans/server-analysis-pipeline.md`)._ Originally recommended: do not port the `hub:events` publish, the ring or the `hub:race-state:*` snapshots. Serve race state and recent events from memory if the new frontend needs them. Porting them would keep Redis writes on the 15 Hz path that nothing reads.
3. **Dead endpoints.** Recommended: drop `/api/fuel-model` and `/api/tire-model`. If the frontend needs fuel and tire models, serve them from the in-memory models.
4. **Where ingestion handlers live.** The Redis layer can be ported now, but its handlers drive the analysis pipeline, which has not moved. Recommended: port the pipeline in its own plan. Until then, `apps/server` gets a minimal handler set: decode, the one-client-at-a-time rule and the telemetry store. Camera validation and the dashboard need nothing more.
5. **Running both servers against one Redis.** Both use the same group names and consumer name. A consumer group delivers each entry to only one consumer, so two servers sharing a group split the telemetry between them. Both would also read and write `hub:session-identity`. Recommended: the group and key prefix come from config (default `hub`), and an `apps/server` run next to the hub in development uses its own prefix. Only one server runs camera control at a time, because both would poll presence and could each answer the dashboard.
6. **Who may switch cameras.** The hub's camera action is unauthenticated. `apps/server` has OIDC. Recommended: require an authenticated WebSocket for `camera:set`, and leave `camera:current` open.

## Plan

Each phase ends with `npm run typecheck && npm run lint && npm test` in `apps/server`. Phases 2–4 also run their external-orchestration tests against a real Redis.

### Phase 1: Connection service

- Add `ioredis` and `@iracing-engineer/types` to `apps/server`.
- Add a `redis` config section with defaults:

  ```ts
  RedisConfigSchema = z.object({
    url: z.string(), // 'redis://localhost:6379'
    maxRetryDelayMs: z.number(), // 15000
    consumerName: z.string(), // 'hub-server-1'
    keyPrefix: z.string(), // 'hub' (decision 5)
  });
  ```

  The URL must be overridable from the environment (`${REDIS_URL}`), because Docker Compose sets `REDIS_URL`.

- `setupRedis(app)` in `src/redis.ts`, run after the logger, attaches `app.redis`. It owns the command connection and hands out duplicates:

  ```ts
  interface RedisService {
    command: Redis;
    duplicate(purpose: string): Redis; // tracked so close() can quit it
    ready(): boolean; // command.status === 'ready'
    ping(timeoutMs: number): Promise<boolean>;
    close(): Promise<void>; // quit every connection it handed out
  }
  ```

  It uses the hub's retry strategy, logs through a child logger (`redis`), and logs `ready`, `reconnecting` and `end` events. A Redis outage must not stop the server from starting.

- Add shutdown to `createApp()`'s return value. On `SIGTERM`/`SIGINT`: stop background services, close the WebSocket server, `app.redis.close()`, close the database, exit. Later phases register their own stop functions with it.
- `/api/health` reports `redis: up | down` and returns 503 when it is down, as `/healthz` does. Keep the hub's rule that a PostgreSQL problem alone does not fail the check.
- Fix `server.listen` to use `api.port` and `api.host`, so a side-by-side run can pick its own port.

### Phase 2: Stream ingestion

- Port `consumer.ts` to `src/redis/stream-consumer.ts` as a `StreamConsumer` class. It takes the `RedisService`, the config and a handler set:

  ```ts
  interface StreamHandlers {
    live(payload: string, id: string): Promise<void> | void;
    session(payload: string, id: string): Promise<void> | void;
    sessionEvent(payload: string, id: string): Promise<void> | void;
    connectionEvent(payload: string, id: string): Promise<void> | void;
  }
  ```

  It exposes `start()` (groups, reclaim, seed, loops) and `stop()` (abort, then wait for the loops to exit).

- Keep `parseEntries` and the value conversion exactly as they are. They are the wire format, and the hub's `consumer-parse` tests port with them.
- Group names come from `keyPrefix`. Keep the legacy-group cleanup.
- **Fix defect 1.** After `XAUTOCLAIM`, run the reclaimed entries through the handler and ack them. Then, before reading `>`, drain this consumer's own pending entries by reading from id `0`. An entry whose handler throws three times is logged and acked, so one bad entry cannot block the stream.
- Port `telemetry/decode.ts` (the only hand-written `LiveFrame`/`SessionFrame` decode), the per-client telemetry store and the one-client-at-a-time rule. Together they are the minimal handler set from decision 4. Keep work on the 60 Hz path to decode plus a store write.
- Start ingestion in `createApp().start()` after the HTTP server listens. Stop it on shutdown.
- Expose the latest session event and the connection state to the rest of the app, for example on `app.telemetry`. Camera validation reads it.

### Phase 3: Camera control

- Port `CameraService` unchanged in behaviour: same outcomes, timeouts and poll rate, and the same rule that only the target's ack counts. Give it `app.redis.command`, `app.redis.duplicate('camera-sub')`, and `sessionInfo` from phase 2.
- Fill in the `CameraEvents` router:
  - `camera:current` replies with `{ presences, lastCommand }`.
  - `camera:set` takes `{ carNumber, group, camera?, targetClientId? }`, validates it with zod at the boundary, awaits `switchCamera`, and replies with the `CameraActionResult`.
  - The service's `onChange` (presence change, command result) broadcasts a `camera:status` event, so every dashboard sees the same state. _(Later replaced: camera changes now push the dashboard feed, `Docs/Specs/server-dashboard-feed.md`.)_
- WebSocket handlers receive only `config` and `logger` today. Give `WSRequest` a way to reach app services (`app` or a service registry) and the authenticated user (decision 6).
- Start the presence poll on startup and stop it on shutdown. Pending commands resolve as `timeout` on stop, as in the hub.
- Run `npm run sim:camera-client` against the server, and check every outcome in the contract's table.

### Phase 4: Recovery checkpoints

Moved to `Docs/plans/server-analysis-pipeline.md` (Phases 2 and 5).

Blocked on porting `SessionTracker` and `CarTracker` (decision 4).

- Port `CheckpointStore` as it is, with keys built from `keyPrefix`.
- Call `recover()` after Redis is configured and before `StreamConsumer.start()`, as `HubPipeline.recover()` does. The seed in phase 2 then replays the latest events into the restored session.
- Keep checkpoint writes fire-and-forget, at most every 5 s, off the 60 Hz path.

### Phase 5: Race events and snapshot

Moved to `Docs/plans/server-analysis-pipeline.md` (Phase 2), which ports them.

Only if decision 2 goes the other way. Port `publishEvent` and `writeKvSnapshot` with the same keys, TTLs and trim length, and keep them fire-and-forget. Otherwise there is nothing to build here: `apps/server` never writes `hub:events`, `hub:events:ring:*` or `hub:race-state:*`.

There is no cutover phase: no production deployment exists, so `apps/server` replaces the hub without a migration.

## Testing

Tests use Mocha + Chai + Sinon, with every `it` tagged by `TestTypes`, per the `developer-testing` skill. The hub's tests are Mocha too, so most of them port directly.

| Area                                                                                                     | Type                                                | Source in the hub                                                                                                     |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `parseEntries`, value conversion                                                                         | unit                                                | `tests/unit/redis/consumer-parse.test.ts`                                                                             |
| Group setup, `BUSYGROUP`/`NOGROUP`, ack-after-handler, reclaim and pending drain, seed newest per client | orchestration (stubbed `ioredis`)                   | `tests/unit/redis/consumer.test.ts`, plus new tests for defect 1                                                      |
| `validateRequest`, `parsePresence`, every camera outcome, ack from the wrong client ignored              | unit / orchestration                                | `tests/unit/camera/camera-service.test.ts`                                                                            |
| Checkpoint save, load, expiry, malformed data                                                            | orchestration (`fake-redis`)                        | `tests/unit/cars/checkpoint.test.ts`                                                                                  |
| `RedisService` retry, `ready`, `ping` timeout, `close`                                                   | orchestration                                       | new                                                                                                                   |
| `/api/health` with Redis up and down                                                                     | orchestration                                       | new                                                                                                                   |
| Real consumer fed with entries written as the Rust publisher writes them                                 | external orchestration, skipped without `REDIS_URL` | `tests/integration/redis-round-trip.test.ts` (drop the `hub:events` and `hub:race-state` assertions under decision 2) |

## Out of scope

- Porting the analysis pipeline (`StrategyEngine`, `SessionProcessor`, models, `CarTracker`, persistence). It needs its own plan. Phase 4 waits for it.
- The dashboard and overlay feeds. They consume pipeline state, not Redis.
- Any change to the Redis contracts or the Tauri client.
