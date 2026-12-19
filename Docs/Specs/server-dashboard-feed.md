# Design: the dashboard feed on the server

**Status:** Implemented 2026-12-13 on `feat/dashboard-feed`.
**Origin:** the "WebSocket channels" and "Live dashboard feed" rows of `Docs/plans/server-backend-feature-gap.md`.
**Scope:** `apps/server` only, with no UI. This design also changes how sockets are identified, and makes logout close a user's sockets.
**Contract:** `Docs/Specs/contracts/browser-feed.md`. `DashboardDTO` is in `packages/types/src/dashboard.ts` and is used unchanged.

## Intent

The hub's race-control page reads a `DashboardDTO` snapshot through a hono-preact live loader:

- the pipeline signals a channel on every change;
- live and session telemetry are coalesced to at most one push every 200 ms;
- other changes push at once;
- a 1 s heartbeat keeps the freshness values moving;
- the snapshot is rebuilt from in-memory state on each push.

The server already holds every input:

- the telemetry store, race state, strategy, persistence stats, camera presence and Redis readiness;
- `createChangeNotifier`, a faithful port of the hub's notifier;
- `app.pipeline.onChange`;
- a WebSocket server with event routers.

What it lacks is a way for a client to subscribe to a feed, the snapshot builder, and the wiring between them.

Two changes to the socket layer come with this work:

- **Sockets are identified by the user's `sub`**, not by a random id, so one user's tabs share an entry.
- **Logging out closes all of that user's sockets**, so a subscription cannot outlive the session.

## Socket identity

Today `WsServer.connect` (`apps/server/src/entities/websocket-server.ts`) adds each socket to its room (a `WebsocketGroup`) under a fresh `randomUUID()`. It resolves the user lazily, on the first event that calls `req.user()`.

New behaviour:

1. **On connection,** `WsServer` registers the message handler at once, so no event is lost, and starts the user lookup immediately. The lookup is the same memoized promise as before, so `req.user()` keeps returning it.
2. **When the lookup resolves,** the socket joins the room:
   - under `user.sub` when there is a user;
   - otherwise under `anon:<randomUUID()>`.

   A user's sockets share one entry, since `WebsocketGroup` already holds a set of sockets per id.

3. **A socket that is no longer open** when its lookup resolves is not added, so a closed socket cannot linger in the room.

A failed lookup is logged and treated as anonymous, as today.

## Logout closes the user's sockets

**`WebsocketGroup.close(id, code, reason)`** calls `ws.close(code, reason)` on every socket under `id`. Each socket then leaves the group through its existing close handler. An unknown id does nothing.

**`WsServer.disconnectUser(sub)`** calls `this.room.close(sub, 4001, 'Logged out')`. A proper close with a code, rather than `terminate()`, lets the browser tell signing out (4001) from a dropped network (1006), and not reconnect. A client that ignores the close handshake is terminated by the room's heartbeat within one interval.

**`app.wss`:** `createApp` attaches the `WsServer` it creates as `app.wss`, typed in `src/types/express.ts`.

**`/logout`** (`src/handlers/auth.ts`) identifies the user before ending the session:

1. Run the cookie strategy (`passport.authenticate(COOKIE_STRATEGY_NAME, { session: false }, callback)`) with a callback that never fails the request. The global refresh middleware has already renewed an expired access token by this point.
2. `await endSession(req, res)`, unchanged.
3. If the strategy yielded a user, `req.app.wss.disconnectUser(user.sub)`; otherwise log at debug that no user could be identified.
4. Redirect, unchanged.

With auth unconfigured, there is no cookie strategy and no user. Step 1 is then skipped, and logout behaves as today.

## Channels

**`ChannelHub`** is a new file, `src/entities/channel-hub.ts`, attached as `app.channels`:

