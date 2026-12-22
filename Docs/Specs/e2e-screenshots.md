# Design: screenshots from the e2e suites

**Status:** implemented 2026-12-22 on `feat/e2e-screenshots`.
**Builds on:** `apps/frontend/e2e/AGENTS.md` (the suites, fixtures, projects and `TAGS.screenshots`), `Docs/Specs/schedule-live-view.md` (Race Control's Schedule view), `Docs/Specs/schedule-off-plan.md` (drift and the off-plan state), `Docs/Specs/race-control-spotter-view.md` (the Spotter).
**Scope:** `apps/frontend/e2e/`, `apps/frontend/playwright.config.ts`, `apps/frontend/package.json`, `Docs/screenshots/`, and two options in `scripts/simulate-session.mjs` (§3, 005). No app code.

## Intent

Images of the app in use, for introducing it to the team: the Schedule Planner while a team signs up, Race Control's Schedule view on a race that has fallen behind its plan, and the Spotter mid-race. They come from the e2e stack, so they show real data through the real server and can be taken again whenever the views change.

## Decisions

| Question           | Decision                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Where they go      | Committed to `Docs/screenshots/`, regenerated on demand.                                                                                    |
| Viewports          | Desktop (1440×900 at 2×) for all three views; phone (390×844 at 3×) for the Planner and the Spotter only.                                   |
| What is captured   | The viewport, not the full page.                                                                                                            |
| The Planner's data | A new schedule of Jordan's (the test account), so the owner's controls show; reusable by later suites.                                      |
| The Schedule view  | Sebring 12 Hours, the existing Live race, gains a second repair and goes off plan, so the Incident card and Ways to adjust show.            |
| The Spotter's data | The simulator drives Sebring while the shot is taken, with the options it already has: one GT3 class, 20 cars. Multi-class is out of scope. |
| Structure          | One suite per view in `e2e/Screenshots/`, and a `screenshots-phone` project beside `screenshots`.                                           |
| CI                 | The screenshot projects exist only when `E2E_SCREENSHOTS=1` is set, so CI and a plain `npm run e2e` never run them.                         |

## 1. Fixtures

### Spa 8 Hours (new)

Seeded in `Fixtures/database.sql` with the existing `pg_temp` helpers, change history included, and exported from `Fixtures/schedules.ts` as `SCHEDULES.planner` with its `name`, `slots` (8), `driversFilled` (5) and `spottersFilled` (3).

| Setting      | Value                                                                                |
| ------------ | ------------------------------------------------------------------------------------ |
| Name / event | Spa 8 Hours / Circuit de Spa-Francorchamps, GT3                                      |
| Owner        | Jordan                                                                               |
| Status       | `signup_open` (created as `draft`, then opened, as the app writes it)                |
| Starts       | `date_trunc('day', now()) + 10 days 13 hours`                                        |
| Duration     | 480 min, 60 min stints (8 slots), lap time 138 000 ms                                |
| Invite token | `e2ePlannerInviteToken0`                                                             |
| Members      | Jordan `#60a5fa`, Alex `#fb923c`, Priya `#86efac`, Tom `#e879f9`, joined by invite   |
| Availability | Alex: hour 1 hard. Priya: hours 5 and 6 hard. Tom: hours 7 and 8 soft. Jordan: none. |
| Preferences  | Jordan: hours 18–20 in `America/New_York`, 2 target stints                           |
| Drivers      | Slot 1 Jordan, 2 Alex, 3 Priya, 4 Tom, 5 Jordan                                      |
| Spotters     | Slot 1 Tom, 2 Priya, 3 Jordan                                                        |

Each position is its own `set_position` write, by the member who took it. Slots 6 to 8 have no driver; slots 4 to 8 have no spotter. None of the filled positions conflicts with a member's hard availability.

### Sebring 12 Hours (changed)

- **Alex's stop becomes a confirmed repair.** Stint 2 ends in a 480 s stop with 440 s of repairs left at entry (35 s optional), after a contact incident 1 200 s into the stint: `car_incidents` +4 on the stint's tenth lap (`first_lap + 9`), and `race_events` `hero:status_change` racing → off_track 5 s later, back to racing 30 s after that, as Priya's.
- **Priya's repair grows** from 240 s to 660 s, with 620 s of repairs left at entry.
- **The race clock** moves from 3 h 10 m (11 400 s) to 3 h 27 m (12 420 s) in. Stints 1 to 3 then take 11 590 s (Jordan 3 555, Alex 3 990, Priya 4 045); Tom has been in the car since 11 590 s and has completed **6** laps.
- **The resulting forecast:** slots 1 to 3 took 790 s more than planned, and the running slot's remaining laps at the observed lap time add a little more, so the race strip reads **"Off plan · Behind plan +15 min"**, past the 10 min threshold. The Incident card shows Priya's repair (11 min of the 10 min threshold), and Ways to adjust offers "Keep Tom Becker in the car". Suite 004 asserts "Off plan", "Behind plan" and both panels.
- `scripts/e2e-prepare.mjs` needs no change: it builds the Redis checkpoint from the open stint as the fixture leaves it.
- Suites 001 (slot 4 running, Tom in the car) and 002 (reads the race as it stands) need no change, and must still pass.

The fixture's header comment and `e2e/AGENTS.md` (Fixtures: "the Live race is always 3 h 10 m in") are updated to match.

## 2. Projects and output

### `playwright.config.ts`

- The `screenshots` project, and a new `screenshots-phone`, are in `projects` only when `process.env.E2E_SCREENSHOTS === '1'`. Without it, a run has no screenshot project at all, so CI and `npm run e2e` never run these suites or touch `Docs/screenshots/`.
- `screenshots`: Desktop Chrome, viewport 1440×900, `deviceScaleFactor: 2`, signed in, `grep: screenshots`, depends on `setup`.
- `screenshots-phone`: the `phone` project's settings (390×844, `deviceScaleFactor: 3`, `isMobile`, `hasTouch`), signed in, `grep: screenshots`, depends on `setup`. A screenshot run uses one worker (`workers` in `playwright.config.ts`), so two simulators never drive Sebring at once. It does not depend on `screenshots`: Playwright runs a dependency in full, whatever `--grep` says, so one suite could not be run alone.
- `apps/frontend/package.json` gains `"e2e:screenshots": "E2E_SCREENSHOTS=1 playwright test --project screenshots --project screenshots-phone"`.

### `e2e/Utilities/screenshots.ts`

`capture(page, testInfo, view)` writes `Docs/screenshots/<view>-<desktop|phone>.png` (the suffix from the project name) with `page.screenshot({ animations: 'disabled', caret: 'hide' })`, viewport only, and attaches the same image to the report (`testInfo.attach`).

| File                                | Suite |
| ----------------------------------- | ----- |
| `schedule-planner-desktop.png`      | 003   |
| `schedule-planner-phone.png`        | 003   |
| `race-control-schedule-desktop.png` | 004   |
| `spotter-desktop.png`               | 005   |
| `spotter-phone.png`                 | 005   |

## 3. Suites

Each is in `e2e/Screenshots/`, tagged `TAGS.screenshots` only (it verifies nothing; `e2e/AGENTS.md`, Test Tags), one suite per file. Every wait is a web-first assertion on what the user sees, with a message naming what did not appear, so no shot is taken half-loaded.

### 003 Schedule Planner Screenshots

1. Open Spa 8 Hours' schedule page (`scheduleIdOf`, then `/schedule/<id>`): the four members are in the Team table and slot 5 shows its driver.
2. On a phone, scroll the Signup panel's top to the top of the screen (the panels stack, and Setup would fill the shot; `scrollToTopOnPhone` in `Utilities/screenshots.ts`); capture `schedule-planner`.
3. Open Daytona 24 Hours' schedule page (`SCHEDULES.largeTeam`: Jordan's, signup open, 24 h in 2 h stints, eight members with the app's first eight palette colours, five with availability, 6 of 12 drivers and 4 spotters signed up): the eight members are in the Team table and slot 6 shows its driver.
4. As step 2; capture `schedule-planner-large-team`.

The large team needs four more teammates in the fixture: Marco Rossi, Sofia Lindqvist, Kenji Watanabe and Lena Fischer (iRacing 900005–900008).

### 004 Race Control Schedule Screenshots

Desktop only: its first step calls `test.skip(testInfo.project.name === 'screenshots-phone', …)`.

1. Open `/race-control?view=schedule` and pick Sebring 12 Hours (`chooseLiveSchedule`, `Utilities/race-control.ts`): the race strip reads "Off plan" and "Behind plan", the Incident panel shows in Now's place above Plan vs forecast, and Ways to adjust below it.
2. Capture `race-control-schedule`.
3. Start a real-speed drive of Bathurst 12 Hour (`SCHEDULES.liveOnPlan`), under its own client id, so its telemetry is Live rather than Stale; `afterAll` stops it.
4. Pick Bathurst 12 Hour: the telemetry reads Live, the strip "On plan", slot 5 has its driver in the car, and there is no Incident or Ways to adjust panel.
5. Capture `race-control-schedule-on-plan`.

Bathurst 12 Hour is a second Live race in the fixture: Jordan's, the same four members, 60 min stints, green flag 4 h 15 m ago, four 29-lap stints with 40 to 48 s stops (on plan, about +3 min), Jordan 6 laps into slot 5, on session 90000002:0, car 7. With two Live races Race Control shows neither until one is picked, so suites 001, 002, 004 and 005 pick theirs.

### 005 Spotter Screenshots

`Utilities/simulator.ts` gains `startDrive(drive): { finished: Promise<void>; stop(): void }`, which spawns the simulator and returns at once; `driveLaps(drive)` becomes `startDrive(drive).finished`, so suite 002 is unchanged. `Drive` gains optional `raceTimeLeftS` (default 12 h, passed as `--race-time`), `cars` (default `carIdx + 1`), `speed` (default 25), `rivalPits`, `yellowLap`, `incidentLap`, `fuel`, `tank` and `burn`, each passed as the simulator's flag of the same name. A `stop()` resolves `finished` rather than rejecting it. The suite's `afterAll` calls `stop()`, so a failed run leaves no simulator publishing.

The drive: Sebring's subsession, car 12, Tom (900004), from the race's next lap (read from the actuals, as suite 002 does), with the race's real time left (`raceEnd` from `GET /schedules/:id/forecast`, through `Utilities/schedules.ts`' `forecastOf`), so the session bar does not count down a fresh 12 h. `--cars 20` (our car P13 of 20), `--rival-pits`, `--yellow-lap 2`, `--incident-lap 3`, `--tank 104 --fuel 70 --burn 3.1`, 12 laps at `--speed 10` (12.5 s a lap).

