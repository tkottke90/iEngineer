# AGENTS.md — frontend

Preact 11 + Vite. State is held in `@preact/signals` so a socket push updates only what changed (design: `Docs/Specs/frontend-signals.md`).

## Signals

- State is a signal: `useSignal` in a component, `signal` in a model. The live feeds, the event log, the Race Control view and the socket status are signals; their hooks return the signal.
- A single value (a readout, the clock, a flag, a tag) is a primitive derived with `useComputed` and passed into JSX as the signal itself: `<p>{position}</p>`, `data-tone={tone}`, `<theme-counter value={fuel}>`. The text or attribute updates; the component renders once.
- Read `.value` in a component body only where a re-render is wanted: a structural branch (a computed boolean or enum, so it re-renders when that flips) or a list. A list lives in its own small component that reads the computed array, so only that component re-renders.
- A list row takes its display values (`standingView`, `aroundView`) and renders with each push. Leave rows unwrapped: `memo` from `preact/compat` on rows that mostly skip leaked about 1 MB per 10 s on Spotter (`Docs/Specs/frontend-stable-rows.md`). Check the heap after GC over a minute before adding any row skipping.
- `useStableComputed` (`src/utilities/signals.ts`) keeps a small derived list's object while its content is equal, for lists rebuilt on every push that rarely change.
- `*.utils.ts` stay pure functions of plain data, called inside `useComputed`.
- Pass a component the same signal for its lifetime. `useComputed` tracks the signal it first read, and a signal-driven component skips a re-render when its props are equal. In tests, push by setting `.value` inside `act`, never by re-mounting with a new signal.
- `useSignalEffect` relays data (model → URL, Auto). `useEffect` owns DOM listeners, timers and the router's location.

## Preact 10 at the root

The hub has Preact 10 at the repo root. Signals hook Preact's internals, so they must resolve this app's Preact 11: they are installed in this workspace and inlined in tests (`vite.config.ts`). `src/signals.test.tsx` fails if they pick up the wrong copy.

## Dev server

- Prefresh (hot module replacement for components) is off (`prefreshEnabled: false` in `vite.config.ts`): its `lastSeen` map keeps every rendered vnode, so a live Spotter leaked ~700 KB/s until the tab crashed (`Docs/Specs/frontend-dev-memory-leak.md`). A code change reloads the page.
- Before turning it on again (say, after a Prefresh upgrade), watch the heap after GC on a live Spotter for a minute; it must stay flat.
- A shell with `NODE_ENV=production` makes Vite treat the dev server as production, and Prefresh then skips itself: a heap check from such a shell proves nothing. Start the dev server with `NODE_ENV=development`.

## Data Explorer

`/data-explorer` (`src/routes/data-explorer/`, `src/models/explore-query.model.ts`, contract `Docs/Specs/contracts/explore-api.md`).

- The URL is what ran: `?q=` holds the query (JSON) and `?view=` the view. Run pushes a history entry; opening a URL, Back and an example run at once. Editing a chip changes only the draft until Run.
- Every choice comes from the server's catalogue. After any edit, `prune` (`explore-query.utils.ts`) drops what the source, field, axis or groups no longer allow.
- A chip's editor opens in a panel placed from the chip's `getBoundingClientRect`, not with the Popover API, which jsdom lacks.
- Charts are Preact SVG; d3 supplies `d3-scale` and `d3-shape` only. A null point is a gap, never 0. The hover lives in its own components, so a pointer move redraws only the crosshair and tooltip.
- Series colours are `--series-1..8` in `index.css`; lines past them share `--series-other`, never cycling.
- Saved metrics (`Docs/Specs/metric-builder.md`): Save as metric turns the draft with `queryToDefinition` (`@iracing-engineer/types`); `?metric=<id>` opens one for editing (Update metric, Save as new), and `href()` keeps it. `DataExplorerLayout` gives Explore | Metrics tabs. `/data-explorer/metrics` (`metrics-page.tsx`, `models/metric-list.model.ts`) lists them with values for the caller's car (`?target=mine`, four at a time), as a table from `md` and cards below it.
- The overlay editor's Fields → Metrics (`overlay-editor/metric-fields.tsx`) lists the overlay owner's metrics; the Metrics tab keeps the built-ins. The editor's data read names the overlay (`?overlay=`), so its values are the owner's.
- Live session charts (`Docs/Specs/live-session-charts.md`): the hub's charts are ordinary queries, the Examples menu's "Live race" group (`EXAMPLE_GROUPS`).
  - Where picks cars (`filter.cars`): the relative picks, then the session's cars from `exploreApi.cars`, by number only with one session. Layers holds markers and a reference; `prune` keeps them only where `markersApply` and the field allow.
  - Flagged laps are the page's choice (`?flags=hollow`, every `href()` carries it), never the query's, so viewers who choose differently share one cached result. Hidden flagged points break the line like any gap.
  - A live result (`result.live`) is fetched again by `useExploreLive` on `explore:changed` (`services/explore-live.service.ts`): `ExploreModel.onSignal` fetches only when a kind in `kindsOf(ran)` moved past `result.versions`, samples at most every `sampleRefetchMs`; `refresh()` runs one fetch at a time and keeps the result on failure (the pill says so). A hidden tab catches up once when shown.
  - The socket client routes `<channel>:changed` like `update`; a new push type must be added to its regex or it is dropped.
  - In `LinesView` the hover rect stays the last `svg rect` (tests rely on it); markers are lines after it, so a tap reaches them.
