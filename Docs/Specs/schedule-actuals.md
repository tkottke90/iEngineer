# Design: the race's actuals (sub-project 4b)

**Status:** implemented 2026-12-20 as four stacked PRs (`feat/schedule-actuals-1-rules` … `-4-page`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` T1–T3, T9, T10, T12–T13, RT1–RT7, RT9–RT10.
**Builds on:** `Docs/Specs/schedule-session-link.md` (the link, the team's car), `Docs/Specs/multi-driver-tracking.md` (stints, occupancy, pit stops for every car), `Docs/Specs/race-control-spotter-view.md` §1a (inferred towing).
**Scope:** `packages/types`, `apps/server`, `apps/hub-server` (the pipeline fixes only), `apps/frontend`. Manual corrections are sub-project 4c.

## Intent

Once a schedule is linked and Live, the team needs to see what actually happened against the plan: who drove each stint and for how many laps, which slot each running period fills, every pit stop and what kind it was, tows, and where telemetry went missing. The session pipeline already records most of this for every car; this sub-project reads it for the schedule's car, classifies it, and shows it on the schedule page.

## Decisions

| Question           | Decision                                                                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where actuals live | Read from the linked Race session's own records (`stints`, `car_occupancy`, `laps`, `pit_stops`, `car_samples`, `race_events`) for the schedule's car, by a pure function. No copy. 4c adds an overrides table beside them. |
| What 4b shows      | A line per slot in the signup list, the current driver in the banner, and a Race panel (laps per driver, pit stops, incidents, gaps). The live timeline is sub-project 6.                                                   |
| The pipeline fixes | Made in both `apps/server` and `apps/hub-server`, keeping the faithful-port rule (`apps/server/AGENTS.md`).                                                                                                                 |
| Confirmed tows     | `PlayerCarTowTime` (already on the live stream) is decoded into a `hero:tow` race event. Inferred towing (`CarStatusTracker`) stays as the probable evidence.                                                               |

## 1. The rules (`packages/types/src/schedule-actuals.ts`)

`actualsOf(input): ScheduleActuals` is pure, shared by the server and, later, the forecast (5). Its input is the Race session's records for the team's car: stints, occupancy, pit stops, tows, the car's sample times and laps per driver; the schedule's slots, repair threshold and members (iRacing id → member); the live state while the session runs; and `now`.

- **Stops (RT1–RT5, RT9).** Every pit stop ends a stint. Its kind:
  - **driver change:** the occupant just after the exit differs from the one before the entry;
  - **repair:** it lasted longer than the repair threshold, or the most repair time the game reported during it exceeded it (the time counts down during the repair; RT3 holds from the first report, `Docs/Specs/schedule-repair-stop-live.md` §1). **Confirmed** when the game reported repair time; **probable** when the duration is the only evidence (RT4, RT5). One exception (RT11): a stop that meets a tow, where the game reported repair time as 0 for the whole stay, is not a repair by its duration, because the long stay is the tow wait (`Docs/Specs/tow-stop-kind.md`). A car whose repair time is never reported (another car, or its driver out of the car) keeps the duration rule;
  - **tow:** the stop meets a tow, and is neither of the above. A towed car waits in its stall, which is a pit stop; it has no repair facts, and a period carries on across it as across a repair (T13);
  - **ordinary:** otherwise.
    A repair with a driver change is a driver change that also carries the repair facts.
  - While the game is not reporting the repair time (the driver is out of the car), the time left is the held repair time counted down from its last reading (`Docs/Specs/hold-repair-time.md`), and `repair.estimated` is true. It never raises the most repair time shown, so it does not change whether a stop is a repair or confirmed: confirmed is the game having reported a repair time at some point during the stop.
- **Running periods (T13).** Consecutive stints, joined across a repair stop out of which the same driver drives on. Any other stop ends a period. While a repair stop the last period's stint ended at is under way, and for 60 s after its exit until the next stint is recorded, that period stays running: the exit decides (`Docs/Specs/schedule-repair-stop-live.md` §3).
- **Matching to slots (T12, T13).** The nth completed period is slot n, whoever drove it; the running period is the next slot. A different driver from the plan is a difference, not a different slot. The record is never edited to fit the plan.
- **Gaps (T9).** Two of the car's consecutive samples more than 30 s apart, while the session ran, are a gap. A period that overlaps a gap is marked affected.
- **Tows (RT10).** A `hero:tow` event is confirmed; a `towing` status change (`CarStatusTracker`) is probable. A tow, the repair stop that follows it and the track time between are one **incident**, with its full duration.
- **Laps (T3)** per driver, from `laps`.
- **Current driver (T2)** while the Race session is live: the car's current occupant; a member's name, else the driver's iRacing name, else "unconfirmed".
- Drivers map to members through `users.iracing_id` (occupancy `driver_id` is the iRacing id as a string, or `name:<user_name>`, which never matches a member).

## 2. Server

### Which session (L2, T11)

The actuals come from the linked subsession's **Race** session (`session_type = 'Race'`) and the schedule's car. With no Race session yet there are none: practice and qualifying are not the race. `schedules` gains `race_ended_at`, set by End race; nothing recorded after it counts, so the record freezes (L6).

### Pipeline fixes (both apps)

- **Stint numbering on reopen.** A session key that comes back (after the idle close, or a disconnect and reconnect) restarted stint numbers at 1, and the `stints` upsert overwrote the earlier rows. Now, on a session start, `CarTracker` waits ("seeding") before any stint work until the largest recorded stint number per car is known: the larger of `max(stint_no)` in `stints` and the Redis checkpoint's `lastStintNo` (which covers stints still in the persistence queue). A seed that fails or takes over 2 s logs and starts numbering as before.
- **Tows.** `PlayerCarTowTime` is already on `iracing:telemetry:live` (the client sends every SDK variable). Both decoders read it into `LiveFrame.playerCarTowTime`, and each app's `LiveProcessor` emits `hero:tow` (`{ carIdx, towS, phase: 'start' | 'end' }`) when it rises above 0 and when it returns. The hub has no `race_events` table, so its event goes to Redis only.
  - It is Car scope, sent only while the in-car gate is open, and the gate closes 1 s after `IsOnTrack` goes false, which a tow may do. It is checked on a recording; if the gate hides it, it moves to the client's always-sent `CLIENT_SCOPE` (`publisher_task.rs`), an additive change to `Docs/Specs/contracts/redis-streams.md`.

### Reading (`ScheduleActualsService`)

- Its own small pool (as `MetricsService`): one read per table for the Race session and car, up to `race_ended_at` — stints, occupancy, pit stops, laps per driver (`drivingTimeByDriver`), sample times, and tow events (`hero:tow`, and status changes into or out of `towing`).
- While the session is live: the occupant from the pipeline, and the stop under way when the car is on pit road (its entry from the latest pit-entry race event; its repair time left from the in-car client's strategy snapshot, read only while on pit road, and the most it has shown from the strategy engine's open stop). Also the stop the strategy engine recorded last, which fills the gap at a pit exit until the database has it (`Docs/Specs/schedule-repair-stop-live.md` §2).
- `GET /api/v1/schedules/:id/actuals` → `ScheduleActuals`, for members: `session` (the Race key or null), `currentDriver`, `periods`, `stops`, `incidents`, `gaps`, `lapsByDriver`.

### Keeping pages current

Writes for a linked Race session's car (persistence's `onWritten`: laps, pit stops, stints, occupancy, samples) push `schedule:actuals { id }` to the schedule's room, at most once every 5 s; pit entry and exit, towing and `hero:tow` race events push at once. The page fetches again. Nothing is pushed per frame.

## 3. The schedule page

- **Signup list:** under each slot, once there is a Race session, what happened in it:
  - done: "Driven by Ben · 31 laps · 14:02–15:00", with "Planned: Tom" when the driver differs and "Telemetry gap: check this stint" when a gap affected it;
  - running: "Now: Ben · 12 laps so far" (or "Now: driver unconfirmed");
  - not reached: nothing new.
- **Banner:** while the Race session is live, "On track: Ben (stint 7)" or "Driver unconfirmed" (T2).
- **Race panel** (right column, once a Race session exists):
  - laps per driver (T3);
  - pit stops, newest first: lap, time, duration (the stop under way counts up), and its tag: "Stop", "Driver change · Tom → Ben", or "Repair · confirmed|probable" with the repair time left when known (RT6);
  - incidents: a tow with its repair, as one row with the full duration and the tow's confirmed or probable (RT10);
  - gaps: "Telemetry gap 14:31–14:36 (5 min)" (T9).
- **Live:** `ScheduleSetup` loads the actuals with the schedule and fetches them again on `schedule:actuals` and when the tab is shown again; the open stop counts up from the page's own clock.

## 4. Testing

- **Rules (Mocha, `packages/types`):** the repair join with the same driver vs a driver change; confirmed vs probable; matching when the driver differs from the plan; a gap marking a period; a tow and its repair as one incident; the open stop; an unknown driver.
- **Pipeline (both apps):** a key that reopens continues from stint N+1; stint work waits while seeding; a failed seed still starts; the tow decode and `hero:tow` edges.
- **Server:** the service with a stubbed pool and sessions; the route; the push mapping and throttle; `race_ended_at`; integration cases (`DATABASE_TEST_URL`).
- **Frontend (Vitest):** the signup lines; the Race panel; the banner's driver; refetching on `schedule:actuals`.

## 5. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-actuals-1-rules`: this spec, the rules and their types.
2. `feat/schedule-actuals-2-pipeline`: stint seeding and the tow decode, in both apps.
3. `feat/schedule-actuals-3-server`: `race_ended_at`, the service, the route and the push.
4. `feat/schedule-actuals-4-page`: the signup lines, the banner and the Race panel.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 4b.

## Results

- `packages/types/src/schedule-actuals.ts`: `actualsOf` and the `ScheduleActuals` contract; `LiveFrame.playerCarTowTime`; the `hero:tow` event type.
- Both pipelines: stint seeding on a session start (`CarTracker.seed`, `stintSeed`), the tow decode and `hero:tow` in `LiveProcessor`. The client sends `PlayerCarTowTime` in Client scope.
- `apps/server`: `race_ended_at` (migration `20261220T1651_schedule_race_ended`), `ScheduleActualsService` and its queries on their own pool, `GET /api/v1/schedules/:id/actuals`, and `setupScheduleActuals`' push.
- `apps/frontend`: `ScheduleSetup.actuals`, the slot lines, the banner's driver and `RacePanel`.
- Tests for each; the integration case needs `DATABASE_TEST_URL`. `scripts/pipeline-parity.mts` shows the same differences before and after (none in the persisted records).

## Deviations

- **The tow time is moved to Client scope without a recorded tow** (PR 2). Neither `.ibt` recording on hand (Daytona, 2026-01-17) holds a tow: `PlayerCarTowTime` stays 0 throughout, so whether the in-car gate would hide it during a tow is unverified. Since the client's own code names a tow as a reason `IsOnTrack` can go false, `PlayerCarTowTime` moved into `CLIENT_SCOPE` (`publisher_task.rs`) and the scope table in `Docs/Specs/contracts/redis-streams.md`. A client older than this release still sends it in Car scope.
- **The hub's tow event carries the player car** (PR 2): it has no per-car analysis, so its `hero:tow` payload's `carIdx` is the frame's `playerCarIdx`, and the event goes to Redis only (no `race_events`).
- **The push is `schedule:update { id, kind: 'actuals' }`** (PR 4), not `schedule:actuals`: the browser's socket routes only `:subscribe:reply`, `:update`, `:new`, `:changed` and `:reset` pushes to a channel's listeners. `ScheduleSignals.subscribe` takes a third listener for it; the plan's listener ignores it, as it carries no `lastGroupId`.
- **The banner's driver replaces the Live banner's body** (PR 4) while a driver is known or unconfirmed; the Race panel shows only once a Race session exists.
