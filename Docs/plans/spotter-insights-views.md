# Plan: Spotter Insights, team, driver and class views

Design: `Docs/Specs/spotter-insights-views.md`. Test first in each step. Server tests are tagged as in `apps/server/AGENTS.md`. Commit after each step.

Class ships first (steps 1–3): it needs no new request. Team and Drivers follow (4–7).

## 1. Drivers seen and starting position (server)

- `packages/types/src/race-state.ts`: `CarState.driversSeen: number | null`, `startPosition: { classPosition: number; lap: number } | null`. `emptyCarState` (`session-processor.ts`) and any other builder the typecheck finds: null.
- New `entities/car-history.ts`, one per session, pure:
  - drivers: the set of `driverKey`s per car, added from occupancy;
  - start: only while `sessionType` is Race and `sessionPhase` is racing or caution. On a car's first lap-count increase of 1 or more (lap ≥ 1), wait 5 s, then take `CarIdxClassPosition` if above 0. Set once, never replaced. `lap` is the lap completed.
- `car-tracker.ts`: feed it in `onSession`; add both fields to `updateCarState`.
- Durable: a migration adds `session_cars.start_class_position` and `start_lap` (nullable). A new `car_start` persist record updates them `WHERE start_class_position IS NULL` (`pg-writer.utils.ts`, after the `session_cars` insert; not droppable).
- Seeding: widen `stintSeed` (`telemetry.ts` `recordedStints`, `analysis-pipeline.ts`, `CarTracker.seed`) to carry, per car, the last stint number, the distinct `car_occupancy.driver_id`s and the stored start.
- `contracts/browser-feed.md`: the two fields.

Tests: `car-history` (pace laps, non-race, first lap late, position 0, set once), `car-tracker` (fields reach the field; seeded values survive), writer (does not overwrite), integration (restart reads them back).

## 2. Class table maths (frontend, pure)

`routes/race-control/insights-class.utils.ts`: `classRows(race)` for the hero's class, ordered as `standings`.

- drivers seen, best, `paceAvg`, start − current class position (with "since L14" when `lap > 1`);
- distance: `gapLabel` rules from `battle.utils.ts`, by progress difference;
- trend: the cases in the design. Seconds to contact = progress difference × `referenceLapTime(hero)`; laps = that ÷ |difference of `paceAvg`|; "Not before the finish" when above `lapsRemaining`, or `timeRemaining ÷ hero.paceAvg`;
- outside a Race: no +/− and no finish check.

Tests: every trend case, unknown averages, a car over a lap away, unclassified cars, both race-length kinds.

## 3. The drawer's three tabs; remove the charts

- `insights-drawer.tsx`: tabs Team, Drivers, Class. Class renders `classRows`. Team and Drivers say "Loading…" until step 6.
- Delete `models/insights.model.ts` and its test, the pin menu, the live-explore wiring, and `pickLabels` in `LinesView` / `ResultView` if nothing else uses it. Keep `relativeTo` and the Data Explorer examples.
- The followed car's row is highlighted and scrolled into view (`rowScrollTop`); the table scrolls sideways at phone width.
- `apps/frontend/AGENTS.md`: replace the drawer's section.

Tests: `insights-drawer.test.tsx` rewritten; `race-control.test.tsx` still passes.

## 4. Drive-through settings (server)

- Migration: table `session_incident_limits` (`session_key` PK and FK cascade, `first_at`, `every_n` null, `dq_at` null).
- `dao/incident-limits.dao.ts`, registered in `dao/index.ts`.
- `PUT /api/v1/sessions/:key/incident-limits` in `handlers/sessions.ts`, body `{ carIdx, firstAt, every, dqAt }` or `firstAt: null` to clear. Same access check as `/:key/laps`. Positive integers; `dqAt > firstAt`. 503 when the database cannot take it.

Tests: handler (validation, refusal, 503), integration (write, read, clear).

## 5. Team report (server)

- `packages/types/src/team-report.ts`: `TeamReport { laps, projectedLaps, fairShare, incidents, limits, drivers[] }`; unknowns are null. A pure `teamReportOf(input)` beside it holds the maths.
- Inputs: laps and stints (`LapsDao.forCar`), `car_incidents`, occupancy names, limits, session times, the live field (`lapCompleted`, lap total or laps remaining) and the team counter.
- Team counter: `IncidentTracker` exposes its last `team` value and car index; `CarTracker.teamIncidents(carIdx)` returns the largest, or null. Total = the larger of the counter and the recorded sum; the difference is "Unassigned".
- Incidents per stint: by record time within the stint's `started_at`–`ended_at`.
- Driver statistics: pace-valid laps; σ null below 2.
- Unrecorded laps = `lapCompleted` − recorded laps, never below 0.
- Fair share without a schedule: `ceil(projected / driversSeen × 0.25)`; projected = lap total if lap-limited, else `lapCompleted + time left ÷ (elapsed ÷ lapCompleted)`.
- With a linked schedule the caller belongs to (`linkState = 'linked'`, same `session_base` and `car_idx`, newest `linked_at`, Race session): take value, driver count, projected laps, opt-outs and warnings from `ScheduleForecasts.forecastFor`. Match its members to drivers by iRacing id, as the actuals do.
- Warning rules: none while unrecorded laps ≥ what the driver needs; race-only figures null outside a Race.
- Next threshold: `firstAt + k × every`; warning at 4 or fewer to go; `dqAt` passed is its own state.
- `GET /api/v1/sessions/:key/team?carIdx=N`, same access and 503 as `/:key/laps`.
- `Docs/Specs/contracts/team-report.md`, listed in `AGENTS.md`.

Where the two design rules collide (a linked schedule and unrecorded laps), the schedule's numbers win, so both pages agree; the unrecorded row still shows and still holds back warnings.

Tests: `teamReportOf` for each rule above; handler; integration.

## 6. Team and Drivers tabs (frontend)

- `services/team-report.service.ts` (as `laps.service.ts`), including the settings write.
- `models/team-report.model.ts`: fetch every 10 s while the drawer is open and the tab visible, one request at a time; refetch on session or car change (dropping the old result) and after a save; keep the last result on failure and mark it stale.
- The two tables and the settings form, per the design's sketches.

Tests: model (timing, stale, car change), both tabs, the form's errors.

## 7. Verify

- `npm run build && npm run typecheck && npm run lint && npm test`, with `DATABASE_TEST_URL` for the integration suites.
- Run the server with `npm run sim -- --laps 10 --pit-lap 4`; screenshot the three tabs at desktop and 390 px.
- Not checkable in the sim: whether the team counter updates with the driver out of the car. Say so in the handover.
