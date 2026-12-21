# Design: per-session rooms and per-viewer live views

**Status:** Implemented 2026-12-17 on `feat/live-views` (results and deviations at the end).
**Scope:** `apps/server` (live viewers, rooms, per-view payloads, camera scoping), `apps/frontend` (socket service, race control).
**Builds on:**

- `Docs/Specs/session-bindings.md`: bindings, `SessionMembership`, `LiveGate`;
- `Docs/Notes/data-explorer.notes.md`: User-Session Binding, item 9 (rooms per session).

**Part of:** User-Session Binding, sub-project 2 of 4. The others:

- 1, bindings (done);
- 3, concurrent sessions;
- 4, overlays that follow their owner's session.

## Intent

Race control shows one car: the live player car, from the one client the server accepts. So it is open only to admins and to members bound to that car. Any other member of the session, such as a rival in the same race, sees "No live session". A refused feed polls every 10 s to find out when that changes.

This design gives every viewer their own **view**: the live session and their own car.

- **The server owns the view.** It puts each socket in rooms named after it, and moves the socket when the user's binding changes, so the browser never polls or resubscribes by hand.
- **Camera control follows the view.** A user commands only the clients in their own car.

## Non-goals

- **Several live sessions at once** (sub-project 3). Rooms are named by session key so that sub-project can publish to them, but there is still one live session.
- **Car data for cars other than the player car.** Only the accepted client's 60 Hz stream has fuel and inputs. Other cars show field data until sub-project 3 runs a context for their own clients.
- **Overlays** (sub-project 4).
- **Watchers** (a binding without a car) and sharing.

## Decisions

- **A member sees their own car.** It comes from field data, with fuel, inputs and strategy shown as unavailable unless it is the player car.
- **Camera control is per car.** A user sees and commands the clients in the car they view: their own and their team-mates'. Admins reach every car through the car picker.
- **Admins** start on the player car and may pick any car in the field. Members have no picker.
- **The server owns each viewer's scope** and moves sockets between rooms (approach A). The browser never names a session or a car, except an admin's pick.

## 1. Scope and `LiveViewers`

### Scope

- **Live schedules come first** (`Docs/Specs/schedule-session-link.md` §3, L7): a user on Live schedules sees the one they picked with `live:schedule`, else their only one, on the schedule's car; otherwise the rule below applies. `live:scope` also lists their Live schedules for race control's picker.

A viewer's scope is `{ sessionKey, carIdx }`, or null:

| Viewer                               | Scope                                                                 |
| ------------------------------------ | --------------------------------------------------------------------- |
| Admin                                | the live session, with the picked car; the player car until they pick |
| Member, car known                    | the live session and their car (from the members hash)                |
| Member, car unknown (stored as `-1`) | the live session, no car (`field`)                                    |
| Anyone else, or no live session      | null                                                                  |

### `LiveViewers` (`src/entities/live-viewers.ts`)

It replaces `LiveGate` and keeps its fail-closed rule. It tracks each signed-in socket subscribed to a live feed (`dashboard`, `race`, `events`, `explorer`), with:

- its user;
- its feeds;
- its scope;
- an admin's pick.

- **`join(user, ws, feed)`** computes the scope and puts the socket in that feed's room. With no scope, the socket is **parked**: it stays registered and gets `system:error:not_bound` once for that feed, but nothing leaves.
- **`reconcile(userId)` / `reconcileAll()`** recompute scopes. A socket whose scope changed:
  - leaves its old rooms and joins the new ones;
  - gets `live:scope`, then a `<feed>:reset` for each of its feeds.
- **`select(user, ws, carIdx)`** (admins only) changes that socket's car. Members get `system:error:forbidden`.
- **`scopeOf(user)`** answers the REST live reads.
- **Closing a socket** removes it from the registry and its rooms.

### What triggers a reconcile

- **`<prefix>:session-members:changed`**, now published on joins as well as removals. A join is published when `HSETNX` adds the user.
- **The pipeline:**
  - a session starting or ending;
  - a change of accepted client, which can change the player car. `TelemetryIngest` reports it.