| Method                     | Behaviour                                                                                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subscribe(channel, ws)`   | Adds the socket to the channel's set. A second subscribe of the same socket is a no-op. On the socket's first subscription to any channel, registers `ws.once('close')`, which removes the socket from every channel. |
| `unsubscribe(channel, ws)` | Removes the socket. A channel with no sockets left is deleted.                                                                                                                                                        |
| `publish(channel, event)`  | Encodes the `WebsocketEvent` once (`WebSocketEventMessageSchema.encode`) and sends it to each subscriber whose `readyState` is `OPEN`.                                                                                |
| `subscriberCount(channel)` | Returns the number of sockets in the channel.                                                                                                                                                                         |

The class is not built on `WebsocketGroup`. That class carries the room's heartbeat and liveness state, groups sockets by member id, and has no unsubscribe; channel membership only needs a set of sockets that empties itself on close.

## Dashboard events

These live in `src/events/dashboard.ts`, created by `createDashboardEvents(app)` and registered as `dashboard` in `src/events/index.ts`:

| Event                   | Direction       | Behaviour                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dashboard:subscribe`   | client → server | Calls `await req.user()`. Without a user, replies `{ type: 'system:error:unauthorized', message: 'Sign in to see the dashboard' }` and does not subscribe. Otherwise subscribes this socket to `dashboard`, and replies `dashboard:subscribe:reply` with `{ details: currentDashboard(app) }`, so the client needs no separate first load. |
| `dashboard:unsubscribe` | client → server | Unsubscribes this socket. No reply.                                                                                                                                                                                                                                                                                                        |
| `dashboard:update`      | server → client | `{ type: 'dashboard:update', details: <DashboardDTO> }`, sent to subscribers only.                                                                                                                                                                                                                                                         |

The user is checked once, at subscribe. A socket cannot refresh its token, because an upgrade cannot set cookies, so a subscription outlives the access token until the socket closes. Logout closes it (see above). With auth unconfigured, nobody can subscribe, the same as `camera:set` today.

## The snapshot

**`buildDashboard(inputs): DashboardDTO`** goes in `src/utils/dashboard.utils.ts`. It is a faithful port of `apps/hub-server/src/dashboard/build-dto.ts`, including `cameraPanel` and the per-client availability rules.

Its inputs:

| Input         | Source                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------- |
| `now`         | The current time                                                                              |
| `telemetry`   | `app.telemetry`. The server's `TelemetryStore` has the hub's field names, `clients` included. |
| `race`        | `app.race.getSnapshot()`                                                                      |
| `strategy`    | `app.pipeline.strategy.snapshot(now)`                                                         |
| `presences`   | `app.camera.getPresences()`                                                                   |
| `lastCommand` | `app.camera.getLastCommand()`                                                                 |
| `redisReady`  | `app.redis.ready()`                                                                           |
| `persistence` | `app.persistence.stats()`                                                                     |

Changes from the hub:

- the stale threshold is `LIVE_STALE_MS` (from `telemetry-store.ts`) instead of the hub's own `STALE_AFTER_MS`, which has the same value of 2,000 ms;
- user-facing reasons that say "Hub" say "Server", for example `'Server is not connected to Redis'`.

**`currentDashboard(app, now = Date.now())`** goes in `src/dashboard.ts`. It collects the inputs from `app` and calls the builder. It uses in-memory state only, and never touches PostgreSQL or Redis.

## Publishing

**`setupDashboard(app)`**, in `src/dashboard.ts`, attaches `app.dashboard = { notify, stop }`, built on `createChangeNotifier(fire)` with its defaults (200 ms minimum interval, 1 s heartbeat):

- **The publish.** `fire` returns at once when `app.channels.subscriberCount('dashboard')` is 0. Otherwise it builds `currentDashboard(app)` once and calls `app.channels.publish('dashboard', { type: 'dashboard:update', details: snapshot })`.
- **Pipeline changes.** `app.pipeline.onChange((reason) => app.dashboard.notify(reason))`.
- **Camera changes.** `setupCamera` gives `CameraService` the callback `onChange: () => app.dashboard.notify('camera')`. A presence change or a command outcome therefore pushes at once, as in the hub.
- **Shutdown.** `app.stop()` calls `app.dashboard.stop()` before closing the sockets.

**Wiring order in `createApp`:** WebSockets, then `app.wss` and `app.channels`, then `setupDashboard(app)`, then `setupCamera(app, wss)`, then the events router.

