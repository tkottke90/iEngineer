# Design: binding users to sessions, and who sees what

**Status:** Approved 2026-12-17, not yet implemented.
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
- **Two ways to bind:**
  - **By client:** a registered client streamed the session, so its owner is bound, with the client's player car.
  - **By iRacing ID:** the user's linked `iracing_id` drove in the session, so the user is bound with that car. This covers new sessions as they are recorded, and past ones by a backfill when the account is linked.
- **Bindings by iRacing ID follow the account.** Unlinking removes them. An account taken by another user moves them to that user. Bindings by client never change.
- **Field data and car data.**
  - *Field data* is open to every car in a visible session: lap times, positions, gaps, pit-stop durations, stints, occupancy, events and incidents.
  - *Car data* is limited to the caller's cars: fuel, inputs (`telemetry_samples`) and pit service.
- **Live views.** Race control shows one player car today, so it is open only to admins and to users bound to the live session **with the live player car**. Anyone else sees "no live session" until sub-project 2.
- **Admins.** Members of the OIDC group named by `auth.adminGroup` see every session and every car.

## 1. Data and config

### Migration: `user_sessions`

| Column | Type | Note |
| --- | --- | --- |
| `user_id` | int, FK `users`, on delete cascade | |
| `session_key` | text, FK `sessions`, on delete cascade | |
| `source` | text, check `client` \| `iracing_id` | how the binding was made |
| `car_idx` | int, null | the user's car in the session |
| `created_at` | timestamptz, default now | |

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

| Change | Bindings, in the same transaction |
| --- | --- |
| `noteIracing` → `linked` | backfill U for X |
| `acceptIracing` | delete U's `iracing_id` rows; if X was taken, delete the previous owner's `iracing_id` rows; backfill U for X |
| `unlinkIracing` | delete U's `iracing_id` rows |
| name refresh, pending, dismiss | none |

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
   - *Gained:* if `after` is a current occupant of the live session, `HSET` the user with that car.
   - *Lost:* if the user no longer has access, `HDEL` them and publish `hub:session-members:changed` with `{ sessionKey, userId }`. Losing access means both:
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

| Route | Rule |
| --- | --- |
| `GET /api/v1/metrics/sessions`; the explorer's session picker (`listSessions`) | only sessions with a `user_sessions` row for the caller (`EXISTS`); every session for admins. `live` / `liveSessionKey` is the live key only when the caller is a member, else `null`. |
| `GET /api/v1/metrics/sessions/:key/targets`, `…/cars/:carIdx/drivers`, `/:id/evaluate?session=`, `/api/v1/explorer?session=`, `/api/v1/sessions/:key/events` | not visible → **404 `Session not found`**, the same as a missing session |
| `/api/v1/explorer`, `/api/v1/metrics/:id/evaluate` without `session` | default to the live session if the caller is a member, else the newest visible session, else empty |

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
- Race control renders **"No live session for you"**, with the hint *Sign in on the desktop app, or link your iRacing account, to see your sessions.*
- A REST poll answering 404 shows the same state.

## 6. Deployment

- **Set `auth.adminGroup`** to the Authentik group of the people who run the server.
- **Restrict clients' Redis credentials** with a Redis ACL to what they use:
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
