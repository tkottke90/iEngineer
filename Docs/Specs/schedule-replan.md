# Design: re-timing and suggestions (sub-project 5d)

**Status:** implemented 2026-12-20 as three stacked PRs (`feat/schedule-replan-1-retiming` … `-3-apply`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` A3–A5, A10–A14 (A15, the off-plan alert, is sub-project 7).
**Builds on:** `Docs/Specs/schedule-forecast.md` (the forecast), `Docs/Specs/schedule-off-plan.md` (the plan state), `Docs/Specs/schedule-locks-pins.md` (locks and pins), `Docs/Specs/schedule-generate.md` (the search, apply and `basedOn`).
**Scope:** `packages/types`, `apps/server`. Sub-project 6 shows "Ways to adjust" with the preview (`schedule-off-plan.html`).

## Intent

Once the schedule is off plan, the team needs ways to catch up: keep the driver in, change driver in the garage, or also move people to clear the conflicts that causes. Each must say what it does before anyone applies it, and applying one must make it the plan, so the forecast matches again. 5d lets the plan hold its own slot times, works out the suggestions, and applies and undoes them.

## Decisions

| Question                   | Decision                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it is shown          | Nowhere yet: the rules and the API. Sub-project 6 shows "Ways to adjust" with the preview.                                                                        |
| How a re-timed plan lives  | `schedules.slot_plan`: the plan's own slot list (`[{ n, startMin, endMin }]`), null until the first re-plan. `slotsOf` returns it when set, so no reader changes. |
| Where suggestions are made | A pure `suggestionsOf` in `packages/types`, so the browser previews them; the server checks and writes what is applied, as for generation.                        |

## 1. Re-timing (the plan's own slots)

- **Data:** `schedules.slot_plan` (jsonb, null by default): `[{ n, startMin, endMin }]` in minutes from the plan's start, the shape `slotsOf` returns. `ScheduleDetail` carries it as `slotPlan`, and `slotsOf` returns it when set, else works the slots out as today. The readers (the rule checks, generation, the forecast and its drift, the signup list) get it with the settings and do not change.
- **A valid list:** numbered 1..N without gaps, each ending after it starts, in order and not overlapping; the locked slots (≤ `locked_through`) keep their numbers and times exactly; the last ends at the race's end.
- **Positions:** a dropped slot's names are cleared (logged as position clears, as a shorter race clears them); an added slot starts empty; every other slot keeps its names. A re-plan moves times, not people; only suggestion C changes people.
- **With the earlier sub-projects:** locks already refuse the start, duration and stint length during a race, so the list never goes stale against the settings. Pinned slots keep their names; their times may move (a pin is about people). After a re-plan the forecast's planned starts come from the list, the drift falls back, and the watcher returns the schedule to on plan once no incident runs (A6e).

## 2. The suggestions (A3, A4, A10–A13)

`suggestionsOf({ detail, actuals, forecast, now })` in `packages/types/src/schedule-suggest.ts`. Nothing while on plan (A6c); while off plan, up to three (A11, A12):

- **A, "Keep [driver] in the car"** (`keep`): the default, what happens if nobody decides. The forecast becomes the plan: driven slots at their actual times, the slot under way and those ahead at their forecast times, the end by A9 (the crossing slot shortened, later ones dropped, slots added to fill). Positions unchanged.
- **B, "Change driver in the garage"** (`change_now`): only while the car is in the pits and the next slot's planned driver differs. The slot under way ends at the expected pit exit (now plus the repair time left, or now), the next driver's slot starts there, and later slots chain at the forecast length to the end (A9). Worded "Use the repair for the driver change" when the current driver's turn was due to end with a change anyway (A11).
- **C, "… and fix the knock-on"** (`resolve`): from B (or A when B is not offered), it clears only the positions in conflict ahead (hard availability and rule breaks, never pinned or locked) and refills them with generation's fewest-warnings search, with pins and locked slots held: availability wins over the clock (A4). It lists the positions it changed, and is offered only when it resolves something.

**What each states (A10):** for every later slot its new start and the difference from the current plan; the slots added, shortened or dropped; the positions left without a driver; each availability conflict and rule break (`checkPlan` on the new plan); the projected team laps and the fair share, before and after (`forecastOf` on the new plan).

**Preview (A13):** a suggestion carries its whole new plan (slots and positions), so the page renders it, its forecast, the projected laps per driver and the warnings without the server. Nothing changes until it is applied.

## 3. Apply and undo (A14)

- **Route:** `POST /api/v1/schedules/:id/replan` `{ suggestion: 'keep' | 'change_now' | 'resolve', basedOn, slots, positions }`: `slots` is the whole new list, `positions` only those it changes, `basedOn` the newest change group's id.
- **Who and when:** any member (Z4), only while Live. A plan changed since (`basedOn` not the newest group) is `conflict`.
- **Checks** (the browser computes, as for generation): the slot list is valid (§1) with locked slots unchanged; positions on slots in the new list, for people on the roster; no position on a pinned or locked slot changes. Otherwise `invalid`. The rules are not checked: they only warn.
- **The write:** one change group, action `replan`, `candidate` the suggestion kind, holding one `slot_plan` entry (before the old list or null, after the new one) and a `position` entry for each position cleared on a dropped slot or changed by C.
- **Undo:** any member, like a plan change. It puts back the old list (null restores the worked-out slots) and the positions it changed; the watcher then re-evaluates, so the drift and the off-plan state it had return (A6e). Restore replays positions and pins, not the list.
- **History:** "applied a way to adjust: Change driver in the garage (3 positions)".

## 4. Testing

- **Rules (Mocha):** `slotsOf` with a stored list; suggestions only while off plan; A as the forecast; B only in the pits with a different next driver, and its wording when the turn was due to end; C changing only conflicting, unpinned, unlocked positions and offered only when it resolves something; each suggestion's effects (starts, added and dropped slots, warnings, laps and fair share).
- **Server:** the route's checks (slot shape, locked slots, pins, roster, a stale `basedOn`, not Live); one `replan` group; undo putting the slots and positions back; an integration case (`DATABASE_TEST_URL`).

## 5. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-replan-1-retiming`: this spec, `slot_plan`, `slotsOf` and the readers fed with it.
2. `feat/schedule-replan-2-suggestions`: `suggestionsOf`.
3. `feat/schedule-replan-3-apply`: the route, the write, undo and the history.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 5d.

## Results

- `packages/types`: `slotsOf` with `slotPlan`, `checkSlotPlan`, `ScheduleDetail.slotPlan`; `suggestionsOf` (`schedule-suggest.ts`), `SUGGESTION_KINDS` and `SUGGESTION_TITLES`; `ReplanRequest`.
- `apps/server`: `schedules.slot_plan` (migration `20261220T2244_schedule_slot_plan`), `planSlotsOf` everywhere the server reads slots, `ScheduleService.replan` and its undo, `POST /api/v1/schedules/:id/replan`, and the `replan` action and suggestion kinds in the change groups' checks (hand-written migration `20261220T2253_schedule_replan`).
- `apps/frontend`: the history's sentences for a re-plan and the slot times.
- Tests for each, and an integration case (run against a local `_test` database): off plan, apply A, back on plan, undo, off again.

## Deviations

- **What stays fixed when re-timing**: §1 said locked slots keep their times exactly, but A and B change the slot under way, which is locked (A1). The slots before it keep their planned times; the one under way keeps its start and may change its end (`checkSlotPlan`). The plan keeps planned times; what actually happened stays in the actuals.
- **B is offered whenever another driver follows** while the car is in the pits, not only when the next slot's driver differs. When the turn ends with this slot anyway it is "Use the repair for the driver change" (times only); when the turn would have gone on, "Change driver in the garage" gives the next slot to the next turn's driver, listed in `changed` (A11 asks for both).
- **The team's projected laps and the fair share do not move with a re-plan**: they come from the overall average and the time left (§2 of the requirements), so a suggestion reports them unchanged and each driver's projected laps before and after. The browser can therefore preview from the forecast and the actuals alone.
- **The server does not check the race end**: the browser derives the list from the forecast's race end; the server checks shape, order and what was driven.
- **C leaves a position open** when nobody free can take it, so `ReplanRequest.positions` take `userId: null`.
