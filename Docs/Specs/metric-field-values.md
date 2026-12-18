# Design: Metric values across the field

**Status:** Implemented 2026-12-18 (see Results).

**Scope:**

- `apps/frontend`: session and car-or-driver pickers on the Metrics page, live values, and a Field page per metric.
- `apps/server`: one field, `yourCar`, on the session targets route.

**Builds on:**

- `Docs/Notes/data-explorer.notes.md`, "Data Explorer - Metric Values Across the Field" (priority 6): the hub's `/metrics` page this brings over;
- `Docs/Specs/metric-builder.md`: the Metrics page and saved metrics;
- `Docs/Specs/live-session-charts.md` and `contracts/explore-api.md`: the explore engine, groups, live results;
- `contracts/metrics-api.md`: `evaluate` with `car` or `driver`, and the session targets.

## Intent

A user reads a metric for any session they raced, for any car or driver in it, and compares it across the whole field, live while the session runs. The hub's `/metrics` page did this; the server's Metrics page shows only the user's own car in the newest session.

## Non-goals

- A matrix of every metric against every car (rejected layout B).
- New metric semantics: values are the metrics' own (the list) or the explorer's (the Field page).
- Comparing sessions on one Field page.

## Decisions

- **All four of the hub's abilities:** any recorded session, any car or driver, the whole field side by side, live refresh.
- **Where (layout A):** pickers on the Metrics page, and a Field page per metric. Rejected:
  - a field matrix (B);
  - only a link into the Data Explorer (C).
- **Field rows** are cars or drivers, with a toggle (by car by default).
- **A series** shows as **lines** or a **table** of each line's latest point, with a toggle.
- **Classes:** a class picker, defaulting to the followed car's class.
- **Approach A: the Field page uses the explore engine.** The metric's query is grouped by car or driver: one SQL for the whole field, the shared cache, `explore:changed`, and the explorer's views. The list keeps the metrics' `evaluate`, per metric and target.
  - Rejected: one `evaluate` per car (B). Up to 60 requests per refresh, and no shared cache.
  - Rejected: a new grouped route on the metrics side (C). A second grouped compiler beside the explorer's.

## 1. The Metrics page

**Pickers** above the "My metrics" and "Built-in" sections replace the fixed "Values: <session>, your car" line.

- **Session:** the caller's sessions, newest first (`GET /api/v1/metrics/sessions`), the live one marked "(live)". It defaults to the live session, else the newest.
- **For:**
  - "Your car" first;
  - then, from `GET /api/v1/metrics/sessions/:key/targets`, the session's cars ("#23 Apex Racing · GT3") and its drivers (by name), in two groups.

  A new session resets it to "Your car".

- **The URL** holds both: `?session=902:0&car=7` or `&driver=123`. "Your car" and the default session leave them out.

**Values.**

- "Your car" keeps `?target=mine`. A car or driver uses `evaluate?session=…&car=…` or `&driver=…`.
- Values are evaluated four at a time, as today.
- A car that is not the caller's gives no data for car-data metrics, as the server answers.

**Live.**

- **While the picked session is live,** the page joins its `explore` room (`explore:subscribe`). A live pill sits beside the pickers.
- **On `explore:changed`,** a kind has moved when its version is above the previous signal's. The page evaluates again only the metrics whose query reads a moved kind (`kindsOf(definitionToQuery(def))`), and sample-based ones at most every `sampleRefetchMs`. Values change in place, without a loading flash.
- **`joined`** (joining or re-joining after a reconnect) evaluates every metric once.

**Field →.** Each metric (yours and the built-ins) links to `/data-explorer/metrics/<id>`, carrying the session and the car or driver.

## 2. A metric's Field page

**Route:** `/data-explorer/metrics/:id`, inside `DataExplorerLayout` with the Metrics tab lit.

**Header:**

- "← Metrics" (back to the list with the same session and target);
- the metric's name, description and `metrics.<slug>.<alias>`;
- the live pill.

**Pickers.**

- **Session and For:** as on the Metrics page, carried in the URL. The For pick is the followed row or line.
- **Class:**
  - "All classes", then the session's classes;
  - it defaults to the followed car's class: the target car's, the target driver's car's, else `yourCar`'s;
  - with one class in the field, or no followed car, the default is "All classes".
- **By car / By driver:** the query's group (`groupBy: ['car']` or `['driver']`). By driver, the followed row is the target driver, or the drivers of the followed car.

