# Design: Insights drawer (Race Control, Spotter view)

**Status:** Implemented 2026-12-18 (see Results).
**Scope:**

- `apps/frontend`: a drawer on the Spotter view with pinned tabs of live Data Explorer charts for the car Race Control follows.
- `apps/server` and `packages/types`: one query field, `relativeTo`, so relative car picks work around a given car.

**Builds on:**

- `Docs/Notes/data-explorer.notes.md`, "Race Control - Insights Drawer" (priority 8);
- `Docs/Specs/live-session-charts.md` and `contracts/explore-api.md`: the live queries, car picks, the "Live race" presets and live results;
- `Docs/Specs/race-control-camera-drawer.md`: the drawer pattern;
- `Docs/Specs/metric-builder.md`: saved metrics and `definitionToQuery`.

## Intent

A spotter watching the Spotter view gets the trends behind it without changing tab: is the gap closing, is a rival fading, how this stint compares, what a saved metric reads now. It is not immediate information: the Spotter view stays the place for what matters this second. The drawer runs the Data Explorer's live queries, for the car Race Control is following.

## Non-goals

- Building or editing a query in the drawer: "Open in Data Explorer" does that.
- The drawer in the Driver view.
- Both drawers open at once.
- Pinned tabs on the account: they are per browser until the Preferences page (`Docs/Notes/preferences.notes.md`).
- Built-in metrics as tabs.

## Decisions

- **Content:** the five "Live race" presets and the user's own saved metrics.
- **Layout:** one chart at a time, with pinned tabs (option C of the layouts shown).
- **Pinned tabs per browser** (localStorage), the five presets by default.
- **The followed car:** "Your car", and so the car ahead and behind, is the car Race Control shows (its car picker), not always the user's own.
- **One drawer at a time:** opening Insights closes Camera, and the reverse.
- **Spotter view only**, as the Camera drawer.
- **Saved metrics run for the followed car.** A series draws its line; a single-value metric shows one large number.
- **Approach A: the query names the car to work around** (`relativeTo`).
  - Rejected: the server reading the car from the socket's live view (B). A request does not know its socket, and a user's tabs can follow different cars.
  - Rejected: the browser turning picks into car numbers (C). It is a second implementation of the alias rules, and labels and cached results would differ from the explorer's.

## 1. The server: `relativeTo`

**The query.** `ExploreQuery` gains `relativeTo?: number`, a car index from 0 to 999. Relative picks (`player`, `ahead`, `behind`, `classLeader`) are worked out around that car instead of the caller's; `leader` is the same either way.

**Refusals** (`invalid`, path `relativeTo`):

- the query covers more than one session (car 23 is not the same car in another race);
- `filter.cars` has no relative pick (it would change nothing);
- a value that is not a whole number from 0 to 999.

**Where.** In `handlers/explore.ts` `picksOf`, the car is `query.relativeTo ?? callerCar(req, key)`; `resolvePicks` already takes it as an argument. Without `relativeTo` nothing changes.

**Unchanged:**

- **Car data** stays limited to the caller's cars: following a rival gives their positions and gaps, and their fuel is no data with `carDataLimited`.
- **The cache** keys on the whole query, so spotters following different cars get different results and those following the same car share one.
- **A car not in the standings** leaves `ahead` and `behind` unresolved (`none`).

**Saving as a metric:** `queryToDefinition` drops `relativeTo` with the car picks.

**Contract:** `explore-api.md`, under Car picks.

## 2. The drawer

**Opening.**

- An **Insights** button sits beside **Camera** in the Spotter view's sub-header (`aria-expanded`, `aria-controls="insights-drawer"`). Opening one closes the other.
- The drawer is the Camera drawer's pattern: a non-modal `<dialog>` on the right, 90% wide on a phone and 50% from `md`, so the Spotter view beside it stays live.
- Focus moves to ✕ on opening. Escape or ✕ closes it and returns focus to the button. Leaving the Spotter view, by hand or by Auto, closes it.

**Header:** "Insights" and "Following #7 Sim Racing Team", the followed car's number and team from the race state.

**Tabs.**

