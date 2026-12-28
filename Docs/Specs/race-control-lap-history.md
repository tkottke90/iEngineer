# Design: lap history in the Pit plan

**Status:** Implemented 2026-12-22 on `feat/race-control-lap-history`, with the results and deviations at the end. Closes #49.
**Scope:**

- `apps/server`: a laps route and its DAO.
- `packages/types`: the `SessionLaps` type.
- `apps/frontend`: the Pit plan's tabs, the Laps tab, its model and service.
- `apps/frontend/e2e`: a User Workflow suite, a screenshot, and richer seeded laps.

**Builds on:**

- `Docs/Specs/race-control-pit-plan.md` (the Pit plan) and `Docs/Specs/race-control-spotter-view.md` (the Spotter).
- `Docs/Specs/session-bindings.md` (who sees which session and car).
- `Docs/Specs/live-views.md` (`LiveScope`).
- `Docs/Specs/e2e-screenshots.md` (screenshot suites).

## Intent

Race Control shows the fuel average, the pace and the pit call, but not the laps behind them. An engineer cannot see which laps the averages count, why a lap was left out, or how each driver's stints compare. The retired hub showed our last 12 laps; this brings that back, for the whole session and grouped by stint, so the team can look back over a long race.

## Decisions

| Question                 | Decision                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it lives           | A Laps tab in the Pit plan plate (`Plan \| Laps`), on the Spotter view.                                                                                           |
| Whose laps               | Our car only, the car the view follows when it is one of ours, as the Pit plan does. Comparing cars is out of scope.                                              |
| Where the laps come from | The server, for the whole session: a reload or a long race keeps its history. The live push's last 20 laps fill in between fetches, and every pushed lap is kept. |
| Shape                    | Grouped by stint, newest first; the open stint is expanded, earlier ones are collapsed.                                                                           |
| Counted or not           | A time that does not count for pace is dimmed; so is a fuel figure that does not count for fuel. A Note column says why. Screen readers hear the state.           |
| Stint averages           | Each stint's header gives its average counted lap and fuel per lap.                                                                                               |

## Non-goals

- Other cars' laps, or comparing cars: they belong elsewhere (the Data Explorer).
- Editing or excluding laps by hand.
- Fuel units other than litres: the app has no unit preference.
- Finished events: Race Control is live only, though the route serves any session the caller can see. The live
  event's earlier sessions are shown (`race-control-earlier-laps.md`).

## 1. Server

### `GET /api/v1/sessions/:key/laps?carIdx=N`

In the sessions router (`src/handlers/sessions.ts`), beside `/:key/events`. Signed-in only.

- **Access.**
  - `requireSession` first, so a session the caller cannot see answers 404.
  - `carIdx` must be one of the caller's cars in that session (`access.cars`; `'all'` for an admin). Any other car also answers 404, as a missing session does. Fuel is car data (`Docs/Specs/session-bindings.md`), so another team's laps are never served.
- **Query.** `carIdx` is required, an integer ≥ 0, validated with zod (`ZodQueryValidator`); anything else is 400.
- **Response.** The whole session for that car in one response, oldest first:

  ```ts
  // packages/types/src/session-laps.ts
  export interface SessionLapStint {
    stintNo: number;
    driverId: string | null;
    /** The driver's latest name in `car_occupancy`; null when unknown. */
    driverName: string | null;
    startLap: number | null;
    /** null while the stint is open. */
    endLap: number | null;
  }

  export interface SessionLap {
    lap: number;
    /** Seconds. */
    lapTime: number | null;
    /** Litres. */
    fuelUsed: number | null;
    validForPace: boolean;
    validForFuel: boolean;
    exclusions: LapExclusion[];
    driverId: string | null;
  }

  export interface SessionLaps {
    sessionKey: string;
    carIdx: number;
    stints: SessionLapStint[];
    laps: SessionLap[];
  }
  ```

  - `laps` comes from the `laps` table, `stints` from `stints`, and each driver's name from `car_occupancy` (the latest row for that driver in the session).
  - Null stays null, never 0.
  - An exclusion the type does not know is dropped (the database is a boundary).

- **Size.** A 24-hour race is about 900 laps, roughly 100 KB of JSON, so the route sends everything rather than paging. It returns at most the newest **2,000** laps and the stints that hold them.
- **Errors.** As the events route: 400 for a bad query, 404 for a session or car the caller cannot see, 503 when PostgreSQL is unavailable.

### `LapsDao`

`src/dao/laps.dao.ts`, built like `RaceEventsDao` and registered in `src/dao/index.ts` (`app.dao.laps`).

