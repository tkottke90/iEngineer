# Contract: Browser Dashboard Feed

**Status:** Current (2026-12).
**Producer:** the server (`apps/server/src/dashboard.ts`, `src/utils/dashboard.utils.ts`; socket events in `src/events/live.ts` and `src/events/camera.ts`).
**Consumer:** the web app (`apps/frontend/src/services/race-control.service.ts`): race control at `/race-control` and the home page at `/`.
**Type:** `DashboardDTO` in `packages/types/src/dashboard.ts`.
**Design:** `Docs/Specs/server-dashboard-feed.md`.

## Transport

The feed runs on the server's WebSocket at `/ws`.

- **Subscribing.** Send `{ "type": "dashboard:subscribe" }`.
  - A signed-in socket receives `dashboard:subscribe:reply` with the current snapshot in `details`, then `dashboard:update` events with a full snapshot in `details` on every publish.
  - Send `{ "type": "dashboard:unsubscribe" }` to stop.
  - An anonymous socket receives `system:error:unauthorized` and is not subscribed. With authentication unconfigured, every socket is anonymous.
  - The snapshot is the socket's **view**: the live session and the viewer's car. A signed-in user with no view is parked: they receive `{ type: 'system:error:not_bound', message: 'No live session for you', details: { channel: 'dashboard' } }` and stay subscribed. See "Live views" below.
- **One-off read.** `GET /api/v1/dashboard` returns the caller's view as JSON to a signed-in user with a view of the live session. Otherwise it answers 401 `{ "message": "Sign in required" }`, including when authentication is unconfigured, or 404 `{ "message": "No live session" }` for a signed-in user with no view.
- **Logout.** Logging out (`/api/v1/auth/logout`) closes every socket of that user with close code **4001** (`Logged out`). A client should treat 4001 as signed out and not reconnect.
- **Publishing.** The pipeline signals the feed after every change.
  - Live and session telemetry are coalesced to at most one push every **200 ms** (about 5 Hz).
  - Laps, pit stops, session and connection changes, and camera changes push immediately.
  - A **1 s** heartbeat push keeps the freshness and staleness indicators moving when no data arrives.
  - Each push builds the snapshot once per view with a subscriber; nothing is built while nobody is subscribed.
- **Loading.** Every push rebuilds the full snapshot from in-memory state. It never queries PostgreSQL or Redis, so a database outage cannot stall the feed.
- **The web app.** It reads the socket. While the socket is not open it polls `GET /api/v1/dashboard` instead, one request at a time, 1 s after the last answer, and stops polling on a 401. On an open socket, 3 s without a push marks the feed as failed. It never reloads the page.

## Snapshot

`DashboardDTO` is a complete snapshot, not a diff; the client replaces its state on every push. Its top-level fields:

| Field        | Contents                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connection` | The server's Redis readiness, iRacing connection (from `iracing:events:connection`), the Tauri clients' presence (`clients`, empty when none), and persistence health (`healthy`, `queued`, `dropped`, `lastError`)                                                                                                                       |
| `session`    | Session key, track, session type, car, driver, phase, laps or time remaining. `null` when there is no active session.                                                                                                                                                                                                                     |
| `telemetry`  | Current hero values plus `liveAgeMs` / `sessionAgeMs` and `stale` (live data older than 2 s, or none)                                                                                                                                                                                                                                     |
| `strategy`   | The `StrategySnapshot` from the server's analysis: laps, lap stats, fuel analysis, pit recommendation with assumptions and missing inputs, service state and last stop. `fuel` says where its figures come from (below).                                                                                                                  |
| `camera`     | `available` with a `reason`, the session's camera groups, the car list (pace car and spectators excluded, ordered by position), `clients` (each racing client as a camera target: `available` with a `reason`, `inCar`, `uiVisible`, and `current`, the selection from that client's own live `Cam*` values), and the last command result |

### Freshness and degraded states

- Every age is measured on the server as `now − receivedAt`, the time the server read the entry. When telemetry is stale, the web app's Live status reads "Stale", and the home page's car card shows the data age.
- When persistence is unhealthy, the web app's Rec status is an alert; `connection.persistence` carries the queued and dropped counts. Live analysis is unaffected.
- `camera.available` is false, with a human-readable `reason`, when any of these hold:
  - Redis is down;
  - no client is connected;
  - no connected client can take a command: non-Windows, camera control turned off by its user, or iRacing not running on its PC (each client's own `reason` is in `camera.clients`);
  - there is no active session;
  - the session reports no camera groups.

## Camera

Camera control is per car: a socket sees and commands only the clients in the car it views ([camera.md](./camera.md), "Who may command a client").

- There is no separate camera broadcast: presence changes and command outcomes push the dashboard at once, whose `camera` panel carries the viewed car's clients (`connection.clients` too) and their last command.
- **iRacing's interface.** Send `camera:ui` with a `UiSetRequest` `{ targetClientId, visible }`; the reply is a `UiSetResult` `{ outcome, reason }`. `camera.clients[].uiVisible` is what that client reports. It is not a camera command and does not change `lastCommand`.
- **Switching.** Send `camera:set` with a `CameraSwitchRequest` in `details`: `{ targetClientId?, carNumber, group, camera? }`. The reply, `camera:set:reply`, carries a `CameraActionResult` with exactly one `outcome` from [camera.md](./camera.md#server-outcomes).
  - Signed-in only: an anonymous socket receives `system:error:unauthorized` (`Sign in to switch cameras`). `details` that are not an object get `system:error:invalid-message`.
  - A parked socket gets `invalid` with "No live session for you".
- `camera:current` answers one socket with its car's presences and last command (none while parked).
- The web app shows the outcome and reason. It never assumes success: what a client shows comes from its live `Cam*` values (`camera.clients[].current`), not from the command, and an `applied` switch those values do not follow within 3 s is flagged.

## Fuel without in-car data

When the client's driver is out of the car (a team race) the client publishes no `FuelLevel` or pit menu, and the server estimates the fuel (design: `Docs/Specs/pit-plan-fuel-estimate.md`). `strategy.fuel` carries the provenance:

| Field          | Values                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`       | `live` (an in-car reading now), `estimated` (counted down from `anchor` at `perLapAverage`), `none` (neither: `pit.recommendation.missing` says what is needed)                  |
| `perLapSource` | `measured` (green laps this session), `configured` (the car and track setting), `null`                                                                                           |
| `anchor`       | `{ kind: 'reading' \| 'stop' \| 'start', lap, litres }`: the first reading of a lap, a stop's assumed fill (full tank or the setting), or a full tank at lap 0; `null` when none |

