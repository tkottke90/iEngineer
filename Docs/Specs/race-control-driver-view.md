# Design: Race Control foundation and the Driver view

**Status:** Implemented 2026-12-14 on `feat/race-control-driver-view`.
**Scope:** `apps/server` (a `race` WebSocket channel, WebSocket cleanup) and `apps/frontend` (a WebSocket client, the Race Control page, the Driver view).
**Builds on:** `Docs/Specs/frontend-home-layout.md` (shell, theme, services and models). Contract: `Docs/Specs/contracts/browser-feed.md`, which this change extends.

## Intent

Race Control has two views: **Driver**, for live, in-the-moment information read at a glance while driving, and **Spotter**, for race-level information, opponents and planning. A user can opt in to have the page switch to Driver when they get in the car and back to Spotter when they get out.

Race Control is delivered in four specs. This one covers:

1. the foundation: the page, the view switch, the Auto opt-in, and live data over WebSocket;
2. the Driver view.

Later specs: the Spotter view; a Camera drawer for switching the game camera from this page (built on the Spotter view only: `Docs/Specs/race-control-camera-drawer.md`).

## Non-goals

- Spotter view content. Its tab shows a placeholder.
- The Camera drawer. The WebSocket client built here is what it will use.
- Server-side user preferences. The Auto opt-in lives in the browser until a Preferences page exists.
- Raw 60 Hz telemetry in the browser. Inputs update at the feeds' 5 per second.
- A target stint length. Stint time is shown elapsed only.

## 1. Server

### The `race` channel

A third channel beside `dashboard` and `explorer`, built the same way as `dashboard`.

| Event              | Direction       | Behaviour                                                                                                                                                                                                                                                                                                              |
| ------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `race:subscribe`   | client → server | Calls `await req.user()`. Without a user, replies `{ type: 'system:error:unauthorized', message: 'Sign in to see the race' }` and does not subscribe. Otherwise subscribes the socket to `race` and replies `race:subscribe:reply` with `{ details: race.getSnapshot() }`, so the client needs no separate first load. |
| `race:unsubscribe` | client → server | Leaves the channel.                                                                                                                                                                                                                                                                                                    |
| `race:update`      | server → client | `{ type: 'race:update', details: <RaceState> }`, to subscribers only.                                                                                                                                                                                                                                                  |

- `src/events/race.ts` holds the router; `src/events/index.ts` mounts it under `race`.
- `src/race.ts` holds `setupRace(app)`: a change notifier (`createChangeNotifier`) on `app.pipeline.onChange` that publishes `race:update`. Live and session telemetry coalesce to one push per 200 ms, boundary changes push at once, and a 1 s heartbeat pushes when nothing else has. It returns early when `app.channels.subscriberCount('race')` is 0.
- `RaceState` (`packages/types/src/race-state.ts`) is the payload as is; it is what `GET /api/v1/race-state` returns.
- A 40-car field is roughly 15–25 KB per push, about 100 KB/s per subscribed browser. Fine on the LAN the hub runs on.

`Docs/Specs/contracts/browser-feed.md` gains a `race` section with the table above.

### WebSocket cleanup

`ChannelHub` (sockets by channel) and `WebsocketGroup` (sockets by user, for keep-alive and logout) do different jobs but duplicate the same bookkeeping, and some of `WebsocketGroup` is unused.

- Delete `WebsocketGroup.send`, `WebsocketGroup.remove`, `WebsocketGroup.broadcast` and `WsServer.broadcast` (its only caller). Nothing calls them; `send` was also the one path that encoded with `JSON.stringify` instead of `WebSocketEventMessageSchema`. `isInGroup` stays: the group's tests observe membership through it.
- Extract `SocketSet` (`src/entities/socket-set.ts`): adds a socket and drops it when it closes, sends an already-encoded message to the open ones, reports its size, and tells its owner when it empties. `ChannelHub` keeps a `SocketSet` per channel; `WebsocketGroup` keeps one per user id.
- Behaviour does not change. The existing `ChannelHub`, `WebsocketGroup` and `WsServer` tests pass unchanged, apart from removing tests of the deleted methods.

## 2. The WebSocket client

### `services/socket.ts`

One shared connection, `SocketClient`.

