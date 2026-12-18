# Design: the live event feed on the Spotter view

**Status:** Implemented 2026-12-14 on `feat/race-control-event-feed`.
**Scope:** `apps/server` (an `events` WebSocket channel) and `apps/frontend` (the feed on the Spotter view).
**Builds on:** `Docs/Specs/race-control-spotter-view.md` (car status, status-change events, stored race events). Contract: `Docs/Specs/contracts/browser-feed.md`, which this change extends.

## Intent

The spotter sees what happens as it happens: trouble, flags, pit stops, overtakes and battles, as a running log under the Spotter view's lists. On opening the page the log already holds the session's last 100 events.

## Non-goals

- Reading a whole session's history in the feed. It shows the last 100 events and what follows; `GET /api/v1/sessions/:key/events` and a later Data Explorer cover the rest.
- A polling fallback. While the socket is down the feed says so; on reconnect the subscribe reply refills it.
- Notifications or sounds.

## 1. Server: the `events` channel

| Event                | Direction       | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events:subscribe`   | client → server | Calls `await req.user()`. Without a user, replies `{ type: 'system:error:unauthorized', message: 'Sign in to see race events' }` and does not subscribe. Otherwise subscribes the socket to `events` and replies `events:subscribe:reply` with `{ details: { sessionId, events } }`: the current session's last 100 events from the Redis ring (`RaceEventPublisher.recent`), newest first. With no session, `{ sessionId: null, events: [] }`. |
| `events:unsubscribe` | client → server | Leaves the channel.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `events:new`         | server → client | `{ type: 'events:new', details: <RaceEvent> }` for each event as it is published, to subscribers only.                                                                                                                                                                                                                                                                                                                                          |

- `RaceEventPublisher` (`src/entities/race-event-publisher.ts`) gains `onPublish(listener: (event: RaceEvent) => void): () => void`. Listeners run after the Redis and persistence writes; a listener that throws is logged and does not stop the others or the publish.
- `src/race-events.ts`, `setupRaceEventsFeed(app)`: registers a listener that publishes `events:new` to the `events` channel when `app.channels.subscriberCount('events') > 0`. Called in `app.ts` after `setupRace`; the publisher exists before the channels do, so the feed attaches to it then.
- `src/events/race-events.ts`: the router, mounted as `events` in `src/events/index.ts`.
- No coalescing and no heartbeat: events are small and occasional, and a quiet channel is normal.
- `RaceEvent` carries its `sessionId`, so a client sees a new session start.
- An event published between subscribing and the ring read may arrive both in the reply and as a push; the client drops a push identical to the newest event it holds.

## 2. The feed

### Data

- `src/models/event-log.model.ts`, `EventLog`: the session id and its events, newest first, at most 300.
  - `load(sessionId, events)`: replace with the subscribe reply.
  - `add(event)`: put first; when `event.sessionId` differs from the log's, clear the log and take the new session; drop an event equal (same type, session time, lap and payload) to the newest one.
  - `subscribe(listener)`; each change replaces the snapshot object (as `LiveState`).
- `SocketClient` (`src/services/socket.ts`) routes a channel's `<channel>:new` pushes to its listeners, as it does `:subscribe:reply` and `:update`; the `events` channel is the first to use it.
- `useRaceEvents()` in `src/services/race-control.service.ts`: while anything uses it, subscribes the socket to `events` (`services/socket.ts`), loads the reply and adds each push. Returns the log's snapshot and whether the socket is open. No watchdog (a quiet channel is normal) and no polling.

### Filters

Chips in the feed's header, `aria-pressed` toggles, remembered in this browser (`localStorage` key `iengineer.race-control.event-filters`, try/catch; defaults when unavailable).

| Chip            | Events                                                                                                                                       | Default |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Trouble & flags | `hero:`/`competitor:status_change`, `session:flag_*`, `session:safety_car_*`, `session:phase_change`, `hero:incident`                        | on      |
| Pits            | `hero:`/`competitor:pit_entry`, `…pit_exit`                                                                                                  | on      |
| Positions       | `hero:`/`competitor:position_change`                                                                                                         | on      |
| Battles         | `gap:*`                                                                                                                                      | on      |
| Our car         | `hero:fuel_critical`, `hero:blue_flag`, `hero:blue_flag_cleared`, `hero:pit_window_open`, `hero:pace_degradation`, `hero:pit_limiter_active` | off     |
| Laps            | `hero:lap_complete`                                                                                                                          | off     |

`source:upgraded` is internal and never shown.

### Scope

The feed follows the Standings' Class/All toggle; the toggle's state moves up to `SpotterView` so both share it.

- **Class:** a competitor event (`competitor:*`, `gap:*`) is hidden when none of its cars (`payload.carIdx`, `leadCarIdx`, `trailCarIdx`) is in our class. Session events, events about our car, and trouble (`competitor:status_change` into or out of trouble) always show.
- **All:** everything the chips allow.
- With no player car, or one class, there is no toggle and the feed shows all.

### Lines

`describeEvent(event, race)` in `src/routes/race-control/spotter-view.utils.ts` returns `{ text, tone }`. Car names come from `race.field[carIdx]` (`#<number> <driverName>`); our car is "Us"; a car not in the field is "Car <idx>".