The URL holds `class=` and `by=driver` when not the default.

**A value metric** (no axis) is a ranked table.

- **Columns:** rank, car (`#23 Apex Racing`) or driver, value (the explorer's formatting and units) and samples.
- **Rows:**
  - the followed row is highlighted;
  - "No data" rows come last, never as 0;
  - the order is lowest value first, and clicking the value header flips it.
- **Up to `maxRows`** (200): the whole field.

**A series metric** (an axis) has a **Lines / Table** toggle (`view=table` in the URL).

- **Lines:**
  - the explorer's `LinesView`, one line per car or driver, the explorer's default 10 by overall value;
  - the followed line is always drawn: when the result lacks it, a second query for that car (`filter.cars: [carIdx]`) or driver (`filter.driverId`) supplies it, and it is added;
  - the followed line is named "(followed)" in the legend.
- **Table:** each line's latest point (its x and value), ranked as above, with the same lines.

**Footer:** the explorer's notes (lines cut, car data shown for your cars only, the run time), and "Open in Data Explorer ↗" with the same query.

**Live:** the explorer's `ExploreModel` and `useExploreLive`: a refetch when a kind the query reads moves on, the pill, and a hidden tab paused.

## 3. The parts

**Server.** `GET /api/v1/metrics/sessions/:key/targets` gains `yourCar: number | null`, the caller's car in that session (`callerCar` in `entities/session-access.ts`: their binding, else their live view). The rest of the answer is unchanged.

**`services/metrics.service.ts`.**

- **`targets(sessionKey)`** returns `{ cars, drivers, yourCar }`, parsed defensively:
  - `cars`: `{ carIdx, carNumber, teamName, carClassId, carClassName }`;
  - `drivers`: `{ driverId, driverName, carIdxs }`.
- **`evaluateFor(id, sessionKey, target)`:** the target is `'mine'`, `{ car }` or `{ driver }`. It replaces `evaluateMine`.

**`models/metric-list.model.ts` (`MetricList`)** gains:

- **state:** `session` and `target` from the URL, the sessions list and the session's targets;
- **values** for the picked target;
- **live refresh** on `exploreSignals` (`services/explore-live.service.ts`), keeping the previous signal's versions to see which kinds moved.

**`models/metric-field.model.ts` (`MetricField`).**

- **The metric:** `metricsApi.get`, and the session's `targets`.
- **State:** `session`, `target`, `by`, `carClass`, `view`, `ascending`.
- **`query()`:** `definitionToQuery(def)` with:
  - `sessions: [session]`;
  - `groupBy: [by]`;
  - `filter.carClass` when a class is picked.
- **`followed`:** the target car, else `yourCar`; a driver for a driver target.
- **Runs** through one `ExploreModel`, so refresh, the live state and errors behave as in the explorer.
- **The followed line:** an extra query when a series lacks it.
- **`tableRows`:** rows, or each line's last point, sorted with "No data" last.

**Routes.**

- `routes/data-explorer/metrics-page.tsx`: the pickers, the pill and the Field links.
- New `routes/data-explorer/metric-field-page.tsx`. It reuses `LinesView`, `ResultFooter`, `LivePill`, `useExploreLive` and the Metrics page's table styles.
- `app.tsx` registers `/data-explorer/metrics/:id`.

## 4. Errors, testing and rollout

**Errors.**

- **A session the caller cannot see** (a stale link): the targets call answers 404. The page says "Session not found" and opens the newest session.
- **A metric that is gone:** the Field page says "That metric no longer exists", with a link back.
- **Targets that do not load:** "For" offers "Your car" only, and the class picker is hidden.
- **No car of the caller's in the session:**
  - **The list:** "Your car" values are no data.
  - **The Field page:** nothing is highlighted, and the class is "All classes".
- **A run that fails:** the explorer's error text. A refresh that fails keeps the result, and the pill says "Couldn't refresh".

**Server tests.** `targets` returns `yourCar`: the bound car, the live-view car, or null.

**Frontend tests.**

- **The service:** `targets` parsing, and `evaluateFor` for each kind of target.
- **`MetricList`:**
  - the URL's session and target;
  - evaluating for a car or a driver;
  - the target resetting with a new session;
  - live: only metrics whose kinds moved, samples at most every `sampleRefetchMs`, `joined` refreshing all.
- **`MetricField`:**
  - the query for a value and a series;
  - by car or by driver;
  - the class filter and its default;
  - the followed car from the target or `yourCar`;
  - the extra query for a missing followed line;
  - the table from rows and from each line's last point;
  - sorting, with "No data" last.
- **The pages:**
  - the pickers and the URL;
  - the Field link;
  - the highlighted row;
  - the Lines / Table toggle;
  - the error states;
  - the live pill.

**End to end.**

- **Setup:** a fresh `*_test` database, a throwaway Redis, the real server, Vite and Chrome. A simulated four-car session has Jane's car in third place and a pit stop. The simulator has one class (GT3), so the class filter is left to the tests. She has a saved value metric (fuel per lap) and a saved series (pace by lap).
- **Checks:**
  - **The Metrics page:** a past session and a rival car give that car's values. Fuel is no data, as car data.
  - **The Field page, value metric:**
    - ranked, with her row highlighted;
    - the class picker on "All classes" (one class in the field);
    - By driver splits the rows.
  - **The Field page, series metric:** lines with Jane's always drawn; Table ranks the latest laps.
  - **Live:** both pages update while the session runs.
  - **Pages:** no page errors; at 390 px no sideways page scroll.

  Everything created is dropped afterwards.

**Rollout:** no migration and no config.

**Docs:**

- `contracts/metrics-api.md`: `yourCar` on the targets route;
- `apps/frontend/AGENTS.md`: the pickers, the Field page and their models;
- `Docs/Notes/data-explorer.notes.md`: priority 6 done.

## Results

Implemented on `feat/metric-field-values` in three steps (`74fdbc2` `yourCar`, `4aa2c18` the Metrics page, `20612dc` the Field page), with `contracts/metrics-api.md` updated.

**Tests.**

- **Pass:** 3,119 server unit tests and 1,432 frontend tests.
- **Server:** `targets` gives `yourCar` as the bound car, the live-view car, or null.
- **Frontend:**
  - **The services:** `targets` parsing and `evaluateFor`'s targets.
  - **`MetricList`:**
    - the URL's session and target, and a session the caller lacks;
    - a car or a driver;
    - the target reset on a new session;
    - live: only moved kinds, the sample interval, `joined`, another session ignored.
  - **The pickers:** URL helpers, and `useLiveSignals` (hidden tab, then one `joined`).
  - **`MetricField`:**
    - the query by car or driver;
    - the class and its default;
    - the followed car from a car, a driver, or `yourCar`;
    - the followed line added only when missing;
    - ranking rows and lines' latest points, no data last;
    - not found, and a stale session.
  - **The pages:**
    - the pickers and the URL;
    - values for a car;
    - the Field links;
    - live re-reads;
    - the highlighted row and flipping the order;
    - by driver;
    - lines with "(followed)" and the table;
    - the error states;
    - the Data Explorer link.

**End to end.**

- **Setup:** a fresh database, the real server, Vite and Chrome. Jane's client drove car 2 in a short session that ended (806), then in a live one (805), four cars each.
- **The Metrics page:**
  - the session picker listed both, the live one marked;
  - the live values moved on without a reload (pace from 3 to 4 points, and the pit time appeared);
  - the past session for car 0 gave its lap times, and fuel as "No data" (car data);
  - the URL carried `session=806:0&car=0`.
- **Best lap across the field:**
  - ranked, with Jane's car highlighted ("followed");
  - the order flipped;
  - By driver regrouped the rows;
  - the class picker was hidden (one class).
- **Pace by lap:** four lines with "#7 Sim Racing Team (followed)". Its table ranked each car's latest lap, and moved from lap 9 to lap 11 while the session ran.
- **Pages:** at 390 px no sideways scroll on either page; no page errors.
- **Not shown end to end:**
  - A class split: the simulator has one class. The class filter and its default are covered by the model tests.
  - Separate rows for Jane and car 0 under By driver: the run gave Jane `--player-id 1000`, which the simulator also gives car 0's driver, so their laps merged into one "Sim Driver" row. That is the run's setup, not the page.

**Deviations.**

- **`MetricsApi.sessions()`** replaces `defaultSession()`: the pickers need the whole list and the live key.
- **The pickers and the live hook are shared** (`metric-pickers.tsx`) by the Metrics page and the Field page.
- **The Field page's state is kept in the URL:** `class=all` when every class is picked in a multi-class field, and `view=table` for a series.
