# Design: the live Schedule view (sub-project 6a)

**Status:** implemented 2026-12-21 as three stacked PRs (`feat/schedule-live-1-model` … `-3-bars`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` M1, M3, M4, A8, X3, L7.
**Builds on:** `Docs/Specs/schedule-forecast.md` (the forecast and `GET /schedules/:id/forecast`), `Docs/Specs/schedule-off-plan.md` (the plan state), `Docs/Specs/schedule-actuals.md` (the actuals and their push), `Docs/Specs/schedule-session-link.md` §3 (choosing a Live schedule in Race Control), `Docs/Specs/schedule-undo-live.md` (the schedule's live room).
**Scope:** `apps/frontend`, and one additive field on the forecast in `packages/types` (see Deviations).
**Mockups:** `Docs/Product/endurance-schedule-mockups/schedule-view.html`; the plan-vs-forecast bars are drawn in `schedule-off-plan.html`.

## Intent

During a race every member needs one live page that answers: are we on plan, who is in the car, who is next and when, when am I on, and how the plan and the forecast compare across the whole race. The data exists (sub-projects 4 and 5); 6a shows it.

Sub-project 6 is split in three:

- **6a, this spec:** the view. It only watches; actions stay on the setup page, which each slot links to.
- **6b, off plan:** the incident card with its cost against the threshold, and "Ways to adjust" with Preview (laid over the bars) and Apply and Undo (A6, A10–A14 in the browser).
- **6c, phone:** a 390 px pass over the race-day actions on the setup page and this view, and those actions brought into the view (M6, M7).

## Decisions

| Question                  | Decision                                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it lives            | A third Race Control view, Driver · Spotter · Schedule (`?view=schedule`), on the schedule Race Control already picks (L7). No route of its own.                             |
| How the slots are drawn   | A8's Plan and Forecast bars always, with a slot list below them for the detail. 6b lays a suggestion's preview over the same bars.                                           |
| What a member can do      | Watch. Each slot links to its place on the setup page; the change feed links to History. 6b adds Apply and Undo for suggestions, 6c the other race-day actions.              |
| Where the data comes from | The setup page's `ScheduleSetup` model, given the forecast. One set of refresh rules; 6b and 6c find the actions (`undo`, `setPosition`, `setPin`, `correct`) already on it. |
| What is pushed            | Nothing new. The forecast is fetched again on the pushes that already exist; the page's own timer ticks the clocks between them.                                             |

## 1. Placement and data

### Placement

- `RaceControlViewName` gains `'schedule'`, and `parseView` accepts it. Race Control's view buttons read Driver · Spotter · Schedule; the Schedule view renders `ScheduleView` in place of the other two, with `AppLayout`'s `fill` off so the page scrolls.
- **Auto keeps its rule:** a change of in-car state switches to Driver or Spotter, and a view picked by hand, Schedule included, stays until that next change.
- The view shows `socket.liveScheduleId`, chosen with the existing `SchedulePicker`; with one Live schedule Race Control opens straight on it.
- **No Live schedule:** the view says "No Live schedule" and links to `/schedule`. The Schedule button stays, so the buttons never move.
- **Entry point:** while a schedule is Live, its setup page's Live banner has "Open live view", which picks it (`socket.pickSchedule`) and goes to `/race-control?view=schedule`.

### Data

- `ScheduleView` builds a `ScheduleSetup` for the picked schedule, `load`s it and `watch`es it. When the pick changes it stops watching and builds a new one.
- `ScheduleSetup` gains `forecast` (`ScheduleForecast | null`), `forecastStale` and `loadForecast()`, through a new `getScheduleForecast(id)` in `services/schedules.service.ts`. The forecast is fetched:
  - with the actuals, on load, for a linked schedule;
  - again with the actuals, on `schedule:update { kind: 'actuals' }`;
  - after a refresh on `schedule:changed` (a plan change moves the forecast);
  - on `schedule:update { kind: 'plan' }`, the off-plan watcher's push, which `ScheduleSignals` now routes to the actuals listener (both mean the race moved). Until now it was dropped, having no `lastGroupId`.
- Answers are taken in order, as for the actuals: an older answer arriving late never replaces a newer one.
- **Never polled.** The race clock, the time left and the countdowns tick on the page's own timer between pushes.
- **A failed fetch** keeps the last forecast and sets `forecastStale`; the page says "Forecast may be out of date". It is never blanked.
- The setup page's model fetches the forecast too; 6a does not show it there.

## 2. What the view shows

Top to bottom; on a wide screen You and Team totals form a right-hand column.

1. **Race strip** (`race-strip.tsx`, X3):
   - "On plan" or "Off plan" (`forecast.plan.state`), and "Behind plan +6 min" or "Ahead of plan −2 min" from `plan.driftMin`; nothing within ±1 min.
   - The time left to `forecast.raceEnd.at` and the race clock since the race's start: "19:55:00 left · race clock 4:05:00".
   - The viewer's local time.
   - About how many laps (`projectedLaps`), and the working lap time with its source: "2:01.4 observed" or "planned".
   - "Waiting for the race" before a Race session (`basis: 'plan'`); "Race ended" with the clocks stopped after End race.
2. **Now and Next** (`now-next.tsx`, M1):
   - **Now:** the slot under way; the driver from `actuals.currentDriver` ("Nobody confirmed in the car" when `unconfirmed`); the spotter; the period's laps; the forecast end and its difference from the plan; "In the pits · 1:12" counting up while a stop is open.
   - **Next:** `forecast.nextTurn`: driver, slot, forecast start, a countdown ("in 42 min"), the spotter, and the planned start when it differs.
   - Empty before the race.
   - Hidden while the incident card shows: it takes their place (`Docs/Specs/schedule-incident-layout.md`).
3. **Plan vs forecast** (`plan-bars.tsx`, A8): two rows on one time axis from the race's start to `forecast.raceEnd.at`.
   - **Plan** draws `slotsOf(detail)`; **Forecast** draws `forecast.slots`, with `dropped` slots left out and `added` ones in.
   - Each block shows its driver's chip (initials in their colour), or a dashed "open" block with no driver.
   - Over them: a Now line; each incident in `actuals.incidents` as a red hatched block in the forecast row's sequence, to scale, from its start to its end, or while it runs to its expected return, else now; the slot it falls in is cut around it and the later slots follow (`Docs/Specs/schedule-incident-panel.md` §6–§8); a "Now" pill with the time over the line, and a tick every 2 h from the race start, at its time of day, under the rows; hard-availability conflicts as a ⚠ and a red outline on the block.
   - Preact draws the SVG; `d3-scale` gives the axis, with a tick each race hour (`d3-selection` is never used). At narrow widths the chart scrolls sideways in its own box, never the page.
   - Before the race the Forecast row equals the Plan row.
4. **Slots** (`slot-list.tsx`): one row per forecast slot, done and running first, then ahead; dropped slots struck through. Each shows its number, driver and spotter, forecast start and end, planned start and difference, its laps once driven (`actuals.periods`), and its `checkPlan` warnings. The running slot is highlighted. Each row links to `/schedule/:id#slot-N`; the signup list gains `id="slot-N"` on each slot for it.
5. **You** (`your-duties.tsx`, M4, F2): the viewer's next drive and next spot (`forecast.members`) with countdowns; their laps now and projected against the fair share (`fairShare.drivers`), with its warning, and "a stand-in" when `fairShare.standIn`; their `checkPlan` warnings. Hidden for a viewer not on the roster.
6. **Team totals** (`team-totals.tsx`): one row per `fairShare.drivers` entry: laps now, laps still needed, projected against the fair share, and the warning. The mockup's incidents column is left out: nothing counts incidents per driver, and 6a adds no server work.
7. **Changes:** the newest 5 groups of `setup.groups` as their history sentences (`groupText`), linking to the setup page's History panel (`/schedule/:id#history`).

Times are shown in the viewer's local time (M3, X1); the race clock beside them (X3).

## 3. Files

- `services/schedules.service.ts`: `getScheduleForecast`.
- `services/schedule-live.service.ts`: `{ kind: 'plan' }` to the actuals listener.
- `models/schedule-setup.model.ts`: the forecast, its staleness and its fetches.
- `models/race-control-view.model.ts`, `routes/race-control/race-control.tsx`: the third view.
- `routes/race-control/schedule-view/`: `schedule-view.tsx` (layout, model lifetime, empty state), `race-strip.tsx`, `now-next.tsx`, `plan-bars.tsx`, `slot-list.tsx`, `your-duties.tsx`, `team-totals.tsx`, and `schedule-view.utils.ts` for the pure helpers: the drift and time-left texts, the countdowns, and `barsOf`, which turns the slots, incidents and conflicts into blocks in minutes.
- `routes/schedule/signup-list.tsx` and `history-panel.tsx`: the `slot-N` and `history` anchors. `routes/schedule/setup-page.tsx`: "Open live view".
- `apps/frontend/AGENTS.md`: a "Live view" item in the schedule section.

## 4. Errors and edge cases

- **The schedule fails to load:** the view shows the model's error with Retry; the rest of Race Control keeps working.
- **No forecast yet:** Now, Next and the bars say "No forecast yet". A later failure keeps the last one, marked stale (§1).
- **The schedule stops being Live** (End race elsewhere): its room's `schedule:changed` refreshes it and the view shows it ended, until the socket's `liveSchedules` drops it and the view shows "No Live schedule".
- **Not a member:** cannot happen; `liveSchedules` lists only the viewer's own schedules.

## 5. Testing (Vitest)

- **Utils:** `barsOf` (the axis from start to end, added slots, dropped slots left out, open positions, an incident carved out of its slot, conflicts); the drift and time-left texts; the countdowns.
- **Model:** the forecast fetched with the actuals, on each push and after a plan refresh; a failure keeping the last one, stale; a late older answer never replacing a newer one.
- **`ScheduleSignals`:** `{ kind: 'plan' }` reaches the actuals listener.
- **`RaceControlView` and the page:** `?view=schedule` round-trips; Auto leaves a hand-picked Schedule view until the in-car state changes.
- **Components:** the strip on plan, off plan, before the race and ended; Now and Next in the pits and unconfirmed; You hidden off the roster; the totals with an opted-out driver; the empty state.
- Page tests pass a stand-in for the signals; none opens the real socket.

## 6. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-live-1-model`: this spec, `getScheduleForecast`, the model's forecast, the `{ kind: 'plan' }` routing, the `slot-N` and `history` anchors.
2. `feat/schedule-live-2-view`: the Race Control view, the strip, Now and Next, You, Team totals, Changes, the empty state, "Open live view".
3. `feat/schedule-live-3-bars`: the plan-vs-forecast bars and the slot list.

`Docs/plans/endurance-schedule-plan.md` splits row 6 into 6a, 6b and 6c, and links this spec from 6a.

## Results

- `packages/types`: `ScheduleForecast.raceStart`.
- `apps/frontend`:
  - **PR 1:** `getScheduleForecast`, `ScheduleSetup.forecast`, `forecastStale` and `loadForecast()`; `{ kind: 'plan' }` routed to the race listener; the `slot-N` and `history` anchors.
  - **PR 2:** the Schedule view in Race Control (`routes/race-control/schedule-view/`): the race strip, Now and Next, You, Team totals and Changes; "Open live view" on the setup page's Live banner.
  - **PR 3:** `barsOf` and `PlanBars` (A8), and the slot list.
- Tests for each.

## Deviations

- **The forecast carries the race's start** (`raceStart`): the race clock and the bars' axis need it, and `forecastOf` already worked it out. The field is additive; the route serves it unchanged.
- **"Open live view" shows throughout Live**, including before anyone is confirmed in the car: the banner's Live branch used to apply only once a driver was known.
