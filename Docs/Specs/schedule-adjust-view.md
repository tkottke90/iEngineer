# Design: off plan in the live view (sub-project 6b)

**Status:** implemented 2026-12-21 as three stacked PRs (`feat/schedule-adjust-1-model` … `-3-ways`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` A6, A6c, A7, A10–A14 (in the browser).
**Builds on:** `Docs/Specs/schedule-live-view.md` (the Schedule view, 6a), `Docs/Specs/schedule-off-plan.md` (incidents and the plan state), `Docs/Specs/schedule-replan.md` (`suggestionsOf`, `POST /schedules/:id/replan`, undo).
**Scope:** `apps/frontend` only.
**Mockups:** `Docs/Product/endurance-schedule-mockups/schedule-off-plan.html`, `schedule-incident-growth.html`. The mockup's "Alerts sent" panel is sub-project 7's.

## Intent

When something goes wrong in the race, the team needs to see what happened and what it costs, and once the schedule is off plan, to compare the ways to catch up and apply one. The rules exist (5b, 5d); 6b shows them in Race Control's Schedule view.

## Decisions

| Question                     | Decision                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it appears             | Race Control's Schedule view. While off plan, the setup page's Live banner says so and its "Open live view" leads there.                                              |
| When the incident card shows | While an incident runs, whatever its cost (A6c); after it ends, for as long as the schedule is still off plan. Earlier incidents stay in the setup page's Race panel. |
| How Preview works            | In place: the bars' Plan row, the slot list, Team totals and You show the previewed suggestion. One at a time; a second tap or Apply ends it.                         |
| Where the logic lives        | A small `WaysToAdjust` model on top of `ScheduleSetup`: the suggestions, the preview, Apply and its notice. `ScheduleSetup` gains only the write, `replan()`.         |

## 1. Data and the model

### Writing (`ScheduleSetup`)

- `replanSchedule(id, body: ReplanRequest)` in `services/schedules.service.ts`: `POST /schedules/:id/replan`. `ScheduleSetup.replan(body)` runs it through `#apply`: the answered detail is taken, the history reloaded, an `Outcome` returned.
- `#apply` also fetches the forecast again. Apply, Undo, Restore and a generated plan all change the plan, and the push that follows carries the `lastGroupId` the page already has, so the refresh would not fetch it.

### `models/ways-to-adjust.model.ts`

- **`suggestions`:** computed with `suggestionsOf({ detail, actuals, forecast, now })` (passed in as `suggest` for tests), `now` read when it runs. Empty without all three or while on plan. It depends only on those three signals, so it is worked out when a push brings data (at most every 5 s), never on the page's clock: suggestion C runs generation's search.
- **`previewing`:** the previewed `Suggestion` or null, looked up by kind in the current `suggestions`. `preview(kind)` toggles it. When a push means that kind is no longer offered, or the schedule is back on plan, the preview ends by itself.
- **`apply(kind)`:** sends `{ suggestion: kind, basedOn: detail.lastGroupId, slots, positions }`, where `slots` is the suggestion's whole list and `positions` only those on slots in the new list that differ from `detail.positions`: changed ones, and those it leaves open as `userId: null`. The server clears the names on dropped slots itself.
  - Success: the preview ends; `applied` holds `{ groupId, title }`, `groupId` being the answered detail's `lastGroupId`.
  - Refused: `error` holds the server's message, and `setup.refresh()` fetches the plan again, so the next attempt starts from the current one.
  - `applying` is true while a request is in flight, and a second Apply is ignored.
- **`undoApplied()`:** `setup.undo(applied.groupId)`. Success clears the notice; a refusal shows its reason on it. `dismiss()` clears it without undoing.
- **Who may apply:** any member while Live (Z4), i.e. `d.can.setPosition`. Otherwise the cards show without Apply.

`ScheduleView` builds `new WaysToAdjust(setup)` beside the setup model (a factory prop for tests).

## 2. What the view shows

1. **The applied notice** (`applied-notice.tsx`), under the race strip after an Apply: "Applied: Keep Ben in the car. The plan now follows it.", with **Undo** (a refusal's reason shows) and ✕. Only for the member who applied; everyone sees the change in Changes, with Undo in the setup page's history.
2. **The incident card** (`incident-card.tsx`, A6c, A7): the running incident; else, while off plan, the latest one. It takes Now and Next's place above Plan vs forecast, and Now and Next are hidden while it shows (`Docs/Specs/schedule-incident-layout.md`).
   - Its look and texts are `Docs/Specs/schedule-incident-panel.md`'s: a red plate titled "Incident · Ben · stint 4, 12 min in" (the driver of the period holding that stint; "Incident" when neither is known).
   - Tiles for the phases that happened, the one under way lit: Incident detected (the time, what was seen and the lap of the stint), Tow (confirmed or probable), Repair (its duration so far and the game's repair time left), Back on track (when it ended; while running "~15:32" from `expectedBackAt`, else not known yet).
   - Facts: the laps of running lost, "Cost so far 11 min of a 10 min threshold" (red at or past it, from `plan.running.ofThreshold`; for an ended one, its cost against the threshold) with "Off plan since 15:03" while off plan, the end-of-race slack used and the laps it costs after that when `slackUsedMin > 0`, and "Driver change due" when the next slot has another driver.
   - The cost is as of the last push (at most 5 s old while the car is in the pits, since samples keep arriving); it does not count on the page's clock.
3. **Ways to adjust** (`ways-to-adjust.tsx`, A10–A12): only while off plan, under Plan vs forecast and above the slot list, one card per suggestion, the default first.
   - The title, tagged "Default · if nobody decides" or "Alternative".
   - Rows (A10): the next slot's new start and its move ("Slot 5 starts 15:42, +32 min"); slots added, shortened or dropped; slots with no driver; the number of warnings; for C, each changed position ("Slot 7 driver: Tom → Eric"); team laps and the fair share (unchanged, as 5d decided).
   - **Preview** (toggles, `aria-pressed`) and **Apply** ("Applying…" while in flight); a refusal under the card.
4. **While previewing** (A13):
   - **Bars:** the Plan row draws the suggestion's slots and positions, labelled "Preview", with its conflicts; the Forecast row is unchanged. The panel's note says "Previewing: Keep Ben in the car".
   - **Slot list:** the suggestion's slots instead of the forecast's: start and end, the move from the current plan, driver and spotter, its warnings; added slots marked, dropped ones struck through.
   - **Team totals:** the projected column shows "before → after" per driver (`effects.laps.drivers`).
   - **You:** the viewer's warnings become the suggestion's.
5. **Setup page:** while off plan, the Live banner reads "Off plan. Behind plan +32 min. Ways to adjust are in the live view." beside "Open live view" (its model already has the forecast).

## 3. Files

- `services/schedules.service.ts`: `replanSchedule`. `models/schedule-setup.model.ts`: `replan()`, the forecast after `#apply`.
- `models/ways-to-adjust.model.ts` (new).
- `routes/race-control/schedule-view/`: `incident-card.tsx`, `ways-to-adjust.tsx`, `applied-notice.tsx` (new); `schedule-view.utils.ts` gains the incident texts, `suggestionRows` (A10's rows) and `previewSlotsOf` (a suggestion as the slot list's rows); `schedule-view.tsx`, `plan-bars.tsx` (the row label), `slot-list.tsx` (takes rows), `team-totals.tsx` (before → after), `your-duties.tsx` (warnings passed in) change.
- `routes/schedule/setup-page.tsx`: the Off plan banner.
- `apps/frontend/AGENTS.md`: the live view item.

## 4. Errors and edge cases

- **A refused Apply** shows the server's message under its card, and the plan is fetched again: after a `conflict` the suggestions follow the new plan; after an `invalid` (say, a slot started while deciding) they follow the new lock.
- **The previewed suggestion goes** (back on plan, or a push removed that kind): the preview ends and the page shows the plan.
- **A stale forecast:** suggestions are still made from it; the strip already says "Forecast may be out of date". Apply stays possible: the server checks what was driven.
- **Completed, or not allowed:** the cards show without Apply.
- **No incident and on plan:** neither the card nor the panel shows.

## 5. Testing (Vitest)

- **Model:** none on plan, some off plan; worked out again when the forecast changes, not otherwise; preview toggles and ends itself when its kind goes; the Apply request (`basedOn`, the whole list, only changed positions, dropped names cleared); success gives the notice; a conflict refreshes and shows the message; a second Apply is ignored while one runs; `undoApplied` clears the notice or shows the refusal.
- **`ScheduleSetup`:** `replan` through `#apply`; the forecast fetched again after an apply and an undo.
- **Components:** the incident card for contact, tow and repair, running and ended, with "Off plan since"; A10's rows, with C's changes; Preview swapping the bars' Plan row, the slot list and the totals, and ending on a second tap; Apply in flight and refused; the notice's Undo; the setup page's Off plan banner.

## 6. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-adjust-1-model`: this spec, `replanSchedule`, `ScheduleSetup.replan`, the forecast after `#apply`, `WaysToAdjust`.
2. `feat/schedule-adjust-2-incident`: the incident card and the setup page's Off plan banner.
3. `feat/schedule-adjust-3-ways`: the Ways to adjust panel, the preview through the bars, slots, totals and You, Apply and the notice with Undo.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 6b. A5 (the effect of a manual change on later slots before applying it) is not in 6b's rows and is left as it is: the signup list shows warnings at once.

## Results

- **PR 1:** `replanSchedule`, `ScheduleSetup.replan`, the forecast fetched after `#apply`, and `WaysToAdjust`.
- **PR 2:** `IncidentCard` with `shownIncident` and `incidentView`; the setup page's Off plan banner.
- **PR 3:** `WaysToAdjustPanel` with `suggestionRows`, the preview through `PlanBars` (`planLabel`, `note`), `SlotList` (rows from `previewRowsOf`), `TeamTotals` (`after`) and `YourDuties` (`warnings`), and `AppliedAdjustNotice` with Undo.
- Tests for each.

## Deviations

- **Dropped slots are not sent:** this spec first had Apply send the names on dropped slots as `userId: null`, but `POST /replan` refuses a position on a slot past the new list and clears those names itself (`Docs/Specs/schedule-replan.md` §1).
- **The slot list takes forecast-shaped rows:** a preview's slots are given as `ForecastSlot`s (`previewRowsOf`), whose `diffMin` is then the move from the current plan, rather than a new row type.
- **The incident and Ways to adjust moved into the grid** (`Docs/Specs/schedule-incident-layout.md`): they first sat full width above it and pushed Plan vs forecast below the first screen.
- **The incident card follows the mockup** (`Docs/Specs/schedule-incident-panel.md`): phase tiles and a row of facts replace the list and the cost meter, and the title names the driver and the stint after "Incident".
- **A previewed way is the forecast row** (`Docs/Specs/schedule-incident-panel.md` §10): it used to replace the plan row, which left the forecast the same in every preview; now the plan row is always the real plan and the forecast row, labelled Preview, is the way's.
- **The ways to adjust are a radio group** (`Docs/Specs/schedule-incident-panel.md` §10): one is always selected, the default at first; tapping the selected one no longer ends its preview, and the default's selection is the forecast with nothing laid over the page.
- **Every refusal fetches the plan again,** not only `conflict`: the page's `Outcome` carries the message, not the code, and the Generate page does the same. A refresh after any refusal is harmless.