1. Read the race as it stands and start the drive.
2. Open `/race-control?view=spotter`: Ahead / Behind shows, the Pit plan has no "Missing:" line (fuel per lap needs a completed green lap), the Events feed holds at least 5 events, and the panels are not dimmed (no `data-dim`, the telemetry is fresh).
3. Capture `spotter`.

The phone run reads the race again and continues it from where the desktop drive stopped.

The team's car is Tom Becker in #12, as the fixture has it: the simulator gained `--player-name` and `--car-number` (defaults "Sim Driver" and 7; a rival that would share the player's number takes `10 + --cars`), passed as `Drive.driverName` and `Drive.carNumber`. This is the one change to `scripts/simulate-session.mjs`.

Known limitations, all from the simulator (fixes belong there, as follow-ups): the Events feed's times count from the drive's start, not the race's; the field is "Rival N" at even 1.5 s gaps; the weather reads Air 0 °C.

## 4. Verification and docs

- The screenshot suites fail if a view never reaches its staged state, so a passing run shows the staging worked.
- A full `npm run e2e` (desktop and phone) passes, suites 001 and 002 included, and runs no screenshot suite.
- `npm run typecheck` in `apps/frontend` (it checks `e2e/`) and `npm run lint` pass.
- The five images are looked at before they are committed.
- `e2e/AGENTS.md`: the `Screenshots/` suites, `npm run e2e:screenshots` and `E2E_SCREENSHOTS`, the `screenshots-phone` project, Spa 8 Hours and Sebring's second repair in Fixtures, and the race clock.
- `Docs/screenshots/README.md`: one line per image, what it shows, and how to regenerate them.

## Out of scope

A multi-class field in the simulator, theme variants, full-page captures, and screenshots in CI.