- `forCar(sessionKey, carIdx)` runs three collection queries (the `Db` builder the other DAOs use), joined in code:
  - the car's laps, newest 2,000, returned oldest first;
  - its stints;
  - its `car_occupancy` rows, for each driver's latest name.
- It runs on request only, never on the live path. Any failure becomes the route's 503 (`DataUnavailable`, `src/errors/http.ts`): the events route has none, and answers a database error with 500.

### Docs

`apps/server/AGENTS.md` (Analysis pipeline, beside `GET /api/v1/sessions/:key/events`) gains a line for the route.

## 2. Web app: data

### `services/laps.service.ts`

`fetchSessionLaps(sessionKey, carIdx, signal)`: `apiFetch<SessionLaps>` on the route. `ApiError` carries the status, which the model reads.

### `models/lap-history.model.ts`: `LapHistoryModel`

Created by the Pit plan and kept as long as it is. It holds:

- `status`: `idle` | `loading` | `ready` | `error` | `not-yours`;
- `fetched`: the last `SessionLaps`, or null;
- the session key and car it fetched for.

**The followed car** is the socket's `LiveScope` (`sessionKey`, `carIdx`). With no scope or no car, the model stays `idle`.

**When it fetches:**

- the first time the Laps tab is shown (nothing is fetched while only Plan has been shown);
- when the scope's session key or car changes;
- when a new stint starts: the race state hero's `stintNo` is newer than the newest fetched stint;
- when the socket reconnects;
- after a failure, while the Laps tab is shown: after 5 s, then 15 s, then every 30 s.

A fetch aborts the one before it (`AbortController`).

**Outcomes:**

- **404** → `not-yours`, with no retry until the scope changes;
- **503** or a network error → `error`, keeping any earlier `fetched`, and retrying;
- **success** → `ready`.

### `routes/race-control/lap-history.utils.ts`

Pure functions of plain data, unit-tested.

- **`mergeLaps(fetched, live)`.** The live laps (every lap seen in `strategy.laps`, our last 20 on each dashboard push; the model keeps the ones that roll off, until the car or session changes) overlay the fetched ones by lap number; a live lap wins. The result is ordered by lap.
- **`groupByStint(stints, laps)`.** Each lap goes to the stint with the latest `startLap` at or before it. A lap past every stint joins the newest (open) one. With no stints, every lap is in one group with no stint number and no driver. Groups come newest first, and laps within a group newest first.
- **`stintAverages(group)`.** Average lap time over the laps that count for pace, and fuel per lap over the laps that count for fuel. Each is null when no lap counts.
- **`noteOf(lap)`.** The exclusions in plain words, separated by commas: out lap, in lap, pit road, refuel, caution, session change, missing data, partial, outlier. "Pit road" is dropped when "in lap" or "out lap" is there. A counted lap has no note.
- **`countedLabel(lap)`.** "counts for pace and fuel", "pace only", "fuel only" or "not counted", for screen readers.
- **`trendText(trendPerLap)`.** "0.12 s/lap faster" for a negative trend, "slower" for a positive one, "steady" for zero, and `—` for null.

## 3. Web app: the Laps tab

### Tabs in the Pit plan

- The plate's title names the chosen tab, "Pit Plan" or "Lap Overview", with a `Plan | Laps` tab list beside it. The region stays labelled "Pit plan". The markup follows the Insights drawer's tabs: `role="tablist"`, `role="tab"` with `aria-selected`, `ht-navkey`. Each tab panel has `role="tabpanel"`.
- Plan is the default. The choice is remembered in this browser (`localStorage`, read and written inside try/catch; the page works without it).
- From `lg`, the chosen panel scrolls inside the plate, under the title and tabs, as the plan does today. On a phone it flows with the page.
- The plan's content moves unchanged into the Plan panel. The Laps panel is a new component, `lap-history.tsx`, so `pit-plan.tsx` does not grow.

### The Laps panel