- With `source: estimated`, `level`, `lapsOfFuel`, `perLapAverage` and the recommendation are estimates; the recommendation's first assumption spells the estimate out. `pit.service` is all null without in-car data.
- `hero:fuel_critical` is published only from a measured level.
- **`pit.heldRepair`** (optional, additive; `Docs/Specs/hold-repair-time.md`): the repair time the game last reported, counted down, while it is not reporting it (the driver is out of the car, or the client is quiet). `{ leftS, optLeftS, seenLeftS, seenOptLeftS, seenAt }`: the estimate at the snapshot's `computedAt` (the required repair counts down first, then the optional one), the values as last seen, and when (ms). It is null while the game is reporting the repair time (`pit.service.repairLeft` is the live reading, null when it is not reported, never 0), and when nothing is held. It is cleared when the game reports both at 0 with the driver in the car, when the car leaves pit road, with a new session, and by `POST /api/v1/strategy/repair/clear`, which answers 409 `repair_reported` while the game is reporting it and 409 `nothing_held` when nothing is held, and records a `hero:repair_cleared` race event (`{ userId, name, clearedS, optClearedS, seenAt }`).
- **`pit.nextStop`** (optional, additive; `NextStop` in `packages/types/src/analysis.ts`, design `Docs/Specs/pit-plan-next-stop.md`): the expected stint length and its source (`seen`, `yours`, `measured`), the lap the running stint is counted from, the next stop (`pitLap`, `lapsToGo`, 0 = due), whether an in-car reading (`fuel`) or the stint length (`stint`) decided it, the next three stops (`lap`, `inS`, `raceTimeS`) and how many follow, the last stop with its mark, and each figure as entered (`yours`) and as measured (`seen`). `needsLastStop` means no stop has been seen part-way through a race and none was typed in.

Fuel settings, per car and track (signed-in users only):

| Route                               | Behaviour                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/fuel-settings/current` | `FuelSettingsDTO` `{ carName, trackName, fuelPerLap, stopFill, lapTime? }` for the current session's car (`player_car_name`) and track (`track_name`); values null when unset (`stopFill` null = a full tank). 409 with no session.                                                                                                                |
| `PUT /api/v1/fuel-settings/current` | Body `{ fuelPerLap: number \| null, stopFill: number \| null, lapTime?: number \| null }`, litres and seconds; an omitted `lapTime` is left as it is. 400 when a value is not above 0 or is more than the tank; 409 with no session; 503 when PostgreSQL cannot take the write; 200 with the saved DTO. The strategy uses a saved setting at once. |

Stop marks (signed-in users bound to the car's session):

| Route                        | Behaviour                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /api/v1/strategy/stops` | Body `{ sessionKey, carIdx, lap, mark, litres? }`; `mark` is `splash` (needs `litres`), `none`, `fill`, `entered` (the last-stop lap, one per car) or null to remove. 400 for bad values, 404 for a car the caller cannot see or without analysis, 503 when PostgreSQL cannot take it; 200 `{ mark }`, and the next dashboard push reflects it. |

## Race state feed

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
- Each car in `field` has `paceAvg` (seconds, the average of its last clean laps: no pit road, no caution; null before the first) and `paceLaps` (how many, 0–5). Rules: `Docs/Specs/ahead-behind-pace.md`.
- Each car in `field` has `driversSeen` (distinct drivers seen in it; null before the first) and `startPosition` (`{ classPosition, lap }`: the class position when it completed the first race lap the server saw; null outside a race or until then). Both are stored and survive a restart (`Docs/Specs/spotter-insights-views.md`).
- A 40-car field is about 15–25 KB per push, plus about 2 KB of `signals.gaps`.
- `GET /api/v1/race-state` returns the caller's view of the same object, for a one-off read or a polling fallback. Like `/events/recent`, it needs sign-in (401) and answers 404 `{ "message": "No live session" }` to a user with no view. `/strategy`, `/fuel-model` and `/tire-model` are the view's car's data: they answer a view of a car with analysis, and 404 `{ "message": "No telemetry from this car" }` to any other view. A view of an analysed car also gets the full dashboard: that car's telemetry and strategy, with `session.playerCarIdx` naming it.

## Race event feed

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

## Live views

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