- Metrics across sessions, cars and the field (`Docs/Specs/metric-field-values.md`):
  - The Metrics page's Session and For pickers (`metric-pickers.tsx`, shared with the Field page) are kept in the URL (`session`, `car` or `driver`). `MetricList` evaluates each metric with `evaluateFor` (`'mine'`, `{ car }`, `{ driver }`). While the session is live, `onSignal` reads again only the metrics whose `kindsOf(definitionToQuery(def))` moved, quietly (no loading flash); samples at most every 10 s.
  - `/data-explorer/metrics/:id` (`metric-field-page.tsx`, `models/metric-field.model.ts`) runs the metric as an explore query grouped by car or driver, in one session, within a class (defaulting to the followed car's when there are several). The followed car is the picked car, the picked driver's car, else `targets.yourCar`.
- Data Reference (`Docs/Specs/data-reference.md`): what sources, fields, query parts and concepts mean lives in `packages/types/src/explore-fields.ts`, never in the pages.
  - `/data-explorer/reference` (`reference-page.tsx`) renders it with anchors (`sourceAnchor`, `fieldAnchor`, `conceptAnchor`, `#building-<part>`, `#overlay-<group>`); other pages link to those.
  - A value's unit is `unitFor(source, field)`; lap times keep m:ss with no unit.
  - The editors explain the current choice with `Hint` and link with `RefLink` (`editors.tsx`).
  - For a series, when the field's top lines leave the followed car out, `addFollowed` runs the same query for that car alone and adds its line (again after each live refresh). `tableRows` ranks rows, or each line's latest point, with no data last.
- Race Control's Insights drawer (`routes/race-control/insights-drawer.tsx`, `Docs/Specs/race-control-insights-drawer.md`): live explore charts for the car Race Control follows.
  - `InsightsModel` (`models/insights.model.ts`) holds the pinned tabs (`preset:<example>` or `metric:<id>`, per browser under `iengineer.race-control.insights`) and runs the open tab's `queryFor(tab, socket.scope)` once per change, only while the drawer is open (`active`, `sync()` from a signal effect).
  - Queries carry `relativeTo: scope.carIdx`, so the relative picks follow the car picker; a saved metric runs with `cars: ['player']`. The chart names `player` "Followed car" (`pickLabels`).
  - One drawer at a time with the Camera drawer, Spotter view only; both close on leaving it. `LivePill` is shared from `routes/data-explorer/live-pill.tsx`.

## Schedules

Endurance race schedules (`Docs/Specs/schedule-core.md`): `/schedule` (`routes/schedule/list-page.tsx`, `models/schedule-list.model.ts`), `/schedule/join/:token` (`join-page.tsx`), `/schedule/:id` (`setup-page.tsx`, `models/schedule-setup.model.ts`). The API is `services/schedules.service.ts`; pure helpers are in `routes/schedule/schedule.utils.ts`.

- **The sub-header.** Both schedule pages render `ScheduleLayout` (`routes/schedule/schedule-layout.tsx`), which puts the breadcrumb, the status tag and the page's actions (status buttons, Copy, Delete, the list's filters and "+ New schedule") in `AppLayout`'s sub-header. Panels hold the page's content, never its title or page actions.
- **Joining while signed out.** The join page saves the token in `sessionStorage` (`join-resume.ts`) before any API call, because a 401 sends the browser to sign in and sign-in returns to the app's root. `JoinResume` in `app.tsx` resumes it. The token is cleared on success or a real error, never on a 401.
- **The setup and rules are a draft** (`Docs/Specs/schedule-setup-drawer.md`): `SetupPanel` summarises them (each rule as a sentence, with its breaks and its `rule-…` anchor, which the team panels' warnings link to), and `SetupDrawer` edits them. Save sends one `PATCH` of only the changed fields (`changedFields`), so it never sends back a value someone else changed meanwhile; a shorter race asks before clearing names (`slotsLost`). A refused save shows the server's message in the drawer.
- **Validation limits** come from `SCHEDULE_LIMITS` in `@iracing-engineer/types`, the same numbers the server validates against.
- **Permissions.** What a viewer may do comes from the server's `can` flags. The page hides what will not work and never decides permission itself.
- **Signup** (`Docs/Specs/schedule-signup.md`): `signup-list.tsx`, `team-panels.tsx`, `availability-grid.tsx`, `my-preferences.tsx`; the setup panels are in `setup-panels.tsx`, and `setup-page.tsx` is only the layout.
  - **Positions are optimistic.** `ScheduleSetup.positions` is the server's last answer with the caller's unanswered taps laid over it. A refused tap falls back to the server's value; an answer older than one already taken supplies only its own position.
  - **`checkPlan` runs in the browser** (`ScheduleSetup.check`) on every tap. Warnings, notes, totals, the fair share, unmet preferences and progress all come from it; never re-derive a rule on the page.
  - **A member's own settings are a draft** (`Docs/Specs/schedule-my-settings.md`): `MySettingsPanel` summarises them, and `MySettingsDrawer` edits availability (limited to the current race window's hours, which the server requires), the alert lead time and driving preferences together, sent with one `PATCH /me` on Save. Its steppers use `delayMs={0}` so Save never misses the last tap. The Driving tab (`DrivingFields`) still saves as you go.
  - **History** (`history-panel.tsx`, `Docs/Specs/schedule-history-drawer.md`): the panel shows the newest 3 groups with Undo only; `HistoryDrawer` holds every group, with Restore to here and Show more. Both read `ScheduleSetup.groups`, so live changes reach both.
  - **Team** (`team-panels.tsx`, `Docs/Specs/schedule-team-panel.md`): `TeamPanel` is the one list of members (stints, progress, the caller's laps against the fair share), and `TeamDrawer` holds laps, targets, the notes and the owner's Remove. There is no separate roster, totals or progress panel. `WarningsPanel` is rendered by the page, in the left column under Share.
  - **Generate** (`generate-page.tsx`, `/schedule/:id/generate`, `Docs/Specs/schedule-generate.md`): the page runs `generatePlans` (`packages/types`) in the browser on what `ScheduleSetup` shows, so candidates follow every change. Apply is one `POST /plan` (`ScheduleSetup.applyPlan`) with `basedOn: lastGroupId` and only the positions that change; a refusal fetches the schedule again and shows the server's message. Success returns to the schedule with `?applied=<candidate>`, which `AppliedNotice` (`notices.tsx`) reads to offer Undo.
  - **The session link** (`session-panel.tsx`, `Docs/Specs/schedule-session-link.md`): `SessionPanel` shows the link from `ScheduleDetail.link` (the live room keeps it current as the server binds an armed link or finds the car), with the owner's Link drawer, Cancel and Unlink. Go Live joins the status buttons once linked; End race replaces them while Live and opens `EndRaceDialog`, a `Modal` form whose confirm stays disabled until the schedule's name is typed (`ConfirmDialog` cannot hold an input). The Final banner's next step is "Link a session", then "Go Live".
  - **Actuals** (`Docs/Specs/schedule-actuals.md`): `ScheduleSetup.actuals` is fetched for a linked schedule with the schedule, and again on `schedule:update { kind: 'actuals' }` (`ScheduleSignals`' third listener) and when the tab is shown; never polled. Each slot gets an `ActualLine` (`signup-list.tsx`), the Live banner names who is on track, and `RacePanel` (`race-panel.tsx`) lists laps, stops, incidents and gaps; a stop under way counts up on the page's own clock.
  - **Locks and pins** (`Docs/Specs/schedule-locks-pins.md`): a slot up to `d.lockedThrough` is driven or under way and shows read-only in the signup list (no chips, no pin). Any other slot has a Pin toggle while `d.can.setPosition`; `ScheduleSetup.setPin` lays the tap over `detail.pins` (`setup.pins`) until the server answers and puts it back on a refusal. The Generate page passes `pinned` to `generatePlans` and says how many pinned slots are kept.
  - **Corrections** (`Docs/Specs/schedule-corrections.md`): while `d.can.setPosition` (any member, until Completed), a slot's `ActualLine` has **Correct**, which opens `CorrectDrawer` (`correct-drawer.tsx`) for the period's first stint, and a stop in `RacePanel` opens `StopDialog` (`corrections` is passed only then). Each field saves on its own through `ScheduleSetup.correct` / `uncorrect`, which show the actuals the server answers and reload the history. The drawer follows a stint, not a slot: a correction can move or regroup its period. A correction's history entry has no Undo (`NEVER_UNDONE`).
  - **Live view** (`Docs/Specs/schedule-live-view.md`): Race Control's third view, `?view=schedule` (`routes/race-control/schedule-view/`), shows the Live schedule Race Control has picked (`socket.liveScheduleId`); the setup page's Live banner opens it with "Open live view". It builds the same `ScheduleSetup` as the setup page, whose `forecast` is fetched with the actuals, on `schedule:update` `actuals` and `plan` pushes, after a plan change and after a correction; a failed fetch keeps the last one and sets `forecastStale`. It only watches: slots link to `/schedule/:id#slot-N`, changes to `#history`. `PlanBars` draws A8's plan and forecast rows from `barsOf` (Preact SVG, `d3-scale` only), and `SlotList` the forecast's slots below them. Off plan (`Docs/Specs/schedule-adjust-view.md`): `IncidentCard` shows the running incident, or the latest while off plan; `WaysToAdjust` (`models/ways-to-adjust.model.ts`) works out `suggestionsOf` only when the schedule, actuals or forecast change, holds the previewed one (the bars' plan row, the slot list via `previewRowsOf`, the totals' before → after and the warnings follow it) and applies one through `ScheduleSetup.replan` with only the positions it changes on the new list's slots. Any refusal fetches the plan again. `#apply` fetches the forecast after every change it applies. Its clocks tick on a 1 s timer (`clock` prop in tests); pure helpers are in `schedule-view.utils.ts`.
  - **`Drawer`** (`components/drawer.tsx`) is the modal side panel; it never closes itself, so a caller can ask before discarding. `Modal` stays for small dialogs and confirmations. jsdom's selector engine misses attribute values containing `&`: find such elements by comparing the attribute in a test.
  - **A change that clears names asks first** (`ConfirmDialog`); in the Setup drawer, Cancel returns to the draft unchanged.
- **Undo and live updates** (`Docs/Specs/schedule-undo-live.md`):
  - **The page watches its schedule's room** (`ScheduleSetup.watch`, `services/schedule-live.service.ts`). A `schedule:changed` whose `lastGroupId` differs from the page's, or the tab shown again, runs `refresh`: the schedule, then only the history `after` the newest group. One refresh runs at a time and a signal mid-refresh queues exactly one more. Tests pass a stand-in for the signals; never let a page test open the real socket.
  - **Socket channels can take params** (`socket.subscribe(channel, listener, onRefused, params)`): sent with the subscribe and every re-subscribe, and a push reaches only the listeners whose params its details match.
  - **The history is by change group** (`history-panel.tsx`, `groupText`). Undo never asks first (an undo can itself be undone); it shows only on groups that can ever be undone, disabled with the server's `undo.reason` when not now. Restore to here asks first.
  - **S5 notices** (`notices.tsx`) come only from a live refresh: a newly arrived group by someone else whose `overwrote` names one of the caller's groups. Changes before the page loaded show as "Overwritten by" tags instead.

## Preferences

`/preferences` (`src/routes/preferences/`, `Docs/Specs/preferences.md`): General, Streaming and Driving tabs under `PreferencesLayout`, reached from the user menu only. Driving holds the saved driving preferences that joining a schedule copies (`Docs/Specs/schedule-signup.md`).

- **Account changes go through the shared user.** `accountActions.rename` and `.setPreferences` (`services/user.service.ts`) answer the updated user and replace the one `useCurrentUser()` gives, so the header, the menus and the drawer follow at once. `User.preferences` is always complete (`resolvePreferences`); `signInName` is the name behind a chosen one.
- **Streaming off** (`preferences.streaming.enabled === false`) hides; it never blocks. The launcher, the header and the tab bar read `useVisibleSections()` / `useVisibleNavItems()` (`sections.ts`), and Race Control drops the Camera toggle and drawer. `/stream-control/*` still opens; `app.tsx` keeps the static `sections`.
- **The stream URL** the players use is this browser's own (`iengineer.camera.stream-url`), else the account's: `streamOf` in `camera.utils.ts`, exposed as `stream` by `useCameraControl`. `saveStream(url, browserOnly)` writes the account (and drops the browser's own) unless browser-only; Remove clears the one playing.
- **The clients list** reloads every 10 s only while the tab is visible (`ClientsList`, `doc` injectable for tests).
- A component that reads the user (`useCurrentUser`) needs `user.service` mocked in its tests, or it fetches `/api/v1/auth/me`.

## Render tests

Count renders with `countRenders` (`src/testing/render-count.ts`). DOM identity proves nothing: Preact reuses elements when a component re-renders.