**Summary line**, from `strategy.lapStats` (the server's last 10 counted laps for the average, last 5 for the trend):

```
Avg 1:42.6 · 9 clean laps · Trend 0.12 s/lap faster
```

It is hidden while there is no strategy.

**Stint groups**, newest first. Each is a native `<details>`:

- The newest stint is open on first render; older ones are closed. A stint the user opens or closes stays that way while the page is open.
- The `<summary>` reads `Stint 4 · Tom Becker · laps 61–82` for a closed stint, or `from lap 61` for an open one. A stint whose driver is unknown leaves the name out.
- After the summary: `avg 1:42.6 · 2.43 L/lap` (`stintAverages`), with `—` for either when null.

**Rows**, newest first within a stint, in a table with these columns:

| Column   | Shows                                                        |
| -------- | ------------------------------------------------------------ |
| Lap      | the lap number                                               |
| Time     | `formatLapTime`, dimmed when the lap does not count for pace |
| Fuel (L) | two decimals, dimmed when the lap does not count for fuel    |
| Note     | `noteOf(lap)`, in small muted text that wraps                |

- Each row carries `countedLabel(lap)` as visually hidden text.
- Unknown values show `—`.

**States:**

| When                     | The panel shows                                                                  |
| ------------------------ | -------------------------------------------------------------------------------- |
| Loading, no laps yet     | "Loading laps…"                                                                  |
| Loading, live laps known | the live laps, grouped as above                                                  |
| Ready, no laps           | "No completed laps yet"                                                          |
| `not-yours`              | "Laps are shown for your car"                                                    |
| `error`                  | the live laps (or earlier fetched ones), with "Older laps unavailable, retrying" |
| No followed car          | "Follow your car to see its laps"                                                |

Stale telemetry needs nothing extra: the Spotter grid's dimming covers the plate.

## 4. Tests

### Server (Mocha, Chai, Sinon, tagged by type)

- **`LapsDao` (unit):** the queries, order and cap, with a stubbed collection builder; rows mapped with nulls kept; unknown exclusions dropped.
- **`LapsDao` (integration, a case in `test/integration/persistence.test.ts`, skipped without `DATABASE_TEST_URL`):**
  - laps and stints for one car only, oldest first;
  - drivers' names from `car_occupancy`;
  - the open stint's null end lap;
  - the 2,000-lap cap.
- **The route (orchestration):** a session the caller cannot see gives 404; a car that is not theirs gives 404; an admin may read any car; a missing or bad `carIdx` gives 400; the DAO failing gives 503; the response body is as above.

### Web app (Vitest)

- **`lap-history.utils`:**
  - every function above: stint boundaries, a lap past every stint, no stints;
  - live laps winning a merge;
  - averages that leave out uncounted laps;
  - "pit road" dropped from a note;
  - each counted label and trend wording.
- **`LapHistoryModel`:**
  - every fetch trigger, and none while only Plan has been shown;
  - abort on a newer fetch;
  - the backoff after a 503;
  - `not-yours` after a 404, with no retry.
- **The Pit plan and Laps panel:**
  - tab switching, `aria-selected` and the remembered choice;
  - dimmed cells with their hidden labels;
  - only the newest stint open;
  - each state in the table above.

## 5. E2E

### Fixture: richer seeded laps

In `Fixtures/database.sql`, the lap insert for both Live races (Sebring 12 Hours and Bathurst 12 Hour) changes. Stints, stops, timings and `completed_at` stay as they are.

- **Pace for each driver**, on top of the existing spread of a few tenths: Jordan −0.4 s, Alex +0.3 s, Priya −0.1 s, Tom +0.2 s against the race's lap time. The offsets roughly cancel out, so the forecast's working lap time (`lapsOf`, `actuals-queries.ts`) barely moves.
- **Fuel used for each driver**, with a small variation each lap: Jordan 3.05 L, Alex 3.15 L, Priya 3.10 L, Tom 3.20 L.
- **Exclusions.** Each of these laps counts for neither pace nor fuel:
  - each stint's first lap is an out lap (`out_lap`, `pit_road`), the race's first lap included, as the fixture already leaves it uncounted;
  - each finished stint's last lap is an in lap (`in_lap`, `pit_road`);
  - in Sebring, Alex's and Priya's contact laps (the seeded incident laps, `first_lap + 9` and `first_lap + 12`) are 6 s slow and marked `outlier`.
- **Docs:** the fixture's header comment and `e2e/AGENTS.md` (Fixtures) describe the lap data.
- **Guard:** suite 001 still passes, and suite 004's assertions still hold, so Sebring stays "Off plan" and Bathurst "On plan". Suite 004 is a screenshot suite, which a plain `npm run e2e` does not run: it is run on its own (§6).

### Suite 008: Race Control Spotter (User Workflow)

`UserWorkflow/008-RaceControlSpotter.ts`.

- **Purpose:** verify that a team member can check the pit plan and look back over the team's laps, stint by stint, from the Spotter.
- **Tags:** `TAGS.UserWorkflow`, `TAGS.Smoke` (it changes no data).
- **Runs:** in `desktop` and `phone`, with no simulator: the laps come from the seeded race.

| Step                                         | Expected outcome                                                                                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open the Spotter and choose Sebring 12 Hours | The Pit plan shows, with the Plan tab selected                                                                                                                    |
| Choose the Laps tab                          | Stint 4 (Tom Becker) is open with its laps, newest first; stints 3, 2 and 1 (Priya Natarajan, Alex Moreau, Jordan Hayes) are listed closed, each with its average |
| Open Stint 2                                 | Alex's laps show: the out lap's note reads "out lap", the in lap's "in lap", and the contact lap's "outlier"                                                      |
| Reload the page                              | The Laps tab is still selected, and the stints are back                                                                                                           |
| Choose the Plan tab                          | The plan shows again                                                                                                                                              |

The selectors are semantic: the tabs by role and name, each stint by its summary text, and rows in the table by role.

### Screenshot: suite 005 (Spotter Screenshots)

- After its `spotter` capture, the suite chooses the Laps tab. On a phone it scrolls the Pit plan to the top (`scrollToTopOnPhone`).
- It waits for Tom's stint to show laps from the drive, then captures `spotter-laps`.
- Tom's open stint then holds the drive's live laps, with fuel used and the yellow-flag and incident laps, above the seeded stints and their averages.
- The suite's `purpose` gains the lap history.
- New images: `Docs/screenshots/spotter-laps-desktop.png` and `spotter-laps-phone.png`, each with a line in `Docs/screenshots/README.md`. They are looked at before they are committed.

## 6. Delivery

One commit per step, each green:

1. The `SessionLaps` type, `LapsDao`, the route and their tests; the route in `apps/server/AGENTS.md`.
2. The service, the model and the utils, with tests.
3. The tabs and the Laps panel, with tests.
4. The fixture's laps, suite 008, the screenshot step in suite 005, the images, and the e2e docs.
5. This spec's status and results.

Gates:

- `npm run build && npm run typecheck && npm run lint && npm run format:check`.
- `npm test`.
- The server's laps integration test against a disposable database.
- `npm run e2e` (desktop and phone): suites 001, 002, 006 and 008.
- `npm run e2e:screenshots -- --grep "Spotter Screenshots"` for the new images.
- `npm run e2e:screenshots -- --grep "Race Control Schedule"` for the fixture guard (§5). It rewrites suite 004's images; they are kept only if they changed, after looking at them.

## Results

| Check                                                                   | Result                                                                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `npm run build`, `typecheck`, `lint`, `format:check`                    | Pass                                                                                                       |
| `npm test`                                                              | Pass: server 3,710; web app 1,907 (38 for the model and utils, 13 for the panel, 5 for the tabs); the rest |
| The laps integration case, on a disposable `iracing_engineer_laps_test` | Pass                                                                                                       |
| `npm run e2e`, desktop and phone                                        | 9 passed: suites 001, 002, 006 and 008                                                                     |
| Suite 004 (the fixture guard)                                           | Pass: Sebring "Behind plan +15 min" (2:05.2 observed, from 2:05.0), Bathurst on plan                       |
| Suite 005                                                               | Pass; `spotter-laps-desktop.png` and `spotter-laps-phone.png` looked at and committed                      |

Suite 004's rewritten images were not kept: the forecast's figures did not change, and the run caught the header as Stale (no telemetry was flowing).

Two failures in `persistence.test.ts` predate this work: "fill in a session's identity from a later session_start" (known, `Docs/Specs/server-migration-gate.md`) and the race-events paging case, which calls the events route with no signed-in user, so the session check throws and the route answers 500.

## Deviations

- **503.** The spec said "as the events route", but that route has no 503: it answers a database error with 500. The laps route uses a new `DataUnavailable` (503, message shown, `code: 'unavailable'`).
- **Three queries, not two SELECTs.** The DAOs use the `@prisma/orm-postgres` collection builder, not SQL strings, so stints and driver names are joined in code.
- **The integration case** is in `persistence.test.ts`, which already holds the sessions router's database cases and the setup they share.
- **`LAP_EXCLUSIONS`** (`packages/types/src/analysis.ts`) is new: `LapExclusion` was a type only, and the DAO needs a list to drop unknown values.
- **A new stint waits 2 s** (`STINT_SETTLE_MS`) before the refetch: the stint is seen at the pit exit, about when its row is written.
- **A retry counts when it runs**, so a retry cancelled by hiding the tab does not lengthen the next wait.
- **Tabs** use the overlay editor's underlined tab style, not `ht-navkey`, whose selected state is `aria-pressed` (not valid on a `tab`).
- **The plan stays mounted** (hidden) while Laps is shown: it records the measured pit loss as laps come in.
- **Suite 008 runs without a simulator** as designed: the restored session is enough for the Spotter to show the Pit plan.
- **`SCHEDULES.live.stintDrivers`** names Sebring's stint drivers, so suite 008 takes them from the fixtures.
- **A stint's averages** follow its title after a space (screen readers read the summary as one run) and wrap as one, not mid-figure.