| Event                                           | Text                                                                                                                    | Tone                            |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `*:status_change` into trouble                  | `#22 Stone stopped` / `went off track` / `is slow` / `is being towed`                                                   | trouble                         |
| `*:status_change` out of trouble                | `#22 Stone is moving again` (to `racing`), `… in the pits` (to `pit`), `… is out` (to `out`)                            | neutral                         |
| `*:pit_entry` / `*:pit_exit`                    | `#4 Novak pits` / `#4 Novak leaves the pits`                                                                            | pit                             |
| `*:position_change`                             | `#12 Hansen up to P1` / `down to P5` (overall, as the event carries it)                                                 | neutral, `us` for our car       |
| `gap:closing`                                   | `#88 Ruiz closing on Us · 1.2s, ~3 laps` (laps omitted when unknown)                                                    | neutral                         |
| `gap:battle`                                    | `#88 Ruiz and Us battling · 0.4s`                                                                                       | neutral                         |
| `gap:resolved`                                  | `#88 Ruiz and Us: battle over`                                                                                          | neutral                         |
| `gap:pulling_away`                              | `#7 Us pulling away from #88 Ruiz`                                                                                      | neutral                         |
| `session:flag_yellow` / `_green` / `_checkered` | `Yellow flag` / `Green flag` / `Checkered flag`                                                                         | pit (amber) / neutral / neutral |
| `session:safety_car_deployed` / `_cleared`      | `Safety car out` / `Safety car in`                                                                                      | pit / neutral                   |
| `session:phase_change`                          | `Session: Racing`                                                                                                       | neutral                         |
| `hero:incident`                                 | `Incident`                                                                                                              | trouble                         |
| Our car chips, `hero:lap_complete`              | short sentences (`Fuel critical`, `Blue flag`, `Pit window open`, `Pace dropping`, `Pit limiter on`, `Lap 21 complete`) | us                              |

Tones map to colours: trouble `--color-danger-500`, pit `--color-warning-500`, us `--color-brand-500`, neutral `--color-text`. Each colour comes with words.

A line reads `L21 · 38:12  #22 Stone stopped`: the lap (`lapNumber`, `—` when null) and the session time (`sessionTime` as m:ss, or h:mm:ss past an hour; `—` when null).

### Layout and states

- A full-width "Events" plate under Around us and Standings (below `md`, last). Chips in its header; the list newest first, a fixed height of about 8 lines, scrolling inside.
- Nothing to show (no events, or all filtered out): "No events yet".
- Socket not open: a muted note "Live events need the connection to the server" above the list; the lines already shown stay.

## 3. Files

```
apps/server/src/entities/race-event-publisher.ts  onPublish
apps/server/src/race-events.ts                    setupRaceEventsFeed
apps/server/src/events/race-events.ts             events:subscribe / unsubscribe
apps/server/src/events/index.ts                   mounts events
apps/server/src/app.ts                            setupRaceEventsFeed after setupRace
apps/frontend/src/models/event-log.model.ts       EventLog
apps/frontend/src/services/race-control.service.ts  useRaceEvents
apps/frontend/src/routes/race-control/spotter-view.utils.ts  describeEvent, filters, scope
apps/frontend/src/routes/race-control/spotter-view.tsx       the feed plate; shared scope
```

## 4. Testing

Server (Mocha, `TestTypes` tags):

- `events` router [orchestration]: no user is refused; the reply carries the session id and `recent(sessionId, 100)`; no session replies `{ sessionId: null, events: [] }`; unsubscribe leaves.
- `RaceEventPublisher.onPublish` [orchestration]: listeners get each event after the writes; a throwing listener is logged and the others still run; the returned function removes the listener.
- `setupRaceEventsFeed` [orchestration]: an event reaches `events` as `events:new`; nothing is published with no subscribers.

Frontend (Vitest):

- `EventLog`: load newest first; add first; a new session clears; a duplicate of the newest is dropped; the cap of 300.
- `describeEvent`: every row of the table, into and out of each trouble status, "Us", "Car N"; the line's lap and time, and `—` for each when null.
- Filters and scope: each chip's events; the default chips; Class hides other classes' competitor events but keeps session events, our car and trouble; All; `source:upgraded` never.
- `useRaceEvents`: subscribes on first use, loads the reply, adds pushes, releases on last unsubscribe.
- `SpotterView`: the feed under the lists; chips toggle lines; "No events yet"; the disconnected note.

By eye: the stand-in API extended to push trouble, pits, overtakes, battles and flags every few seconds, at 375, 1024 and 1440 px; then against the real server with `npm run sim`.

Gates: the server's typecheck, lint and test; the frontend's typecheck, test and build; the root lint.
