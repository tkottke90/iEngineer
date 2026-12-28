# Design: the Spotter view, car status and persisted race events

**Status:** Implemented 2026-12-14 on `feat/race-control-spotter-view`.
**Scope:** `apps/server` (car status, status-change events, persisting race events, reading them back) and `apps/frontend` (the Spotter view).
**Builds on:** `Docs/Specs/race-control-driver-view.md` (the Race Control page, the `race` channel, the WebSocket client). Contract: `Docs/Specs/contracts/browser-feed.md`, which this change extends.

## Intent

The Spotter view serves whoever is acting as race engineer: calling traffic to the driver, watching the race order and lap times, and noticing accidents. It is the second tab of Race Control.

This spec covers the core of the view, track position and the standings tower, and the server work it needs: each car's status (racing, in the pits, or in trouble), events when a car gets into or out of trouble, and every race event of a session kept in PostgreSQL so a session can be reviewed afterwards.

Later specs: battles with closing rates (C, built as the cars ahead and behind in class: `Docs/Specs/race-control-battles.md`), pit planning (D, built as our stop plan and the pit-now rejoin: `Docs/Specs/race-control-pit-plan.md`), a live event feed in the browser (E, built: `Docs/Specs/race-control-event-feed.md`), a session and flags bar (built: `Docs/Specs/race-control-session-bar.md`), the Camera drawer (built: `Docs/Specs/race-control-camera-drawer.md`), and the view fitted to the screen from 1024 px, its lists scrolling inside (built: `Docs/Specs/race-control-spotter-fit.md`).

## Non-goals

- A track map. No track geometry exists; position is drawn along the lap as a straight strip.
- Battles, closing rates and laps to contact (spec C).
- Pit planning against rivals (spec D).
- Pushing events to the browser (spec E, `Docs/Specs/race-control-event-feed.md`), and any UI for browsing a whole session's events (the Data Explorer).
- Overlays reading car status.

## 1. Server

### 1a. Car status

`CarState` (`packages/types/src/race-state.ts`, hand-written) gains `status: CarStatus`:

```ts
export type CarStatus = 'racing' | 'pit' | 'off_track' | 'stopped' | 'slow' | 'towing' | 'out';
```

`off_track`, `stopped`, `slow` and `towing` are **trouble**. `pit` and `out` are normal states shown differently.

`CarStatusTracker` (`apps/server/src/entities/car-status.ts`) is updated for every car on each session frame (15 Hz) in `session-processor.ts`, beside the gap model, and its result goes into `RaceState.updateCarState`. It keeps about 3 s of samples of each car's progress, `lapCompleted + lapDistPct`, with the frame time, and converts progress to metres with `session.trackLengthMeters`.

Rules, first match wins:

| Status      | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `towing`    | A car being towed, from either of two things, after it was in the world and off pit road this session, in a race session and while the phase is `Racing` or `Caution`: `trackSurface === -1` (not in world), or `trackSurface === 1` (in its stall) arrived at from the track, not from the pit approach (surface 2) or pit road, with the sample before no more than 2 s older (`Docs/Specs/inferred-tow-detection.md`). Holds until the car's surface is no longer 1, so through the repair in the stall too: the arrays cannot tell the tow wait from the repair. |
| `out`       | `trackSurface === -1` otherwise: never on track, or left from pit road (garage, disconnected).                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pit`       | `onPitRoad`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `off_track` | `trackSurface === 0` (iRacing's OffTrack)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `stopped`   | Less than 5 m of progress across a full 3 s window, while the session phase is `Racing` or `Caution`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `slow`      | Average speed across a full window below half the car's normal speed, in a race session while the phase is `Racing` (under caution every car is slow). Normal speed is track length ÷ reference lap: last lap, else best, else estimated. Not within 10 s of leaving pit road: a car is still at the limiter then.                                                                                                                                                                                                                                                   |
| `racing`    | Everything else, including formation laps and before the start.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

- A window is full when its samples span at least 3 s. `stopped` and `slow` are not called before that.
- Progress is continuous across start/finish (`lapCompleted` rises as `lapDistPct` wraps); a drop in progress (a car reset to the pits) clears the window.
- A status clears as soon as its condition stops holding.
- Track surface and lap position come from the live frame. Without a fresh one the status is unknown: the car keeps its last status and the tracker is not fed.
- The tracker resets with the session (`AnalysisPipeline` reset).
- `CarState.status` reaches the `race` channel, `GET /api/v1/race-state` and the Redis snapshot through the existing race state.

`apps/hub-server` also builds `CarState`. Its initial car gets `status: 'racing'` so it compiles; it never detects anything, because `apps/server` replaces it.

### 1b. Status-change events

`EventType` (`packages/types/src/events.ts`) gains `hero:status_change` and `competitor:status_change`.

`session-processor.ts` publishes one when a car's status enters or leaves trouble, with payload `{ carIdx, from, to }`: `hero:` for the player's car, `competitor:` for the rest. Changes between `racing`, `pit` and `out` publish nothing (pit entry and exit have their own events).

### 1c. Persisting race events

Every race event is kept in PostgreSQL, not only Redis's last 100 per session.

- `RaceEventPublisher.publish` (`apps/server/src/entities/race-event-publisher.ts`) also enqueues `{ kind: 'race_event', … }` on `app.persistence`, beside the Redis publish and ring. It goes through the existing bounded `PersistenceQueue`: batched (500 per write, every second), never on the live path.
- `race_event` is a boundary record (`isBoundary` in `src/types/persist-records.ts` returns true): not droppable, held up to `pipeline.persistence.boundaryMax` while PostgreSQL is down.
- Table `race_events`, added to `src/prisma/contract.prisma` (`npm run contract:emit`, then `npx prisma migration plan`):

| Column         | Type                                                |
| -------------- | --------------------------------------------------- |
| `id`           | bigserial, primary key                              |
| `session_key`  | text, not null                                      |
| `ts`           | timestamptz, not null (when the event was detected) |
| `type`         | text, not null                                      |
| `session_time` | double precision                                    |
| `lap`          | integer                                             |
| `lap_dist_pct` | double precision                                    |
| `car_idx`      | integer (from `payload.carIdx` when it is a number) |
| `payload`      | jsonb, not null                                     |

Indexes: `(session_key, ts, id)` and `(session_key, type)`. The race state's `sessionId` is the session key, so rows join the other session tables on `session_key`.

- `pg-writer.utils.ts` writes `race_event` records with a multi-row insert. Its contract test (`pg-writer.utils.contract.test.ts`) covers the new table.
- Retention (`applyRetention`) keeps deleting samples only; race events are history and stay.

### 1d. Reading a session's events

`GET /api/v1/sessions/:key/events`, signed-in only (`requireUser`).

| Query    | Meaning                                                                          |
| -------- | -------------------------------------------------------------------------------- |
| `type`   | Comma-separated event types; an entry ending in `:` is a prefix (`competitor:`). |
| `carIdx` | One car.                                                                         |
| `after`  | The cursor from a previous page.                                                 |
| `limit`  | Default 200, at most 1,000.                                                      |

- Response: `{ events: [{ id, ts, type, sessionTime, lap, lapDistPct, carIdx, payload }], next: string | null }`, oldest first. `ts` is Unix ms. `next` is null on the last page.
- The cursor encodes the last row's `(ts, id)`; a page reads rows after it in `(ts, id)` order.
- A bad `limit`, `carIdx` or cursor is a 400. A session with no events is an empty page, not a 404.
- `RaceEventsDao` (Prisma, on `app.dao`) builds a parameterised query. Never build SQL from the query string.

### 1e. Docs

- `Docs/Specs/contracts/browser-feed.md` (race state feed): `CarState.status` and its rules; the two new event types.
- `apps/server/AGENTS.md`: the `race_events` table and the read route.

## 2. The Spotter view

`src/routes/race-control/spotter-view.tsx` replaces the Spotter placeholder; the derivations are pure functions in `spotter-view.utils.ts`. Data comes from `useRaceState()`. Layout: the track strip across the top, then "Around us" and the standings side by side (`md` and up), stacked below `md` in that order.

### Track strip

- A full-width bar: the lap as a line, start/finish at the left. Each car on track is a dot at `lapDistPct`; `out` and `towing` cars are not drawn (a towed car's lap position is where it was, not where it is).
- Our car lime and larger; our class `--color-chip-ring`; other classes `--color-chip-ring-blue`; cars on pit road `--color-warning-500`; trouble `--color-danger-500`.
- Spans, not a canvas. The strip's accessible label summarises it ("31 cars on track, 2 in trouble"); the lists carry the detail.

### Trouble line (removed)

Removed 2026-12-15 at the user's request: it appeared and disappeared as cars got into and out of trouble, moving the layout under it. A car in trouble still shows as a red dot on the track strip, a marked row in the standings, the camera drawer's quick target and an event.

### Around us

- The 5 cars ahead and 5 behind **on track**, any class, pit road included, `out` and `towing` left out, ordered by on-track distance from our car (`lapDistPct` difference wrapped into (−0.5, 0.5]).
- Columns: class position, or for another class its overall position in the other-class blue (the race state carries class ids, not names); number and name; gap in seconds; lap tag; status.
- Gap: on-track distance × our reference lap time (last, else best, else estimated), `+` ahead and `−` behind, one decimal.
- Lap tag: the whole laps the car is up or down on us beyond its on-track offset, `round(Δ(lapCompleted + lapDistPct) − offset)`: `+1L` (lapping us), `−1L`, `+2L` and so on.
- Our row is highlighted. With no player car (`race.hero` null): "No car to follow".

### Standings

- **Class / All** toggle: our class by default. Hidden when the field has one class; with no player car the tower shows all cars and no toggle.
- Order: class position (Class) or position (All); cars with position 0 last, by car number.
- Columns: position; number and name; **gap** to the first car listed; **interval** to the car above (from `md`); last lap; best lap (the list's fastest in lime); pit stops (`pitStops`); status.
- Gap and interval come from `gapToLeader` differences; a lap or more behind shows `+1L` (from `lapCompleted`).
- Status: `PIT` (warning), trouble statuses in red, `OUT` muted, nothing while racing.
- Our row highlighted; trouble rows get a red left edge.
- Below `md`: position, car, gap and status only.

### States

- Unknown is `—`, never 0.
- Before the first race state: "Connecting to the server…". No session (`session` null): "No session".
- Stale or offline (the race feed in error, or the dashboard's `telemetry.stale`): the strip and lists dim; the sub-header tag says why.

## 3. Files

Server:

```
packages/types/src/race-state.ts           CarStatus, CarState.status
packages/types/src/events.ts               hero:/competitor:status_change
apps/server/src/entities/car-status.ts     CarStatusTracker
apps/server/src/entities/session-processor.ts  status per car, status events
apps/server/src/entities/race-event-publisher.ts  enqueue race_event
apps/server/src/types/persist-records.ts   RaceEventRecord
apps/server/src/utils/pg-writer.utils.ts   race_event insert
apps/server/src/prisma/contract.prisma     race_events
apps/server/migrations/app/<planned>/      the migration
apps/server/src/dao/race-events.dao.ts     RaceEventsDao
apps/server/src/handlers/sessions.ts       GET /sessions/:key/events
apps/hub-server/src/pipeline/session-processor.ts  status: 'racing'
```

Frontend:

```
src/routes/race-control/spotter-view.tsx
src/routes/race-control/spotter-view.utils.ts
src/routes/race-control/race-control.tsx   uses SpotterView
```

## 4. Testing

Server (Mocha, `TestTypes` tags):

- `CarStatusTracker` [unit]: each status and the first-match order (a towed car on pit road is `out`); `stopped` under 5 m in a full window and not before it fills; `slow` under half pace with the lap-time fallback; no `slow` under caution while `stopped` still applies; `towing` only after racing off pit road, back to `racing` when the car reappears, and from a stall arrival that skipped the pit approach until the car leaves the stall (not after a gap, outside Racing or Caution, or for a car that drove in); progress across start/finish; a drop in progress clears the window; reset.
- Session processor [orchestration]: the status reaches `updateCarState`; a status event on entering and on leaving trouble; none for `racing` ↔ `pit` ↔ `out`.
- `RaceEventPublisher` [orchestration]: every publish enqueues a `race_event` with the right fields, `car_idx` from the payload.
- PostgreSQL writer [external]: the insert's SQL and parameters; the contract test covers the table.
- `RaceEventsDao` [external, Prisma stubbed]: type, type prefix, car, cursor, limit clamping.
- Route [orchestration]: 401 without a user; 400 for bad `limit`, `carIdx`, cursor; response shape with `next`.
- Integration (with `DATABASE_TEST_URL`): enqueue, flush, read back through the route.

Frontend (Vitest):

- `spotter-view.utils`: "Around us" order with wrap-around; gap seconds and lap-time fallback; `+1L` / `−1L`; tower order (class, all, unclassified last); gap, interval and lapped; fastest best; when the class toggle shows; the trouble list.
- `SpotterView`: dots and their colours by state; our row highlighted; no toggle in a single-class field; no player car; `—` for unknown; stale dimming.

By eye: the stand-in race API extended with a multiclass field and a car going through stopped, slow, off track and towed, at 375, 1024 and 1440 px; then against the real server with `npm run sim`.

Gates: the server's typecheck, lint and test; the frontend's typecheck, test and build; the root lint. `npm run types:generate` is not needed (`RaceState` and `EventType` are hand-written).