- The five "Live race" presets are pinned by default. Tabs carry short labels the drawer defines (Gap ahead, Battle, Stints, Fading, Driver pace); the open tab's title is the example's full name from `EXAMPLE_GROUPS`.
- A tab is `preset:<example name>` or `metric:<id>`.
- The **+** button opens a checkbox menu in two groups:
  - **Live race:** the five presets;
  - **My metrics:** the user's own saved metrics. Built-ins are left out.

  Ticking pins a tab at the end, unticking unpins it, and the last tab cannot be unpinned. The row of tabs scrolls sideways at phone width.

**The open tab.**

- Its title (the example's or the metric's name) and the live pill ("● Live · updated 20:14:03", "Couldn't refresh · last updated …").
- The result, through the explorer's `ResultView`: a series as lines (`LinesView`, with markers, references and flags as the explorer draws them), a value as one large number (`StatView`), and the footer notes (unresolved picks, car data limited).
- In the drawer the `player` pick reads **"Followed car"** (`LinesView` gains an optional `pickLabels`).
- **Open in Data Explorer ↗** links to `/data-explorer?q=<the same query>`.

**States.**

- **No live session** (no `socket.scope`): "No live session"; nothing runs.
- **A run that fails:** the error in the drawer (`exploreError`); the tabs still work.
- **A refresh that fails:** the last result stays, and the pill says so.

## 3. The parts and how data moves

**`models/insights.model.ts` (`InsightsModel`).**

- **Pinned tabs and the open tab:** read from `localStorage` (`iengineer.race-control.insights`, `{ pinned: string[], open: string }`) defensively. Unknown ids are dropped, an empty list falls back to the five presets, and unavailable storage means the defaults with nothing kept. Written back on every change.
- **The user's own metrics:** `metricsApi.list()` filtered to `owned`, loaded once when the drawer first opens. A pinned metric no longer listed is dropped; if it was the open tab, the first tab opens. If the list fails to load, the menu offers the presets only, says "Couldn't load your metrics", and pinned metric tabs stay.
- **`queryFor(tab, scope)`:**
  - **A preset:** the Live race example's query with `sessions: [scope.sessionKey]` and `relativeTo: scope.carIdx`.
  - **A saved metric:** `definitionToQuery(def)` with `filter.cars: ['player']`, the same session and `relativeTo`.

  With `scope.carIdx` null (no car followed), `relativeTo` is left out, so picks are around the caller's own car.

- **Running:** one `ExploreModel` (`models/explore-query.model.ts`) runs the open tab's query. It runs again when the tab, the session or the followed car changes, and never while the drawer is shut.

**`routes/race-control/insights-drawer.tsx` (`InsightsDrawer`)**

- **What it is:** the shell, the header, the tabs, the + menu, the open tab and the link.
- **Live refresh:** it calls `useExploreLive(model.explore)`, so it refetches on `explore:changed` and pauses in a hidden tab, as on the explorer.

**`race-control.tsx`**

- an `insightsOpen` signal and the Insights button;
- the one-at-a-time rule with `cameraOpen`;
- the Spotter-only rule now closing both drawers;
- the drawer given `socket.scope`.

**Flow.**

1. The car picker changes `socket.scope`.
2. The model rebuilds the open tab's query with the new `relativeTo` and runs it.
3. The server resolves the picks around that car and answers, from the shared cache when another viewer asked the same, with the result marked live.
4. `explore:changed` brings refetches, as on the Data Explorer page.

## 4. Testing and rollout

### Server tests (Mocha, tagged)

- **Validation** `[unit]`: `relativeTo` is accepted with a relative pick in one session. It is refused across several sessions, without a relative pick, and outside 0 to 999.
- **The handler** `[orchestration]`:
  - relative picks resolve around `relativeTo`, and `callerCar` is not asked;
  - without it, around `callerCar` as before.
- **Translation** `[unit]` (`packages/types`): `queryToDefinition` drops `relativeTo`.
- **Integration** (PostgreSQL): `ahead` and `behind` around a given car at a session's end.

### Frontend tests (Vitest)

- **`InsightsModel`:**
  - the default tabs;
  - storage read defensively (unknown ids, empty, unavailable) and written back;
  - pin and unpin, and the last tab kept;
  - a deleted metric dropped, and the open tab moving;
  - `queryFor` for a preset, a saved series, a saved value, and with no followed car;
  - a rerun on a change of tab, session or car, and none while shut.
- **`InsightsDrawer`:**
  - the tabs and the + menu groups;
  - "Followed car" in the legend;
  - a value metric as a number;
  - the no-session state, a run's error, a refresh's failure;
  - Escape and ✕;
  - the Data Explorer link.