- **Account changes**, through the existing `onIracingChange` publish.

### The session-change grace

When the session changes (practice to qualifying, a new key), members by iRacing ID rejoin only with their first occupancy record. A socket that loses its scope **only because its session ended** waits up to **5 s** before it is parked. If it is bound to the new session in that time, it moves straight to its new view, with no "No session" flash.

## 2. Views and rooms

A **view** is a session plus a car (`<carIdx>`) or no car (`field`).

### Rooms

| Room                            | Carries                                                                                                                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboard:<sessionKey>:<view>` | `DashboardDTO` for the view                                                                                                                                                         |
| `race:<sessionKey>:<view>`      | `RaceState` for the view                                                                                                                                                            |
| `events:<sessionKey>:<view>`    | race events for the view                                                                                                                                                            |
| `explore:<sessionKey>`          | `explore:changed` (`contracts/explore-api.md`, Live results; it replaced `explorer:<sessionKey>`, `Docs/Specs/live-session-charts.md`); the results it points to are access-checked |

`race` and `events` are per view, not per session: `race.hero` holds the player car's fuel and inputs, and `hero:*` events are about the player car.

### `buildView(view)`

A pure function over in-memory state (`src/utils/live-view.utils.ts`):

|                                          | Player car        | Another car                                               | `field`          |
| ---------------------------------------- | ----------------- | --------------------------------------------------------- | ---------------- |
| `race.hero`                              | as today          | that car's `CarState`, with every car-data field null     | null             |
| `race.field`, `session`, `signals`       | as today          | as today                                                  | as today         |
| `dashboard.telemetry`                    | as today          | position and class position from the field; the rest null | null             |
| `dashboard.strategy`                     | as today          | null                                                      | null             |
| `dashboard.camera`, `connection.clients` | the car's clients | the car's clients                                         | none             |
| events                                   | all               | all but `hero:*`                                          | all but `hero:*` |

The car-data fields of `HeroState` are:

- fuel level and use;
- brake and throttle;
- lateral and longitudinal acceleration;
- speed and gear;
- water and oil temperature;
- incident count;
- lap delta to best and current lap time.

### Publishing

- **The dashboard and race notifiers** stay one throttled tick each. Each tick builds a payload only for the views that have subscribers, once per view.
- **A race event** goes to every `events` room of its session, except the non-player views for `hero:*` events.
- **The `events:subscribe` reply and `events:reset`** filter the Redis ring the same way.
- **A failing view** is logged with its session key and view, and the other views still publish.

### REST live reads

These ask `LiveViewers.scopeOf`. With no scope they answer 404, as today.

- `/dashboard`, `/race-state` and `/events/recent` answer the caller's view.
- `/strategy`, `/fuel-model` and `/tire-model` are the player car's data, so they answer only for a view of the player car.

## 3. Camera control

**The rule:** a socket sees and commands only the clients in the car it views.

**The car's clients.** `SessionMembership.clientsIn(sessionKey, carIdx)` returns the clients whose player car is that car and that are in the live session: accepted, or sharing its real base. A client with no known car, in the menus or not in the live session, is in no car.

- **`camera:set`** uses the socket's view:
  - parked, it answers `not_bound`;
  - a `targetClientId` outside the view's clients gets outcome `invalid` with "Not a client in your car", and nothing is published;
  - `targetClientId` may be left out while exactly one client in the car is connected.
- **The camera panel and `connection.clients`** list only the view's clients.
- **`CameraService.lastCommand`** becomes per client, and a view shows the newest command among its car's clients.
- **`camera:current`** answers for the socket's view, or `not_bound`.

The client's opt-in and refuse-while-driving setting stay as the final guard. The Redis ACL already stops a client from publishing `camera:command`.

## 4. Browser

### `services/socket.ts`

- **`not_bound` parks instead of leaving.** The listener stays subscribed, and the feed's refusal callback shows "No live session for you". The 10 s REST polling and the event feed's re-subscribe loop are deleted.
- **`live:scope`** sets a `scope` signal: `{ sessionKey, carIdx | null, isAdmin } | null`.
- **`<feed>:reset`** is routed like the feed's subscribe reply, so each feed reloads in place.
- **`live:select { carIdx }`** is remembered and sent again after a reconnect resubscribes.

### Race control

- **"Us" is `hero`**, so the spotter, the driver view and battles follow the viewer's car unchanged.
- **Car panels:** fuel, inputs and the stint fuel bar show **"No telemetry from this car"** when `hero` has no fuel and no inputs. The pit plan is hidden while `strategy` is null.
- **The admin car picker**, in the session bar: a select of the field's cars (number and driver), with the player car marked "full telemetry". It sends `live:select`.
- **The header tag** reads `scope`:
  - "No session" while parked;
  - the car number when viewing a car other than the player car.

The camera panel needs no change: it renders the clients and the last command it is given.

## 5. Failures and edge cases

- **Redis down when a socket joins:** the membership lookup fails, so the socket is parked unless the user is an admin.
- **Redis down during a reconcile:** sockets keep their current view, and the failure is logged. The next trigger retries.
- **The viewer's car leaves the race:** the binding stays, and the view shows the car as `out`.
- **Admin rights** come from the user's groups, checked on join and on every reconcile.
- **A member whose car is unknown** gets the `field` view: the session with no car focus.

## 6. Testing

### Server (Mocha, tagged)

- **Unit:**
  - `scopeOf`: member, unknown car, admin default and pick, no live session;
  - `buildView`: the player car, another car and `field`;
  - the `hero:*` filter;
  - `clientsIn`;
  - the grace timer (fake clock).
- **Orchestration (`LiveViewers`, stubbed):**
  - join, park and a pushed join;
  - moving rooms, with `live:scope` and the resets;
  - `select`, and members refused;
  - closing a socket;
  - a Redis failure keeping the view;
  - the notifiers building once per view, only for views with subscribers.
- **External orchestration:** the membership hash publishing on a join, and not on an existing member.
- **Camera:**
  - a target outside the car gets `invalid`, and nothing is published;
  - a target inside is forwarded;
  - the target is optional with one client in the car;
  - `lastCommand` is per client.
- **REST:** each live read for the player car's view, another car's view, and no scope.

### Frontend (Vitest)

- parking without leaving;
- the `scope` signal and `<feed>:reset`;
- `live:select` sent again on reconnect;
- the "No telemetry from this car" panels;
- the picker shown only to admins.

### End to end

The stub provider, the real server and a throwaway Redis, with the simulator streaming as Jane's registered client:

1. John links the iRacing ID of a rival car in the simulated field (`--player-id` + 100). His race control shows that car without telemetry, and he never polls.
2. Jane sees her car with full telemetry.
3. The admin's picker switches cars.
4. John's `camera:set` to Jane's client gets `invalid`, and his camera panel lists no clients.
5. When the session changes, every viewer follows it with no "No session" flash.
6. John unlinks, and his race control parks at once.

### Gates

- the server's typecheck and tests;
- the frontend's typecheck and tests;
- the root lint.

## 7. Rollout

Branch `feat/live-views`, one green commit per step:

1. **Server:**
   - `LiveViewers` replacing `LiveGate`;
   - scopes and the grace;
   - membership publishing joins;
   - `buildView` and per-view rooms for `dashboard`, `race`, `events` and `explorer`;
   - the REST reads.
2. **Camera:** `clientsIn`, `camera:set` and `camera:current` scoping, `lastCommand` per client.
3. **Browser:** the socket service, race control's panels and picker, the header tag.
4. **Docs:**
   - `contracts/browser-feed.md`: views, rooms, `live:scope`, `live:select`, `<feed>:reset`, parking;
   - `contracts/camera.md`: the per-car rule and the outcome;
   - `session-bindings.md`: its polling deviation marked as replaced;
   - AGENTS.md;
   - this spec's results.

## Results

### End to end

The real server (`src/server.ts`) ran with:

- a temporary config;
- a disposable database, migrated by the migration gate and then dropped;
- a throwaway Redis;
- the stub OIDC provider (web and desktop issuers);
- `auth.adminGroup: admins`.

Vite dev was proxied to it, and headless Chrome used one browser context per user. The simulator streamed sub-session 501 as Jane's registered client, with `scripts/fake-camera-client.mjs` as the same client's camera side.

| Step                                                                | Result                                                                                                                                                                                                                       |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jane's race control                                                 | full telemetry for car #7 (fuel, inputs, stint); no picker                                                                                                                                                                   |
| John, bound to nothing                                              | parked: "No live session for you", tag "No session"                                                                                                                                                                          |
| John accepts iRacing account 1100 (Rival 1, car #11) in another tab | his open race control moved to car #11 within 2.5 s, with no reload or poll. "No telemetry from this car" in place of fuel, inputs and the stint bar, and the tag `Car #11`. `/race-state` answered 200 and `/strategy` 404. |
| The admin                                                           | picker listing the field, `#7 Sim Driver · full telemetry` selected. Picking car 1 showed it without telemetry; picking car 0 restored it.                                                                                   |
| John's `camera:set` to Jane's client                                | `invalid` with "Not a client in your car"; nothing published; his panel listed no clients                                                                                                                                    |
| Jane's `camera:set` to her client                                   | `applied`; her panel listed it                                                                                                                                                                                               |
| The session changes (sim 501 stopped, sim 502 started)              | Jane's tags, sampled every 100 ms for 12 s, never read "No session", and her dashboard reached `502:0`. John followed to the new session with car #11.                                                                       |
| John unlinks                                                        | his race control parked at once                                                                                                                                                                                              |