- Connects to `/ws` on the page's origin when the first channel is subscribed. The Vite dev proxy gains `'/ws': { target: API_URL, ws: true }`; the session cookie rides the upgrade.
- `subscribe(channel, listener)` returns an unsubscribe. Subscriptions are counted per channel: the first sends `<channel>:subscribe`, the last to leave sends `<channel>:unsubscribe`, and the socket closes when no channel remains. The listener receives `details` from `<channel>:subscribe:reply` and `<channel>:update`.
- After a drop it reconnects with backoff (1 s, 2 s, 4 s, up to 15 s) and re-subscribes every active channel.
- Close code `4001` (the server's logout) and a `system:error:unauthorized` reply send the browser to sign in, the same rule as `apiFetch` (`services/api.ts`): no redirect after `?login=failed`. It does not reconnect after either.
- Exposes its status, `connecting` / `open` / `closed`, and a way to observe it.
- A message that is not JSON or has no string `type` is dropped.

### `LiveState<T>`

`models/dashboard.model.ts` becomes `models/live-state.model.ts`: `DashboardState` generalises to `LiveState<T>` (snapshot, `loading` / `ready` / `error`, error, `receivedAt`; `update`, `fail`, `reset`, `subscribe`), with the value in `data` (was `dashboard`). `DashboardSnapshot` is `LiveSnapshot<DashboardDTO>`. `connectionState` and the existing components keep working.

### Feeds in `services/race-control.service.ts`

| Hook                        | Socket channel | Fallback poll                 |
| --------------------------- | -------------- | ----------------------------- |
| `useDashboard()` (existing) | `dashboard`    | `GET /api/v1/dashboard`, 1 s  |
| `useRaceState()` (new)      | `race`         | `GET /api/v1/race-state`, 1 s |

- Each feed listens to its channel while anything uses it. While the socket is not `open`, the existing poller runs; when the socket opens, the poll stops.
- Both channels send at least once a second (heartbeat). If a feed hears nothing for 3 s while the socket reports `open`, its state goes to `error`, so a silent socket cannot look live.
- Home and the header now update about 5 times a second with no change of their own.

## 3. The Race Control page

`/race-control` renders `RaceControl` (`src/routes/race-control/`) in place of the not-found stub.

### Sub-header

- **View switch:** Driver and Spotter as two key-styled buttons (`aria-pressed`, the current one lime). The view is in the URL, `?view=driver|spotter`, so it survives a reload and can be linked. Default: Driver.
- **Auto:** a `theme-input type="checkbox"` labelled "Auto". Remembered in this browser (`localStorage` key `iengineer.race-control.auto`, read and written in try/catch; off when storage is unavailable). Disabled, with the note "Needs your iRacing ID", when the signed-in user has no `iracingId`.
- **Right:** the same Live / Stale / Offline tag as Home (`connectionState`, `liveState`).

### In the car

The user is in the car when any car in `race.field` has `driverId === user.iracingId` and `trackSurface !== -1` (iRacing's "not in world"; the pit stall counts as in the car). Reading the field rather than the player car works whichever rig publishes: in a team race, a teammate's client may be the publisher while the user drives. With no `iracingId`, the user is never in the car.

### Auto rules

`models/race-control-view.model.ts`, `RaceControlView`: holds `view`, `auto` and the last known in-car state.

- `observe(inCar)`: with Auto on, when the in-car state changes (including the first time it is known after load), in → Driver, out → Spotter.
- `choose(view)`: a manual pick; it sticks until the in-car state next changes.
- Turning Auto on applies the current in-car state at once. With Auto off, `observe` only records the state.

The page writes the view to the URL with `replace`, so automatic switches do not fill the history.

### Spotter tab

The Spotter view: `Docs/Specs/race-control-spotter-view.md`.

## 4. The Driver view

Layout: four large readouts (the hero row), then a detail row. Below `md` the hero row wraps two by two and the detail row stacks.

### Hero row

| Readout  | Large value                                                                                          | Small line                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Position | `P3`, `hero.position`                                                                                | `Class P2`, `hero.classPosition`                                                                                 |
| Delta    | `−0.31`, `hero.lapDeltaToBest` with sign: lime when below −0.05, red when above +0.05, plain between | `Lap 21` (`hero.lapCompleted + 1`)                                                                               |
| Fuel     | `42.1`, `strategy.fuel.level`                                                                        | `L · 2.31/lap`, `strategy.fuel.perLapAverage`                                                                    |
| Pit in   | whole laps of `strategy.fuel.lapsOfFuel`                                                             | `laps`. Shows **FINISH** in lime when `strategy.pit.recommendation.canFinishWithoutStop`; red at 2 laps or fewer |

The large values use a new `.ht-readout` class (lime, 700, about 4rem on a tablet, scaling down on phones): `theme-counter` has a fixed size.

### Detail row

- **Gaps:** the cars directly ahead and behind in the user's class: `classPosition` ± 1 within `hero.carClassId`. Each shows car number, short name and gap. The gap is `|car.gapToLeader − hero.gapToLeader|` in seconds to one decimal, marked ▲ for the car ahead and ▼ for the car behind (`gapToLeader` is iRacing's `CarIdxF2Time`; `src/entities/gap-model.ts` uses the same difference). It reads "lapped" instead when that model would call the pair lapped: the trailing car's `gapToLeader` is negative, or the gap exceeds `LAPPED_FRACTION` (0.8) of the trailing car's last lap time (its best lap when it has no last lap). A side with no car is left out.
- **Inputs:** throttle and brake as vertical bars (lime and red, 0–1), gear large (`R` for −1, `N` for 0), speed in km/h (`hero.speed` is m/s).
- **Laps and stint:** last and best lap (`hero.lastLapTime`, `hero.bestLapTime`). A stint bar: `hero.lapsSinceLastPit` of `lapsSinceLastPit + strategy.fuel.lapsOfFuel` ("Stint 2 · 19 / ~37", `hero.stintNo`). Time in the car since `hero.stintStartedAt` ("38:12"), ticking each second.

### Sources

Inputs, position, gaps and stint come from `race` (`hero`, `field`); fuel, laps and the pit recommendation from `dashboard.strategy`.

### States

- Unknown is `—`, never 0 (`Docs/Specs/unknown-is-null.md`).
- No player car (`race.hero` null: spectating or no session): one plate, "No car to show. Waiting for a racing client to publish telemetry."
- Stale or offline: readouts dim, as on Home's player-car plate; the sub-header tag says why.

## 5. Files

Server:

```
src/race.ts                    setupRace: the notifier and publish
src/events/race.ts             race:subscribe / race:unsubscribe
src/events/index.ts            mounts race
src/entities/socket-set.ts     shared socket bookkeeping
src/entities/channel-hub.ts    uses SocketSet
src/entities/websocket-group.ts  uses SocketSet; unused methods removed
src/entities/websocket-server.ts broadcast removed
```

Frontend:

```
vite.config.ts                         /ws proxy
src/services/socket.ts                 SocketClient
src/services/race-control.service.ts   socket-fed useDashboard, new useRaceState
src/models/live-state.model.ts         LiveState<T> (was dashboard.model.ts)
src/models/race-control-view.model.ts  RaceControlView, in-car detection
src/routes/race-control/race-control.tsx  page, sub-header
src/routes/race-control/driver-view.tsx   hero row and detail row
src/routes/race-control/driver-view.utils.ts  neighbours, gaps, delta tone, pit-in, gear, km/h
src/index.css                          .ht-readout
src/app.tsx                            /race-control route
```

## 6. Testing

Server (Mocha):

- `race` events: no user is refused; the reply carries the snapshot; unsubscribe leaves.
- `setupRace`: pushes to subscribers only; builds nothing with none; coalesces telemetry to 200 ms; pushes boundary changes at once; heartbeats when quiet.
- `SocketSet`: drops on close, skips closed sockets, reports size and emptiness.
- Existing `ChannelHub`, `WebsocketGroup` and `WsServer` tests still pass.

Frontend (Vitest):

- `SocketClient` with a fake WebSocket: connects on first subscribe; counts per channel; routes reply and updates; unsubscribes and closes when the last leaves; reconnects with backoff and re-subscribes; `4001` and `unauthorized` send to sign in, not after `?login=failed`.
- `LiveState`: the existing `DashboardState` tests, moved.
- `theme-elements.test.tsx`: `theme-input`'s `checked` arrives as a property and a click fires `change`. jsdom's `ElementInternals` has no form API, which the theme's form controls call; `src/test-setup.ts` gives tests no-ops.
- Feeds: the poll runs only while the socket is not open; the 3 s watchdog marks a silent feed `error`.
- `RaceControlView`: every rule in section 3.
- In-car detection: matching `driverId`; not-in-world; no `iracingId`.
- Driver view helpers: neighbours and gaps (leader, last, lapped); delta tone thresholds; pit-in (FINISH, low fuel); gear labels; m/s to km/h.
- `DriverView`: hero values, `—` for unknown, the no-car state, stale dimming.

By eye, against a running server and the session simulator (`npm run sim`), at 375, 1024 and 1440 px: inputs move smoothly; `?view=` follows the switch; Auto follows getting in and out; the hero numbers read at arm's length.

Gates: the frontend's typecheck, test and build; the server's tests; the root lint.