- **`RaceControl`:** the Insights button in the Spotter view only, one drawer at a time, both closed on leaving the Spotter view.

### End to end

**Setup:** a fresh `*_test` database, a throwaway Redis, the real server, Vite and Chrome. A simulated session has Jane's car in third place, a pit stop and the rivals pitting. She has saved a value metric (Fuel per lap) and a series metric.

**Checks:**

- **The drawer:** it opens from the Spotter view, and opening it closes the Camera drawer.
- **Gap ahead:** it updates live, and the pit marker appears after the stop.
- **Following the leader** in Race Control redraws the charts around them: the leader has no car ahead.
- **Saved metrics:** they pin from the + menu; the value shows as a number, and the series as a line.
- **Persistence:** the pinned tabs and the open tab survive a reload.
- **Pages:** no page errors; at 390 px the drawer is 90% wide with no sideways page scroll.

Everything created is dropped afterwards.

### Gates

- **Server and frontend:** `tsc` and tests.
- **Types:** the `packages/types` build and tests.
- **Lint:** the root lint.
- **Hub:** `apps/hub-server` `tsc`.
- **Integration:** the explore integration suite on a disposable database.

### Rollout and docs

- **No migration and no config.** Old URLs and queries are unaffected; `relativeTo` is optional.
- **Docs:**
  - `contracts/explore-api.md` gains `relativeTo`;
  - `apps/frontend/AGENTS.md` gains the drawer;
  - `Docs/Notes/data-explorer.notes.md` marks priority 8 done;
  - `Docs/Notes/preferences.notes.md` lists the pinned tabs among the settings kept per browser, a candidate for the account.

## Results

Implemented on `feat/race-control-insights-drawer` in three steps (`103a4fa` `relativeTo`, `9c3ce1d` the model, `088638e` the drawer), with `contracts/explore-api.md` updated.

**Tests.**

- **Pass:** 3,117 server unit tests, 1,398 frontend tests and 45 `packages/types` tests. The explore integration suite passes; two persistence cases fail, as they did before this work.
- **Server:** `relativeTo` validated (accepted with a relative pick in one session; refused over several sessions, without a relative pick, out of range). The handler works the picks out around it without asking for the caller's car. `queryToDefinition` drops it. At a session's end, `ahead` and `behind` around a given car match the last tick.
- **Frontend:**
  - **`InsightsModel`:** the defaults, storage (unknown ids, empty, broken, missing, throwing), pin, unpin and the last tab, your own metrics and deleted ones, `queryFor` for each kind of tab, and `sync` (only while open, once per change, metrics once loaded).
  - **The drawer:** the followed car, tabs running their queries with `relativeTo`, the + menu, a value metric as a number, the no-session state, errors, a failed refresh, Escape and ✕, and the Data Explorer link.
  - **Race Control:** one drawer at a time, Spotter only, focus back on the button.
  - **The chart:** `pickLabels`.

**End to end.**

- **Setup:** a fresh database, the real server, Vite and Chrome. An admin's registered client drives car 2 (P3) with a pit stop and the rivals pitting. The admin has two saved metrics, and as an admin can use the car picker.
- **One drawer at a time:** with the Camera drawer open, Insights opened and Camera closed.
- **Gap ahead:** "Following #7 Sim Racing Team", the five tabs, the live pill and "Followed car · gap ahead". The line grew from 4 to 8 points with no action, and the pit stop was marked (`Pit · 0.9 s`).
- **Following the leader** with the car picker: the drawer ran again ("Following #10"). The leader has no gap ahead, so the chart said "No data".
- **Saved metrics:** both pinned from the + menu. Fuel per lap showed `2.474 L`; Pace by lap drew "Followed car · lap time".
- **Persistence:** after a reload the seven tabs and the open one were kept.
- **Driver view:** switching to it closed the drawer.
- **Pages:** at 390 px the drawer was 351 of 390 px, with no sideways page scroll and no page errors.

**Deviations.**

- **`LivePill` moved** to `routes/data-explorer/live-pill.tsx`, so the drawer shares the explorer's.
- **Running is driven by signals:** the model's `active` flag and a `sync()` called from a signal effect, rather than an effect on the props.
- **The car picker is for admins only** (`live:select`), so a member always follows their own car. The drawer still sends `relativeTo` (their car, then), which changes nothing for them.