## `GET /api/v1/dashboard`

This handler goes in `src/handlers/dashboard.ts`, mounted on the v1 router. It returns `currentDashboard(req.app)` as JSON, behind `requireUser`.

**`requireUser`**, in `src/middleware/auth.ts`, replies 401 `{ message: 'Sign in required' }` when auth is not configured. Otherwise it delegates to `passport.authenticate(COOKIE_STRATEGY_NAME, { session: false })`, which replies 401 itself when there is no valid session. Using `passport.authenticate` directly would fail with "unknown strategy" (a 500) while auth is unconfigured.

`auth-strategies.ts` needs a small exported check, `isAuthConfigured()`, that reads its module-level `activeAuth`.

## `camera:status` is removed

The dashboard snapshot's camera panel is a superset of `camera:status`, which carries presences and the last command. So:

- `setupCamera` stops broadcasting `camera:status`;
- `cameraStatus()` in `src/events/camera.ts` stays, because `camera:current` still uses it to answer a single socket;
- `camera:set` and `camera:current` are unchanged.

## Tests

Developer-testing rules apply: fake sockets and stubs, no real network, one scenario per `it`, tagged with `TestTypes`.

| Unit                                      | Scenarios                                                                                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ChannelHub`                              | Publishes only to that channel's subscribers. Skips sockets that are not open. Encodes once per publish. A closed socket leaves every channel. `unsubscribe` removes the socket. A second subscribe is harmless. `subscriberCount` counts the sockets.                                           |
| `WebsocketGroup.close`                    | Closes every socket under the id with the code and reason. An unknown id does nothing.                                                                                                                                                                                                           |
| `WsServer`                                | A socket joins the room under its user's `sub` once the lookup resolves. Without a user it joins under `anon:<uuid>`. A socket closed before its lookup resolves is not added. `disconnectUser` closes only that user's sockets, with code 4001. `req.user()` still returns the memoized lookup. |
| `/logout`                                 | With an identified user, ends the session and then disconnects that `sub`. With none, redirects as today and disconnects nothing.                                                                                                                                                                |
| `dashboard` events                        | `subscribe` without a user replies `system:error:unauthorized` and does not subscribe. With a user, it subscribes and replies with the snapshot. `unsubscribe` removes the socket.                                                                                                               |
| `buildDashboard`                          | The hub's `tests/unit/dashboard/dashboard.test.ts`, ported, with "Server" in the reasons.                                                                                                                                                                                                        |
| Feed (`setupDashboard`)                   | Builds nothing while nobody is subscribed. With a subscriber, publishes `dashboard:update`. A pipeline change notifies; a camera change notifies. Live changes are throttled to 200 ms. `stop` ends the heartbeat.                                                                               |
| `requireUser` and `GET /api/v1/dashboard` | 401 with auth unconfigured. 401 without a session. 200 with the snapshot for a signed-in user, using a stubbed strategy.                                                                                                                                                                         |

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`. The parity script is unaffected.

## Docs

- **`Docs/Specs/contracts/browser-feed.md`:** add a "Server transport (`apps/server`)" section covering the three events, `GET /api/v1/dashboard`, the signed-in requirement, the 4001 close on logout, and the removal of `camera:status`. The hub section stays until the hub is retired.
- **`apps/server/AGENTS.md`:**
  - in "WebSockets", document sockets keyed by `sub`, `ChannelHub` and subscribing, logout closing a user's sockets, the dashboard events and `requireUser`;
  - in "Redis", drop the `camera:status` sentence.
- **`Docs/plans/server-redis-parity.md`:** a one-line note that the dashboard feed replaced `camera:status`.
- **`Docs/plans/server-backend-feature-gap.md`:** fill the spec column with this file for the "WebSocket channels" and "Live dashboard feed" rows, and tick both when done.

## Delivery

Branch `feat/dashboard-feed` from `replace-hono-preact`, with three commits, each passing the gates:

1. Socket identity by `sub`, and logout closing a user's sockets.
2. `ChannelHub`, the dashboard builder and feed, `GET /api/v1/dashboard` with `requireUser`, and the removal of `camera:status`.
3. The docs.
