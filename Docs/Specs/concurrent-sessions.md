# Design: concurrent sessions

**Status:** Approved 2026-12-17, not yet implemented.
**Scope:** `apps/server` (session contexts, the router, the registry, membership across sessions, every live consumer, overlays). The frontend needs no change.
**Builds on:**
- `Docs/Specs/session-bindings.md`: bindings and `SessionMembership`;
- `Docs/Specs/live-views.md`: views, rooms and `LiveViewers`;
- `Docs/Notes/data-explorer.notes.md`: User-Session Binding, "The per-session context";
- `Docs/Specs/multi-client-telemetry.md`: the earlier proposal. Its global "focus" session is replaced by per-user views.

**Part of:** User-Session Binding, sub-project 3a. It folds in sub-project 4 (overlays follow their owner's session). Next is 3b: per-car analysis for every client in one session.

## Intent

The server analyses one live session at a time: the first client to send drives it, and every other client is only recorded. So two users racing at once in different sessions cannot both use the app.

This design gives each live session its own **analysis context**. Jane at Spa and John at Daytona are both live, and each sees their own session in race control, the explorer and their overlays.

## Non-goals

- **Several clients driving the analysis of one session** (3b). Within a session, the first client still drives it. Other clients in the same session, such as rivals or team-mates, are recorded, and their cars show field data, as today.
- **The `telemetry_samples` key change.** Separate sessions have different keys, so samples cannot collide. 3b needs it.
- **Worker threads.** Contexts stay on the main thread (the notes' decision); this design measures instead.
- **Watching someone else's live session.** Admins see only their own live session, like members; every session stays open to them in history and the explorer.

## Decisions

- **One context per live session base.** The base is the sub-session id, else `s<session_id>`, else an offline `local-<clientId>-<ts>`. Inside a context, the tracker moves through `SessionNum` keys (practice to qualifying to race), as the pipeline does today.
- **The first client drives each context.** It is the existing rule (a hand-over after 5 s of silence), now per context.
- **A configurable cap:** `pipeline.maxLiveSessions`, default 100.
- **One live session per user.** A user bound to more than one live session sees the oldest, until it ends.
- **Admins see their own live session only.** Within it they may pick any car.
- **Overlays follow their owner's live session**, or show sample data. This is sub-project 4, folded in.
- **Approach A:** a `SessionContext` object per session, a `SessionRouter` and an `app.sessions` registry. Rejected: keying every singleton by session (B), and a worker per session (C).

## 1. `SessionContext` and `SessionRouter`

### `SessionContext` (`src/entities/session-context.ts`)

It holds one session's state:
- its own `TelemetryStore`, `RaceState` and analysis (`SessionTracker`, `CarTracker`, the processors, `StrategyEngine` and the fuel, tire and gap engines);
- its driving client;
- its change listeners, which the notifiers use.

**In:** decoded frames and events. **Out:** state snapshots, race events (through the shared `RaceEventPublisher`, already keyed by session), persistence records and checkpoints. A context touches no globals and no other context.

### `SessionRouter` (`src/entities/session-router.ts`)

It replaces `TelemetryIngest`'s one accepted client. The stream consumer hands it every entry.

- **Decoding and recording.** It decodes each entry once and records the per-client frame, as today.
- **Session events.** A client's active session event finds the context for its base, or opens one. Within the context, today's rule picks the driving client: the first client to send, replaced after 5 s of silence. Every other client in the base is recorded only.
- **Frames and connection events** go to the client's current context. A client with no context (no session event yet, or over the cap) is recorded only.
- **The end of a session.** When the driving client ends its session (an inactive event, a disconnect, or a base change), the tracker ends it as now. Once the transition is out, the context closes and the registry drops it.
- **Offline sessions.** The offline base gains the client id (`local-<clientId>-<ts>`), so two offline clients never share a session. Old `local-<ts>` keys stay as they are.

### The cap

A session beyond `pipeline.maxLiveSessions` is recorded per client but not analysed, and logged once. It opens on that client's next session event after a slot frees. Session events come with every session-info update and at every reconnect.

### Isolation and measurement

- **Failures stay in their context.** Each context's handlers are wrapped. A failure is logged with the session key and never reaches another context.
- **Quarantine.** After 50 failures in a row, the context is quarantined: closed and logged. Its client opens a new one with its next session event.
- **Measurement.** `perf_hooks.monitorEventLoopDelay()` and each context's handler time go into a log line every minute and into `/healthz`, to tune the cap.

### Persistence

The sampler samples every live context. `persistence.start` takes the registry instead of one store. Records already carry their session key.

## 2. The registry, membership and each user's live session

### `app.sessions` (`SessionRegistry`)

- `get(sessionKey)`: the context whose current key it is.
- `list()`: live contexts, oldest first.
- `ofClient(clientId)`: the context a client is in.
- `onOpened(listener)` and `onClosed(listener)`.

`app.telemetry`, `app.race` and `app.pipeline` are removed. Every reader goes through a context.

### `SessionMembership` across sessions

The members hash `<prefix>:session-members:<sessionKey>` is already per session.

- **The live input** is the list of live sessions, not one.
- **State per session.** Occupants are tracked per session. A client is in a session when it drives it, or shares its real base.
- **Hooks carry the session.** `onSessionStarted`, `onSessionEnded` and `onOccupancy` take the session key of the context that called them.
- **`clientsIn(sessionKey, carIdx)`** gains the session.
- **`liveViewOf(userId)`** answers `{ sessionKey, carIdx }`: the user's car in the **oldest** live session whose hash has them, else null. That is "the first stays until it ends". When it ends, the user moves to the next. A car of `-1` is answered as `carIdx: null`.

### `LiveViewers`

- **A member's view** is `liveViewOf(user)`: their session and car, or `field` when the car is unknown.
- **An admin's view** is their own live session, the same as a member's. An admin not bound to a live session is parked. Within their session they may `live:select` any car. They start on their own car, or on the player car when their car is unknown.
- **Triggers.** Besides membership changes and the accepted-client change (now per context), a context opening or closing reconciles the users bound to it. The 5 s session grace still applies.

### The frontend

It needs no change. Rooms carry the session key, `live:scope` names the session, and the admin picker lists the cars of the viewed session.

## 3. Consumers read the view's context

| Consumer | Change |
| --- | --- |
| Dashboard, race and events feeds | `activeViews(feed)` already spans sessions. Each view is built from `app.sessions.get(view.sessionKey)`: its store, race state, strategy and player car. A race event goes to the rooms of its own session. |
| REST live reads | Use the caller's view's context. `/strategy`, `/fuel-model` and `/tire-model` stay player-car only. |
| Camera | `camera:set` validates against the view's context: its camera groups and drivers. The allowed clients are `clientsIn(view.sessionKey, view.carIdx)`. |
| Explorer | One live cache per live session. It is rebuilt only while the session has subscribers in `explorer:<sessionKey>`, and dropped when the session closes. `GET /api/v1/explorer` slices the caller's live session. |
| Metrics | `/api/v1/metrics/sessions` reports the caller's live session as `live`. The overlay metrics' background evaluator runs per live context and writes that session's values. |
| Fuel settings | Routes that read the current car and track use the caller's view's context. |
| Session access | `sessionAccess` asks `liveViewOf`, not the one live key. |
| Overlays | Below. |

### Overlays follow their owner (sub-project 4)

`/o/*` resolves the overlay owner's live view with `liveViewOf(owner)`. It builds the overlay context from that context, with that car as the hero: car data only for the player car, by the `raceView` rules. An owner with no live session gets sample data.

- **Caching.** The data feed is cached per view, as the dashboard is.
- **Reads.** `/o/*` still never reads PostgreSQL. The members hash is in Redis, as metric values already are.

Not affected: the history routes, the explorer's past sessions, the persistence of records (already keyed by session) and the race event ring (keyed by session).

## 4. Recovery, failures and testing

### Recovery

- **The identity checkpoint is per context.** `<prefix>:session-identity`, one value, becomes a hash, `<prefix>:session-identities`: base → `{ sessionNum, key, clientId, savedAt }`. A context writes its entry, and deletes it when it closes.
- **`recover()`** restores every entry, up to the cap, before the consumers start. Its `clientId` lets the router send that client's next frames to the restored context. Car checkpoints (`<prefix>:car-state:<key>`) are already per session.
- **Idle contexts close.** A crashed client sends no inactive event. So a context with no entries for `pipeline.idleSessionMs` (default 120 s) ends its session, records `session_end`, and closes. This also covers a restored session whose client never returns.

### Failures

- **A failing context:** quarantine (§1).
- **Redis down:** checkpoints fail, are logged, and the contexts carry on, as today.
- **PostgreSQL:** stays off the live path, through the persistence queue.

### Tests (Mocha, tagged)

- **Router:**
  - routing by base;
  - offline keys with the client id;
  - the per-context driving client and its 5 s hand-over;
  - the cap: recorded, then opened once a slot frees;
  - quarantine;
  - frames from a client with no context.
- **Registry:** lookup by key and by client; open and close events.
- **Membership:**
  - several live sessions;
  - `liveViewOf` picks the oldest, and moves on when it ends;
  - `clientsIn` per session.
- **`LiveViewers`:**
  - members and admins in different sessions;
  - a user bound to two sessions moving when the first ends;
  - an admin parked without a live session;
  - the pick within the admin's session.
- **Checkpoints:** the identity hash; recovering several contexts; the idle timeout (fake clock).
- **Consumers:**
  - feeds build each view from its own context;
  - camera validates against the view's session;
  - one explorer cache per subscribed session;
  - overlays follow their owner, or show sample data.

### End to end

The stub provider, the real server, a throwaway Redis and a disposable database, with two simulators in different sub-sessions as Jane's and John's registered clients:
1. Jane's and John's race control and overlays each show their own session. The admin, bound to neither, is parked.
2. With a cap of 1, the second session is recorded but not analysed until the first ends.
3. A server restart mid-run brings both sessions back.
4. Stopping one simulator closes its session after the idle timeout; the other runs on.

### Gates

- the server's typecheck and tests;
- the frontend's tests (unchanged behaviour);
- the root lint.

## 5. Rollout

Branch `feat/concurrent-sessions`, one green commit per step:

1. **Extract `SessionContext`** from today's pipeline, store and race state, with one context. A pure refactor.
2. **The live path across sessions.**
   - the router, the registry, the cap, the identity hash, the idle timeout and the measurement;
   - membership across sessions, `LiveViewers`, the feeds, the REST reads and camera.
   
   The explorer, metrics and overlays read the oldest context through a temporary `app.sessions.oldest()`, deleted in step 4.
3. **Per view:** the explorer, metrics, fuel settings and session access.
4. **Overlays follow their owner.** `oldest()` is removed.
5. **Docs:**
   - `contracts/redis-streams.md`: sessions per base, the offline key, the cap and the idle timeout;
   - `browser-feed.md`, `overlays.md`, `explorer-feed.md` and `metrics-api.md`;
   - AGENTS.md;
   - the notes;
   - this spec's results.