There were no page errors.

### Tests

- **Server:** 2760 passing.
  - `live-view.utils` (views, rooms, `raceView`, `dashboardView`, `eventVisible`);
  - `LiveViewers`: join, park, pushed joins and removals, the grace, Redis failures, `select`, close, `activeViews`;
  - the feed handler factory and `live:select`;
  - the setup's snapshots, REST guard and wiring;
  - the per-view feeds;
  - membership publishing joins, and `clientsIn`;
  - the ingest and pipeline hooks;
  - camera scoping and per-client last commands.
- **Frontend:** 1130 passing.
  - the socket's scope, resets and remembered pick;
  - parked feeds that stay subscribed without polling;
  - the no-telemetry panels;
  - the car picker;
  - the car tag.

## Deviations

- **One feed handler.** The four live feed handlers (`events/dashboard.ts`, `race.ts`, `race-events.ts`, `explorer.ts`) became one factory, `events/live.ts`, which also holds `live:select`.
- **`live:scope` on the first feed too.** A socket is sent its scope when it subscribes to its first live feed, not only on a change, so the browser knows it is an admin and which car it shows from the start.
- **A remembered pick waits for the server.** After a reconnect, the socket sends its pick again with the first subscribe reply, once the server knows the socket.
- **Camera: refusals and last commands.**
  - A parked socket's `camera:set` is answered as `invalid` with "No live session for you", not `not_bound`: the browser's request resolves only on `camera:set:reply`.
  - A request that never reached a client of the caller's car (refused, or naming no client) is kept off every panel and pushes nothing.
- **The pick goes in the sub-header.** The admin car picker is in race control's sub-header, next to the Driver/Spotter buttons, because the session bar renders only in the spotter view.
- **The pit plan says why.** For a car without telemetry it shows "No pit plan: no telemetry from this car." rather than being hidden.
- **Stint and dashboard keep field data.**
  - The stint plate keeps the stint time and lap times, and replaces only the progress bar.
  - Another car's dashboard view also keeps its lap progress and pit road.
- **The header's "Client" status is per car.** `connection.clients` lists the viewed car's clients, so a viewer of a car with no client of its own sees "Client" off (4/5).
- **The explorer feed is parked too.** `explorer:subscribe` was open to any signed-in user; it now parks a user with no view, like the other feeds.
