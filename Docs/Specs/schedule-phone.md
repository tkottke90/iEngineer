# Design: the race on a phone (sub-project 6c)

**Status:** implemented 2026-12-21 as two stacked PRs (`feat/schedule-phone-1-actions`, `-2-width`) on `feat/endurance-schedule`. The 390 px checklist (§3) is to be run by hand.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` M6, M7.
**Builds on:** `Docs/Specs/schedule-live-view.md` (6a), `Docs/Specs/schedule-adjust-view.md` (6b), `Docs/Specs/schedule-signup.md` (positions, the phone rules for signup), `Docs/Specs/schedule-locks-pins.md`, `Docs/Specs/schedule-corrections.md`, `Docs/Specs/schedule-history-drawer.md`.
**Scope:** `apps/frontend` only.

## Intent

During a race the team works from phones. M6 lists what must be fully usable by touch at 390 px: the schedule list, the live Schedule view, a member's duties, their availability and preferences, signup, and every race-day action an invited driver has (preview and apply a suggestion, pin, correct actuals, change a stop's kind, answer the repair confirmation, undo). M7 asks that the owner's setup actions stay reachable there without breaking the page. 6c brings the remaining race-day actions into the Schedule view, so the race is one page, and makes the listed surfaces fit 390 px.

## Decisions

| Question                    | Decision                                                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where race-day actions live | In the Schedule view too, reusing the setup page's pieces; the setup page keeps them.                                                                                                                     |
| How they come into the view | A slot row's **Edit** expands it in place (chips, Pin, Correct); one modal at most (`CorrectDrawer`). The side column uses the setup page's `HistoryPanel` (Undo) and `RacePanel` (stops and their kind). |
| How 390 px is checked       | A checklist run by hand (§3). Sub-project 6d brings Playwright and `@tkottke90/playwrite-test-runner` to automate it.                                                                                     |

## 1. Race-day actions in the Schedule view

### Shared slot pieces

`signup-list.tsx`'s private `Position` (one role's chips; read-only when locked or not allowed), its Pin toggle and `ActualLine` (what happened in the slot, with **Correct**) move to `routes/schedule/slot-actions.tsx`, exported as `PositionChips`, `PinToggle` and `ActualLine`, with the same props. The signup list imports them and renders as before.

### The view's slot list

- Each row that is not dropped has **Edit** while the caller may change the plan (`d.can.setPosition`) and nothing is previewed. It expands the row in place; tapping it again closes it; opening another row closes the first.
- The expanded row, labelled "Plan" (the row's times stay the forecast's):
  - **Driver** and **Spotter** chips: a tap sets or clears that position through `setup.setPosition`, which shows it at once, puts it back when refused, and raises the "you replaced" notice. `setup.positionError` shows under the row when refused.
  - **Pin / Unpin** through `setup.setPin`.
  - A locked slot (≤ `d.lockedThrough`) shows its names read-only, without Pin.
  - For a driven or running slot, the `ActualLine` (who drove and spotted, the laps) with **Correct**, which opens `CorrectDrawer` for the period's first stint.
- While a way to adjust is previewed, Edit is hidden and an open row closes: the rows show the suggestion, not the plan.

### The view's side column

- **History:** the setup page's `HistoryPanel` replaces the view's Changes list (`RecentChanges` is removed): the newest 3 groups with **Undo**, and **All history** opens `HistoryDrawer` with Restore to here.
- **Race:** `RacePanel`, with `corrections={setup}` while `d.can.setPosition`: laps per driver, every stop, incidents and gaps. Tapping a stop opens `StopDialog`, which sets its kind; marking a stop as a repair is how the app confirms one (RT4).
- No new data: the view's `ScheduleSetup` has every write, and the forecast follows each one (6b).

## 2. The 390 px pass

### Fixes

- **One touch-size class:** `TOUCH_KEY`, which is `KEY` plus `min-h-10 md:min-h-0`, exported beside `KEY` in `components/camera/camera-controls.tsx`. Its copies (`SMALL_KEY` in `history-panel.tsx`, `ACTION` in `ways-to-adjust.tsx`, and those in `generate-page.tsx`, `notices.tsx` and `applied-notice.tsx`) use it.
- **Race-day controls are 40 px to tap below `md`:** the view's Edit and Pin, `RacePanel`'s stop rows, `StopDialog`'s and `CorrectDrawer`'s buttons. The chips already are.
- **Race Control's sub-header on the Schedule view** hides the car picker: it steers only the Driver and Spotter feeds, and at 390 px it pushes the view's buttons onto a third row.
- **Times do not break inside a value:** "14:05 – 16:11", "19:55:00 left" and the like are `whitespace-nowrap`, so the strip and the rows wrap between parts.
- **Already so, kept:** Now and Next stack below `sm`; the side column falls under the main one below `lg`; the bars scroll in their own box; the Ways to adjust cards are one column; drawers are full width (`w-[min(32rem,100%)]`).

### What is covered

- **M6 (designed for a phone):** the schedule list; the Schedule view (strip, Now and Next, incident card, Ways to adjust, bars, slots with Edit, You, Team totals, History, Race); My settings (availability, alert lead time, preferences); signup on the setup page; `CorrectDrawer`, `StopDialog`, `HistoryDrawer`.
- **M7 (reachable, not designed for it):** the Setup and Link drawers, Go Live, End race with its typed name, Generate, the team drawer's Remove, Copy and Delete. Fixed only where they break the page (a sideways scroll, a control out of reach).

## 3. The checklist (390 px)

Run in the browser's device mode at 390 × 844, or on a phone, against the dev stack with a Live, linked schedule. For each page: **no sideways scroll of the page; every control listed reachable and at least 40 px tall to tap; drawers full width with their own scroll; no text overlapping.**

1. **Schedule list** (`/schedule`): rows, the filter row (scrolls sideways itself), "+ New schedule", a row's main action.
2. **Race Control, Schedule** (`/race-control?view=schedule`): the view buttons and the schedule picker on at most two rows; the strip; Now and Next; the incident card; Ways to adjust: Preview, Apply, the notice's Undo; the bars (scroll inside their box); a slot's Edit, its chips, Pin, Correct (drawer opens, a field saves); You; Team totals; History: Undo, All history; Race: tap a stop, change its kind.
3. **Schedule page** (`/schedule/:id`): signup chips set and clear a position; Pin; My settings drawer: availability, alert lead time, preferences, Save.
4. **Owner (M7)**: Setup drawer opens and saves; Link drawer; Go Live; End race (type the name); Generate (Apply); team drawer Remove; Copy; Delete. Each reachable, none breaking the page.

## 4. Files

- `routes/schedule/slot-actions.tsx` (new); `signup-list.tsx` uses it.
- `routes/race-control/schedule-view/slot-list.tsx` (Edit and the expanded row; new props `setup`, `editable`), `schedule-view.tsx` (`HistoryPanel`, `RacePanel`), `team-totals.tsx` (`RecentChanges` removed).
- `components/camera/camera-controls.tsx` (`TOUCH_KEY`) and its users; `race-panel.tsx`, `correct-drawer.tsx` (touch size).
- `routes/race-control/race-control.tsx` (the car picker on Driver and Spotter only).
- `race-strip.tsx`, `slot-list.tsx`, `now-next.tsx` (`whitespace-nowrap`).
- `apps/frontend/AGENTS.md`: the live view's actions, `TOUCH_KEY`.

## 5. Testing

- **Vitest:** the signup list's tests pass unchanged over the moved pieces. The view's slot list: Edit expands one row and closes another; a chip tap sends `setSchedulePosition` and shows at once, a refusal its reason; Pin sends `setSchedulePin`; a locked row has names without chips or Pin; Correct opens `CorrectDrawer`; no Edit while previewing or once completed. The side column: History's Undo sends `undoScheduleChange`; a stop opens `StopDialog`. Race Control: no car picker on the Schedule view. `TOUCH_KEY` carries `min-h-10`, and the view's Edit uses it.
- **Layout at 390 px:** the checklist (§3), by hand; 6d automates it.

## 6. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-phone-1-actions`: this spec, the shared slot pieces, Edit in the view, History and Race in its side column.
2. `feat/schedule-phone-2-width`: `TOUCH_KEY` and the touch sizes, the car picker, the non-breaking times, any M7 breakage found, the checklist in the PR description.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 6c and adds row 6d: Playwright and `@tkottke90/playwrite-test-runner` for automated UI tests, the 390 px checks first (spec to be written).

## Results

- **PR 1:** `routes/schedule/slot-actions.tsx` (`PositionChips`, `PinToggle`, `ActualLine`), used by the signup list and the view; a plan slot's Edit in the view's slot list; `HistoryPanel` and `RacePanel` in its side column (`RecentChanges` removed).
- **PR 2:** `TOUCH_KEY`, replacing its copies and on the race-day buttons (Edit, Pin, Correct, the stop dialog, the Correct drawer), with the stop rows 40 px tall below `md`; no car picker on the Schedule view; `Nowrap` on time values. Reading the M7 screens (the Setup and Link drawers, End race, Generate, the team drawer) found nothing that breaks 390 px: dialogs are capped at the screen width, Generate's bars scroll in their box, the grids collapse.
- Tests for each. The layout itself is the checklist's (§3), run by hand; 6d automates it.

## Deviations

- **Edit only on slots the plan has:** a forecast's added slot is not in the plan, and the server takes no position past the plan's slot list, so Edit is on rows that are done, running or ahead; a locked one opens read-only.
- **`Nowrap`** (`schedule-view/member-chip.tsx`) wraps the time values, rather than a class on each span.
