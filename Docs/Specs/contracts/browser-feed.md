# Contract: Browser Dashboard Feed

**Status:** Current (reset, 2026-12).
**Producer:** hub (`apps/hub-server/src/pages/home.server.ts`, `src/dashboard/build-dto.ts`).
**Consumer:** the race-control page at `/` (`src/pages/home.tsx`).
**Type:** `DashboardDTO` in `packages/types/src/dashboard.ts`.

## Transport

The feed uses hono-preact realtime: a `route.liveLoader` subscribed to the `dashboard` signal channel, delivered to the browser over SSE (`POST /__loaders`, `Accept: text/event-stream`, module `src/pages/home`, loader `dashboard`).

- **Publishing.** The pipeline signals the channel after every change.
  - Live and session telemetry are coalesced to at most one push every **200 ms** (about 5 Hz).
  - Laps, pit stops, session and connection changes, and camera results push immediately.
  - A **1 s** heartbeat push keeps the freshness and staleness indicators moving when no data arrives.
- **Loading.** On every publish the loader rebuilds the full snapshot from in-memory state. It never queries PostgreSQL or Redis, so a database outage cannot stall the feed.
- **No polling or reloads.** The browser never polls and never reloads the page.

## Snapshot

`DashboardDTO` is a complete snapshot, not a diff; the client replaces its state on every push. Its top-level fields:

