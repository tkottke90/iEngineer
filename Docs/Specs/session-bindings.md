# Design: binding users to sessions, and who sees what

**Status:** Implemented 2026-12-17 on `feat/session-bindings` (results and deviations at the end).
**Scope:** `apps/server` (bindings, membership, access checks), `apps/frontend` (race control's refusal state).
**Builds on:**

- `Docs/Specs/iracing-account-link.md`: clients registered to users, linked `iracing_id`;
- `Docs/Notes/data-explorer.notes.md`: User-Session Binding.

**Part of:** User-Session Binding, sub-project 1 of 4. The others:

- per-session rooms and per-viewer feeds;
- concurrent sessions;
- overlays that follow their owner's session.

## Intent

Today every signed-in user sees the one live session and every recorded session, and five live-data routes need no sign-in at all. Sessions belong to nobody.

This design ties users to sessions. A user sees a session only when bound to it, and sees fuel, inputs and pit service only for their own car. Admins see everything. It works on today's single-session pipeline, and later sub-projects build on it.

## Non-goals

- Several live sessions at once (sub-project 3).
- Per-session WebSocket rooms, and race control for a car other than the live player car (sub-project 2).
- Overlays choosing a session (sub-project 4). `/o/*` is unchanged.
- Entering a client id by hand in the web app; desktop sign-in already registers it.
- Per-user metric definitions (the Metric Builder).
- Roles, sharing or watchers.

## Decisions

- **Hidden until bound.** A user sees a session only with a binding. History recorded before bindings existed, or from an anonymous client, is seen only by admins until a binding appears.
- **Three ways to bind:**
  - **By client:** a registered client streamed the session, so its owner is bound, with the client's player car.
  - **By iRacing ID:** the user's linked `iracing_id` drove in the session, so the user is bound with that car. This covers new sessions as they are recorded, and past ones by a backfill when the account is linked.
  - **By schedule** (`Docs/Specs/schedule-session-link.md` §2, AS4): the user is a member of a schedule linked to the session's subsession, so they are bound with the schedule's car to every session of that subsession. These bindings follow the schedule: they go on unlink, when the member is removed and when the schedule is deleted, and stay after the race ends. `ScheduleLinks` keeps them, worked out per subsession so two schedules on one subsession never remove each other's members.
- **Bindings by iRacing ID follow the account.** Unlinking removes them. An account taken by another user moves them to that user. Bindings by client never change.
- **Field data and car data.**
  - _Field data_ is open to every car in a visible session: lap times, positions, gaps, pit-stop durations, stints, occupancy, events and incidents.
  - _Car data_ is limited to the caller's cars: fuel, inputs (`telemetry_samples`) and pit service.
- **Live views.** Race control shows one player car today, so it is open only to admins and to users bound to the live session **with the live player car**. Anyone else sees "no live session" until sub-project 2.
- **Admins.** Members of the OIDC group named by `auth.adminGroup` see every session and every car.

## 1. Data and config

### Migration: `user_sessions`

| Column        | Type                                               | Note                          |
| ------------- | -------------------------------------------------- | ----------------------------- |
| `user_id`     | int, FK `users`, on delete cascade                 |                               |
| `session_key` | text, FK `sessions`, on delete cascade             |                               |
| `source`      | text, check `client` \| `iracing_id` \| `schedule` | how the binding was made      |
| `car_idx`     | int, null                                          | the user's car in the session |
| `created_at`  | timestamptz, default now                           |                               |

- **Primary key `(user_id, session_key, source)`.** A user bound both ways has two rows, and visibility means any row. Unlinking removes only `iracing_id` rows.
- **An index on `session_key`.**
- **Write order.** The persistence writer inserts `sessions` rows before the other records of a batch, so the foreign key holds for a session's first binding.

### Config

- `auth.adminGroup`: an optional string.
- `isAdmin(user)` is true when `user.groups` includes it. Unset means no admins.

## 2. Live membership (Redis)

### The key

`hub:session-members:<sessionKey>` is a Redis hash of `userId → car_idx` for the live session.

- It expires 1 h after the session ends.
- It is derived data that can be rebuilt; `user_sessions` is the record.
- It lives under the server's `hub:` prefix. Clients' Redis credentials should not reach it (§6).

### `SessionMembership` (`src/entities/session-membership.ts`)

It adds members to the live session from two sources:

- **By client.**
  - On every active session event, from any client, the event's client is a member when it is registered (`ClientRegistry.ownerOf`) and one of these holds:
    - it is the accepted client;
    - its base (`sub_session_id`, else `session_id`, both > 0) equals the live session's base.
  - A `local-<ts>` session matches only its own client.
  - The member is the owner, with the event's `player_car_idx`.
- **By iRacing ID.**
  - `AnalysisPipeline.persistCarRecord` hands every `occupancy` record (car and `driverId`) to the membership.
  - An in-memory **`iracing_id → userId` index** maps the driver to a user. It is loaded from `users` at start and updated by the account-change hook (§3).

**A new member** (not yet in the hash):

- `HSETNX` on the hash;
- a `user_session` boundary record on the persistence queue, written `INSERT … ON CONFLICT DO NOTHING` after the batch's session rows.

**What it does not do:**

- While the session is live, the hash has no expiry. A session transition or end sets `EXPIRE <old key> 3600`, and new members go to the new key.
- Nothing is checkpointed: after a restart the hash is still in Redis, and new events add to it.
- No PostgreSQL on the live path.

### The live gate: `canWatchLive(user)`

True when either holds:

- the user is an admin;
- `HGET hub:session-members:<liveKey> <userId>` equals the live session's player car index.

If Redis is unreachable it is true for admins only, which fails closed.

## 3. Account changes

`UserDao`'s transactions that change an account also change its `iracing_id` bindings:

| Change                         | Bindings, in the same transaction                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `noteIracing` → `linked`       | backfill U for X                                                                                              |
| `acceptIracing`                | delete U's `iracing_id` rows; if X was taken, delete the previous owner's `iracing_id` rows; backfill U for X |
| `unlinkIracing`                | none: the sessions stay U's (`Docs/Specs/preferences.md` §1)                                                  |
| name refresh, pending, dismiss | none                                                                                                          |

**Unlinking keeps the sessions.** Clearing an account stops new bindings only: `SessionMembership.forgetIracing` drops it from the index and leaves the live members alone, so a live session bound through it stays U's. If another user later links the same account, its backfill binds those sessions to them too, and both see them. Linking it again to U adds only the sessions found since (`ON CONFLICT DO NOTHING`). Accepting a different account still replaces the old one's rows.

**The backfill:**

```sql
INSERT INTO user_sessions (user_id, session_key, source, car_idx)
SELECT DISTINCT $user, session_key, 'iracing_id', car_idx FROM (
  SELECT session_key, car_idx FROM car_occupancy WHERE driver_id = $x
  UNION SELECT session_key, car_idx FROM laps WHERE driver_id = $x AND car_idx >= 0
  UNION SELECT session_key, car_idx FROM stints WHERE driver_id = $x
) s
ON CONFLICT DO NOTHING
```

- `laps` and `stints` cover sessions recorded before `car_occupancy` existed.
- `car_idx = -1` marks pre-multi-driver laps, which have no car, so they are skipped.

**After commit, the `onIracingChange(userId, before, after)` hook runs.** It is called by `IracingLinker` and by the user routes, and does two things:

1. **Updates the index:** remove `before`, add `after`.
2. **Fixes the live hash:**
   - _Gained:_ if `after` is a current occupant of the live session, `HSET` the user with that car.
   - _Lost:_ if the user no longer has access, `HDEL` them and publish `hub:session-members:changed` with `{ sessionKey, userId }`. Losing access means both:
     - `before` put them in the session and they no longer hold it;
     - they have no `client` binding to it.

A failure in the hook is logged. The database is already right, and the hash catches up on the next session event or occupancy change.

`client` rows are never changed by account changes. A client moved to another user leaves the old owner's past bindings; they did stream those sessions.

## 4. History APIs

### `sessionAccess(user, sessionKey)`

Returns `{ visible: boolean, cars: Set<number> | 'all' }`.

- **Admins:** `{ true, 'all' }`, with no query.
- **Everyone else:** one query on `user_sessions` on the calling route's own pool. For the live session, the Redis hash also counts, so a member who joined moments ago is not refused while their row is still queued.

### Routes

| Route                                                                                                                                                                     | Rule                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/metrics/sessions`; the explorer's session picker (`listSessions`)                                                                                            | only sessions with a `user_sessions` row for the caller (`EXISTS`); every session for admins. `live` / `liveSessionKey` is the live key only when the caller is a member, else `null`. |
| `GET /api/v1/metrics/sessions/:key/targets`, `…/cars/:carIdx/drivers`, `/:id/evaluate?session=`, `/api/v1/explore` (each of its sessions), `/api/v1/sessions/:key/events` | not visible → **404 `Session not found`**, the same as a missing session                                                                                                               |
| `/api/v1/explore` without `sessions`, `/api/v1/metrics/:id/evaluate` without `session`                                                                                    | default to the live session if the caller is a member, else the newest visible session, else empty                                                                                     |

### Car data

- **Metrics.**
  - The whitelist marks car-data fields: every `telemetry_samples` field, `laps.fuel_used` and `pit_stops.fuel_added`.
  - When a definition uses one and the caller's `cars` is not `'all'`, `query.ts` adds `car_idx = ANY($n)` as a bound parameter.
  - Other cars' rows drop out, and the result is **no data (`null`)**.
  - `telemetry_samples` is the player's car only, with no `car_idx` column. It is visible only when the caller's cars include the session's player car, else no data.
- **Explorer.**
  - For cars not in `cars`, pit stops carry `fuelAdded` and `repairLeftAtEntry` as `null`.
  - The `fuel_used` point leaves those cars' lines empty: null as a gap, never 0.

The metric definitions themselves (`GET`, `POST`, `PUT /api/v1/metrics`) are unchanged.

## 5. Live views

### Sockets

`dashboard:subscribe`, `race:subscribe` and `events:subscribe`:

- refuse a socket without a user (as today);
- refuse a user who fails `canWatchLive`, with `{ type: 'system:error:not_bound', message: 'No live session for you' }`.

The server listens on `hub:session-members:changed`. For a user removed from the live session's hash, it unsubscribes that user's sockets from those channels and sends each the same `not_bound` message.

### REST

These get `requireUser` and `canWatchLive`; a caller who fails it gets **404 `No live session`**:

- `GET /api/v1/dashboard`;
- the five `PipelineRouter` routes, which have no sign-in today: `/strategy`, `/race-state`, `/fuel-model`, `/tire-model`, `/events/recent`.

The comment saying overlays read them goes; overlays read `/o/_data`.

### Web app

- `socket.ts` passes `system:error:not_bound` to the subscribing feed as a terminal state, not a sign-out.
- Race control renders **"No live session for you"**, with the hint _Sign in on the desktop app, or link your iRacing account, to see your sessions._
- A REST poll answering 404 shows the same state.

## 6. Deployment

- **Set `auth.adminGroup`** to the Authentik group of the people who run the server.
- **Restrict clients' Redis credentials** with a Redis ACL to what they use (implemented in `infra/redis/start.sh`, from `REDIS_SERVER_PASSWORD` and `REDIS_CLIENT_PASSWORD`):
  - the `iracing:*` streams (write);
  - `iracing:client:presence:*` (write);
  - `camera:*` channels (subscribe and publish).

  Otherwise a client with the Redis URL can write `hub:` keys, including session membership.

## 7. Testing

### Server (Mocha, tagged)

- **`isAdmin`, `canWatchLive`, `sessionAccess`:** admin; member on the player car; member on another car; non-member; Redis down.
- **`SessionMembership`:**
  - by client: accepted, same base, `local-` base, unregistered;
  - by iRacing ID: indexed, not indexed;
  - `HSETNX` and the persistence record once per new member;
  - a transition moves to the new key.
- **`UserDao`:** each account change and its `user_sessions` statements, in the same transaction.
- **`onIracingChange`:** the index; `HSET` on gain; `HDEL` and publish on loss; a client binding keeps access.
- **Routes:**
  - every route in §4 and §5: visible, 404 for non-members, admin;
  - the session lists filtered;
  - car-data narrowing in the metric SQL;
  - explorer car-data stripping.
- **The `user_session` persistence record and its writer.**

### Integration (disposable database)

- the migration;
- the backfill from occupancy, laps and stints;
- accept moving bindings;
- unlink deleting them;
- `client` rows surviving;
- list filtering.

### Frontend (Vitest)

- `not_bound` from the socket;
- race control's "no live session" state, from the socket and from a 404 poll.

### End to end

The harness, stub issuer and throwaway Redis from `iracing-account-link.md`:

1. John is refused the live session.
2. Jane's client makes Jane a member and she sees it.
3. John is admitted once linked as the session's driver, and removed when he unlinks.
4. An admin sees everything.
5. The pipeline routes refuse an anonymous request.

### Gates

- the server's typecheck and tests;
- the frontend's typecheck, tests and build;
- the root lint.

## 8. Rollout

Branch `feat/session-bindings`, one commit per step, each green:

1. **Data and history:**
   - the migration and `auth.adminGroup`;
   - `isAdmin` and `sessionAccess`;
   - the history-route checks and list filtering;
   - car-data narrowing.
2. **Bindings:**
   - `SessionMembership` with the Redis hash and the `user_session` record;
   - the account changes with the backfill;
   - `onIracingChange`.
3. **Live gate:**
   - `canWatchLive` on the sockets and the six REST routes;
   - unsubscribing on loss;
   - the web app's `not_bound` state.
4. **Docs:**
   - this spec's status and results;
   - `contracts/browser-feed.md`, `contracts/metrics-api.md` and `contracts/explorer-feed.md`;
   - AGENTS.md: the membership key, the admin group and the client Redis ACL.

## Results

### End to end

The **real server** (`src/server.ts`) ran with a temporary config:

- a disposable database, migrated from empty by the migration gate, then dropped;
- a throwaway Redis on port 6390, with no persistence;
- a stub OIDC provider serving both the web sign-in (authorize, token with a signed ID token, userinfo) and the desktop issuer;
- `auth.adminGroup: admins`.

Vite dev was proxied to it, and headless Chrome used one browser context per user. `npm run sim` streamed as Jane's registered client.

| Step                                                           | Result                                                                                                                                              |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| An anonymous `GET /api/v1/strategy`                            | 401                                                                                                                                                 |
| John, signed in, bound to nothing                              | race control: "No live session for you…"; header tag "No session"; `/race-state` 404; `/metrics/sessions` `{ live: null, sessions: [] }`            |
| Jane registers her desktop client; the simulator streams as it | Jane sees race control (P1, fuel, gaps, inputs); `/race-state` 200; `/metrics/sessions` lists the live session as `live`                            |
| John meanwhile                                                 | still `/race-state` 404, no sessions                                                                                                                |
| The admin                                                      | race control live; every session listed                                                                                                             |
| Jane's client's sighting                                       | linked Jane's iRacing account (1000)                                                                                                                |
| John accepts account 1000 (taken from Jane) in his user menu   | `/race-state` 200 at once; his open race control recovers on its 10 s check and shows the session                                                   |
| John unlinks                                                   | his open race control turns to "No live session for you" within 2.5 s (pushed, not polled); Jane still `/race-state` 200 through her client binding |

There were no page errors. Screenshots: John refused, Jane watching, John admitted, John removed.

### Tests

- **Server:** 2631, up from 2497 (134 new):
  - `sessionAccess` and `isAdmin`;
  - `UserSessionsDao`;
  - car-data narrowing in the metric SQL (`ANY`, and the `EXISTS` for telemetry);
  - explorer slice stripping and per-user memos;
  - every history route: 404, admin, defaults;
  - `SessionMembership`: by client, by iRacing ID, start sweep, end expiry, the account hook, Redis failures;
  - the `user_session` writer and contract;
  - the `UserDao` transactions with their backfill, move and drop;
  - the linker, ingest and pipeline hand-offs;
  - `LiveGate`;
  - the gated sockets and the six live REST reads.
- **Server integration:** `test/integration/session-bindings.test.ts`, 6 tests on a disposable database:
  - the backfill from occupancy, laps and stints, skipping `car_idx -1`;
  - an account moving between users;
  - unlink keeping client rows;
  - list filtering;
  - the writer's binding in the same batch as its session;
  - cascade on user delete.

  `iracing-link.test.ts` still passes with the DAO's new return values.

- **Frontend:** 1106, up from 1094 (12 new):
  - the socket routing `not_bound` to its channel;
  - feeds leaving, polling every 10 s and recovering;
  - the event feed retrying;
  - the "No session" tag;
  - both race-control views.

## Deviations

- **Membership by client hooks the ingest, not the pipeline.** Clients the ingest does not accept never reach `AnalysisPipeline.sessionEvent`. So `TelemetryIngest.sessionEvent` hands every client's event to `SessionMembership`, with whether it was accepted. The pipeline calls `onSessionStarted` after setting the new key, which sweeps in clients already known.
- **`telemetry_samples` is narrowed by its driver.** No table records a session's player car, so a sample counts when its `driver_id` drove one of the caller's cars (`car_occupancy`), not "the session's player car".
- **One access lookup.** Every route asks `UserSessionsDao.carsFor` (the shared Prisma client), not each route's own pool. Session lists filter in SQL with `EXISTS` on the route's pool, as designed.
- **The account methods return what the hook needs.**
  - `acceptIracing` returns `{ user, before, displaced }`.
  - `unlinkIracing` returns `{ user, before }` and became a locked transaction.

  The user routes call `onIracingChange` for the user and for whoever lost the account.

- **A member whose car is unknown** is stored as car `-1`, which never matches a player car.
- **Not-bound feeds recover by polling** (replaced by `Docs/Specs/live-views.md`: the server now moves a parked socket to its view and the browser no longer polls). A refused feed leaves its channel and polls its REST read every 10 s; a success puts it back on the socket. The event feed, which has no REST read, re-subscribes every 10 s. Nothing pushes "you are bound now"; per-viewer feeds (sub-project 2) can.
- **The header reads "No session"** for a user not bound to the live session, on every page, since the dashboard feed runs in the header.