| Field        | Contents                                                                                                                                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connection` | Hub Redis readiness, iRacing connection (from `iracing:events:connection`), the Tauri clients' presence (`clients`, empty when none), and persistence health (`healthy`, `queued`, `dropped`, `lastError`)                                                                                                                   |
| `session`    | Session key, track, session type, car, driver, phase, laps or time remaining. `null` when there is no active session.                                                                                                                                                                                                        |
| `telemetry`  | Current hero values plus `liveAgeMs` / `sessionAgeMs` and `stale` (live data older than 2 s, or none)                                                                                                                                                                                                                        |
| `strategy`   | The `StrategySnapshot` from the hub analysis: laps, lap stats, fuel analysis, pit recommendation with assumptions and missing inputs, service state and last stop. In `apps/server`, `fuel` says where its figures come from (below).                                                                                        |
| `camera`     | `available` with a `reason`, the session's camera groups, the car list (pace car and spectators excluded, ordered by position), `clients` (each racing client as a camera target: `available` with a `reason`, `inCar`, and `current`, the selection from that client's own live `Cam*` values), and the last command result |

### Freshness and degraded states

- Every age is measured on the hub as `now − receivedAt`. When telemetry is stale, the UI shows a "Stale" badge and the data age.
- When persistence is unhealthy, the status bar shows "DB degraded" with queued and dropped counts. Live analysis is unaffected.
- `camera.available` is false, with a human-readable `reason`, when any of these hold:
  - Redis is down;
  - no client is connected;
  - no connected client can take a command: non-Windows, camera control turned off by its user, or iRacing not running on its PC (each client's own `reason` is in `camera.clients`);
  - there is no active session;
  - the session reports no camera groups.

## Camera action

The `switchCamera` server action (`POST /` with `{module: "src/pages/home", action: "switchCamera", payload: {targetClientId?, carNumber, group, camera?}}`) resolves to a `CameraActionResult` with exactly one `outcome` from [camera.md](./camera.md#hub-outcomes). The UI shows the outcome and reason. It never assumes success: the current-camera line comes from live telemetry, not from the command.

## Static assets

Files in `apps/hub-server/public/` (`/assets/*`, `/favicon.svg`) are copied to `dist/client` by `vite build` and served by the hub with content types from their extension. A missing `/assets/*` path returns 404. The JS bundle is served by the Node adapter under `/static/*`. There is no upload or user-managed asset feature.

## Server transport (`apps/server`)

`apps/server`, the hub's replacement, serves the same `DashboardDTO` over its WebSocket at `/ws` instead of hono-preact SSE (design: `Docs/Specs/server-dashboard-feed.md`). The snapshot, the publishing rules (200 ms coalescing, immediate boundary changes, 1 s heartbeat) and the in-memory-only loading are as above. Changes from the hub:

- **Subscribing.** Send `{ "type": "dashboard:subscribe" }`.
  - A signed-in socket receives `dashboard:subscribe:reply` with the current snapshot in `details`, then `dashboard:update` events with a full snapshot in `details` on every publish.
  - Send `{ "type": "dashboard:unsubscribe" }` to stop.
  - An anonymous socket receives `system:error:unauthorized` and is not subscribed. With authentication unconfigured, every socket is anonymous.
  - The snapshot is the socket's **view**: the live session and the viewer's car. A signed-in user with no view is parked: they receive `{ type: 'system:error:not_bound', message: 'No live session for you', details: { channel: 'dashboard' } }` and stay subscribed. See "Live views" below.
- **One-off read.** `GET /api/v1/dashboard` returns the caller's view as JSON to a signed-in user with a view of the live session. Otherwise it answers 401 `{ "message": "Sign in required" }`, including when authentication is unconfigured, or 404 `{ "message": "No live session" }` for a signed-in user with no view.
- **Logout.** Logging out (`/api/v1/auth/logout`) closes every socket of that user with close code **4001** (`Logged out`). A client should treat 4001 as signed out and not reconnect.
- **Camera.** Camera control is per car: a socket sees and commands only the clients in the car it views (`camera.md`, "Who may command a client").
  - There is no `camera:status` broadcast: camera changes push the dashboard, whose `camera` panel carries the viewed car's clients (`connection.clients` too) and their last command.
  - Switching the camera is the `camera:set` socket event (signed-in only). It replies with a `CameraActionResult` and uses the same outcomes as the hub's `switchCamera` action. A parked socket gets `invalid` with "No live session for you".
  - `camera:current` answers one socket with its car's presences and last command (none while parked).

## Fuel without in-car data (`apps/server`)

When the client's driver is out of the car (a team race) the client publishes no `FuelLevel` or pit menu, and `apps/server` estimates the fuel (design: `Docs/Specs/pit-plan-fuel-estimate.md`). `strategy.fuel` carries the provenance:

| Field          | Values                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`       | `live` (an in-car reading now), `estimated` (counted down from `anchor` at `perLapAverage`), `none` (neither: `pit.recommendation.missing` says what is needed)                  |
| `perLapSource` | `measured` (green laps this session), `configured` (the car and track setting), `null`                                                                                           |
| `anchor`       | `{ kind: 'reading' \| 'stop' \| 'start', lap, litres }`: the first reading of a lap, a stop's assumed fill (full tank or the setting), or a full tank at lap 0; `null` when none |

- With `source: estimated`, `level`, `lapsOfFuel`, `perLapAverage` and the recommendation are estimates; the recommendation's first assumption spells the estimate out. `pit.service` is all null without in-car data.
- `hero:fuel_critical` is published only from a measured level.
- The hub (`apps/hub-server`) reports `source` `live` or `none` and no anchor: it does not estimate.

Fuel settings, per car and track (signed-in users only):

| Route                               | Behaviour                                                                                                                                                                                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/fuel-settings/current` | `FuelSettingsDTO` `{ carName, trackName, fuelPerLap, stopFill }` for the current session's car (`player_car_name`) and track (`track_name`); values null when unset (`stopFill` null = a full tank). 409 with no session.                                             |
| `PUT /api/v1/fuel-settings/current` | Body `{ fuelPerLap: number \| null, stopFill: number \| null }`, litres. 400 when a value is not above 0 or is more than the tank; 409 with no session; 503 when PostgreSQL cannot take the write; 200 with the saved DTO. The strategy uses a saved setting at once. |

## Race state feed (`apps/server`)

The field-wide `RaceState` (`packages/types/src/race-state.ts`: the session, every car, the player's car and the derived signals) on the same socket, for pages that need the whole field at the dashboard's rate (design: `Docs/Specs/race-control-driver-view.md`).

| Event              | Direction       | Behaviour                                                                                                                                                                                                                                                |
| ------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `race:subscribe`   | client → server | A signed-in socket is subscribed to `race` and receives `race:subscribe:reply` with the current race state in `details`. An anonymous socket receives `{ type: 'system:error:unauthorized', message: 'Sign in to see the race' }` and is not subscribed. |
| `race:unsubscribe` | client → server | Leaves the feed. No reply.                                                                                                                                                                                                                               |
| `race:update`      | server → client | `{ type: 'race:update', details: <RaceState> }`, to subscribers only.                                                                                                                                                                                    |

- `hero` is the **viewer's car**. For a car with analysis (any car with a client in the session, Docs/Specs/per-car-analysis.md) it carries that car's data (fuel, inputs, temperatures, incidents, deltas), and `signals.pitWindowOpen` is that car's pit window. For another car it is that car's field entry with every car-data field null, and the pit window is closed. A view without a car (`field`) has no hero.

- Publishing follows the dashboard's rules: live and session telemetry coalesce to one push per 200 ms, boundary changes push at once, a 1 s heartbeat pushes when nothing else has, and nothing is built while nobody is subscribed.
- `details.session` is null until the first session event, although the type does not say so. A client must treat it as nullable.
- Each car carries `status` (`CarStatus`): `racing`, `pit`, `out`, or trouble: `off_track`, `stopped` (under 5 m in 3 s while racing or under caution), `slow` (under half its normal pace across 3 s while racing, not within 10 s of leaving pit road) or `towing` (left the world from the track mid-race). Rules: `Docs/Specs/race-control-spotter-view.md` §1a.
- A car entering or leaving trouble produces a `hero:status_change` / `competitor:status_change` race event, payload `{ carIdx, from, to }`. An analysed car's tow, from the game's tow time, produces `hero:tow` when it starts and ends, payload `{ carIdx, towS, phase: 'start' | 'end' }` (`Docs/Specs/schedule-actuals.md` §2). Every race event is also stored; `GET /api/v1/sessions/:key/events` (signed-in) pages through a session's history.
- `signals.gaps` lists every pair of cars adjacent within their class (`GapPair`: lead and trail car, gap, closing rate in s/lap with + closing, laps to contact, battle status). Rules: `Docs/Specs/gap-model-battles.md`.
- A 40-car field is about 15–25 KB per push, plus about 2 KB of `signals.gaps`.
- `GET /api/v1/race-state` returns the caller's view of the same object, for a one-off read or a polling fallback. Like `/events/recent`, it needs sign-in (401) and answers 404 `{ "message": "No live session" }` to a user with no view. `/strategy`, `/fuel-model` and `/tire-model` are the view's car's data: they answer a view of a car with analysis, and 404 `{ "message": "No telemetry from this car" }` to any other view. A view of an analysed car also gets the full dashboard: that car's telemetry and strategy, with `session.playerCarIdx` naming it.

## Race event feed (`apps/server`)

Race events as they happen, on the same socket (design: `Docs/Specs/race-control-event-feed.md`).

| Event                | Direction       | Behaviour                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events:subscribe`   | client → server | A signed-in socket is subscribed to `events` and receives `events:subscribe:reply` with `{ sessionId, events }`: the current session's last 100 events (the Redis ring), newest first; `{ sessionId: null, events: [] }` with no session. An anonymous socket receives `{ type: 'system:error:unauthorized', message: 'Sign in to see race events' }` and is not subscribed. |
| `events:unsubscribe` | client → server | Leaves the feed. No reply.                                                                                                                                                                                                                                                                                                                                                   |
| `events:new`         | server → client | `{ type: 'events:new', details: <RaceEvent> }` for each event as it is published, to subscribers only.                                                                                                                                                                                                                                                                       |

- No coalescing and no heartbeat: events are small and occasional, and a quiet feed is normal.
- `hero:*` events are about one analysed car, named by `RaceEvent.carIdx`: only that car's view receives them, in pushes, the reply and `/events/recent`. An event without `carIdx` (from before per-car analysis) was about the player car.
- `RaceEvent.carIdx` is the car the event is about (a hero's or a competitor's car), or null for a session-wide event; `race_events.car_idx` stores it.
- `RaceEvent.sessionId` changes when a new session starts.
- An event published between subscribing and the ring read can arrive both in the reply and as `events:new`; a client should drop a push identical to the newest event it holds.
- Older history: `GET /api/v1/sessions/:key/events`.

## Live views (`apps/server`)

Design: `Docs/Specs/live-views.md`; who is bound to a session: `Docs/Specs/session-bindings.md`.

**A view** is one live session and one car. Several sessions can be live at once (`Docs/Specs/concurrent-sessions.md`); a user's session is the **Live schedule they picked** (`live:schedule`), else **their only Live schedule**, else the **oldest live session they are bound to**. A schedule's view is its session on the schedule's car. Each signed-in socket on a live feed (`dashboard`, `race`, `events`, `explore`) has one view, worked out by the server:

| Viewer                                                                       | View                                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Admin (a member of the OIDC group `auth.adminGroup`) bound to a live session | that session: the car picked with `live:select`, else their car, else the player car |
| Member bound with a known car                                                | their car                                                                            |
| Member whose car is unknown                                                  | the session with no car (`field`): field data only                                   |
| Anyone else (an unbound admin too), or no live session                       | none: **parked**                                                                     |

Admins see only their own session, like members: being an admin adds the car picker, not other users' sessions.

The browser never names a session or a car, except an admin's pick within their session. The server moves the socket when its view changes:

- a binding is added or removed;
- a session opens or closes (the user may move to another live session they are bound to);
- the session changes, with a 5 s grace in which a socket waits for its next session before it is parked;
- another client becomes the session's field client, which can change the player car.

**Messages:**

| Event                    | Direction       | Behaviour                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `live:scope`             | server → client | `{ scope: { sessionKey, carIdx, isAdmin } \| null, schedules: { id, name }[], scheduleId: number \| null }` (`LiveScopeMessage`). `schedules` are the viewer's Live schedules and `scheduleId` the one shown (`Docs/Specs/schedule-session-link.md` §3). Sent when a socket subscribes to its first live feed, then on every change. `null` means parked.            |
| `<feed>:reset`           | server → client | After a `live:scope` change, for each feed the socket is on: the new view's snapshot, shaped like that feed's subscribe reply.                                                                                                                                                                                                                                       |
| `system:error:not_bound` | server → client | For each feed, when the socket is parked (on subscribe, and when it loses its view): `{ message: 'No live session for you', details: { channel } }`. **The socket stays subscribed.**                                                                                                                                                                                |
| `live:select`            | client → server | `{ carIdx }`. Admins only: moves the socket to that car of its session. A member gets `system:error:forbidden`; a car not in the session's field, or a parked socket or one on no live feed, gets `system:error:invalid-message`. The pick is dropped when the session changes.                                                                                      |
| `live:schedule`          | client → server | `{ scheduleId }`: shows that one of the viewer's Live schedules (L7): its Race session, else its subsession's newest, on the schedule's car. A schedule that is not one of the viewer's Live ones gets `system:error:forbidden`; a socket on no live feed or a malformed message `system:error:invalid-message`. The pick lasts until the schedule stops being Live. |

**Rooms.** Each view publishes to its own rooms: `dashboard:<sessionKey>:<carIdx|field>`, `race:…` and `events:…` per view, and `explore:<sessionKey>` per session (the Data Explorer's `explore:changed`, `explore-api.md`, Live results). A feed builds its payload once per view with a subscriber.

**REST reads** answer the caller's view, or 404 `{ "message": "No live session" }` without one.

**The web app's response:**

- A parked feed stays on its channel and shows "No live session for you"; the header's tag reads "No session". It does not poll: the server's `:reset` brings it back.
- The socket keeps `live:scope` as a signal. When the page shows a car other than the player's, the live tag names it (`Car #11`).
- An admin gets a car picker in race control; the socket sends the pick again after a reconnect.
