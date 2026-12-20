# Design: locked and pinned slots (sub-project 5c)

**Status:** implemented 2026-12-20 as three stacked PRs (`feat/schedule-pins-1-locks` … `-3-page`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` A1, A2, G9 (pins), S3 (pins in undo and restore), SU7.
**Builds on:** `Docs/Specs/schedule-off-plan.md` (the watcher), `Docs/Specs/schedule-actuals.md` (which slots have been driven), `Docs/Specs/schedule-generate.md` (fill and regenerate), `Docs/Specs/schedule-undo-live.md` (undo and restore).
**Scope:** `packages/types`, `apps/server`, `apps/frontend`. Re-timing the plan and the suggestions are sub-project 5d.

## Intent

During the race the plan keeps changing, but what has already happened must not. Slots driven or under way are locked against every change to the plan (A1). Ahead of them, the team can pin slots so generation, and later the suggestions, leave them as they are (A2, G9).

## Decisions

| Question               | Decision                                                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How writes know a lock | `schedules.locked_through`: the highest slot that has started, kept by the off-plan watcher on each evaluation. A write checks the row it has locked; no actuals read per write. |
| What a pin covers      | The whole slot: its driver and its spotter. People can still change a pinned slot's positions by hand; generation and suggestions cannot.                                        |
| Who pins               | Any member, until Completed (Z4), never a locked slot. Undoable and restored like positions (S3).                                                                                |
| Where it is shown      | On the signup list now: a pin toggle per slot, locked slots read-only. Sub-project 6 reuses both.                                                                                |

## 1. Locks (A1)

- **What is locked:** every slot up to the highest that has started, driven or under way, by the actuals' matching (T13, with corrections). Stored as `schedules.locked_through` (0 before the race). After End race everything is read-only anyway (P17).
- **Who keeps it:** the off-plan watcher (`ScheduleOffPlan`). On each evaluation it takes the highest `done` or `running` slot of the forecast and stores it when it changed (`ScheduleService.setLockedThrough`). Not logged: it is found, not chosen. The page hears of it through `schedule:update { kind: 'plan' }`.
- **What it stops**, each checked against the locked row:
  - setting or clearing a position on a locked slot: `conflict`, "Slot 7 has already been driven";
  - undo: `undoCheck`'s `isDriven` becomes `slotNo <= locked_through`;
  - restore: skips positions and pins on locked slots;
  - settings that move slots (start, duration, stint length): `invalid` once any slot is locked; the planned lap time can still change;
  - pinning or unpinning a locked slot: `conflict`.
- Corrections (4c) are not affected: they change the record, not the plan. Generation is already refused once the schedule is Live (G11).

## 2. Pins (A2, G9)

- **Data:** `schedule_pins` (`schedule_id`, `slot_no`, `user_id`, `at`), keyed on the slot. `ScheduleDetail` gains `pins: number[]` and `lockedThrough: number`.
- **Route:** `PUT /api/v1/schedules/:id/pins/:slotNo` `{ pinned: boolean }`: any member, until Completed, never a locked slot, and the slot must be in the plan. It answers the schedule.
- **History and undo (S3):** each change is a `pin` entry, scope `plan`, target `slot:7:pin`, `before`/`after` true or false. It is undone like a position; Restore puts pins back to the chosen point with the positions, skipping locked slots. The history reads "pinned slot 7" / "unpinned slot 7".
- **What a pin protects:**
  - a pinned slot's positions can still be set and cleared by hand (SU7: a pin keeps generation and suggestions off, not people);
  - **fill** (any member) leaves a pinned slot's empty positions empty (G9);
  - **regenerate** (the owner) replaces everything except pinned slots, which keep their names, empty ones included;
  - `generatePlans` takes `pinned` and treats those slots as fixed; `checkPlan` still counts them for the rules;
  - `applyPlan` refuses a candidate that changes a pinned slot (`conflict`: pinned after the candidates were made);
  - 5d's suggestions read the same pins.

## 3. The page

- **Signup list:** each slot's header has a pin toggle (`aria-pressed`, "Pin slot 7" / "Unpin slot 7") while the slot is not locked and the caller may change the plan, and a "Pinned" tag while pinned; a pinned slot is outlined (M6). A locked slot shows "Driven" (or "Under way" for the running one) with its positions as read-only names, no chips and no pin toggle. A refused write shows in the list's alert line.
- **Model:** `ScheduleSetup.setPin(slotNo, pinned)`, optimistic with rollback as `setPosition` is; `lockedThrough` and `pins` come with the detail.
- **Generate page:** "N pinned slots are kept as they are" when there are pins; regenerate's confirmation says so too.
- **History:** the `pin` sentence, with Undo.

## 4. Testing

- **Engine (Mocha):** fill leaves a pinned slot's empty positions; regenerate keeps pinned slots and replaces the rest.
- **Server:** `locked_through` updated by the watcher only when it changes; position, undo, restore, settings and pin writes refused or skipped on locked slots; the pin route's permissions, Completed and locked refusals; pins logged, undone and restored; `applyPlan` refusing a candidate over a pin; an integration case (`DATABASE_TEST_URL`).
- **Frontend (Vitest):** the pin toggle and its rollback; a locked slot read-only; the Generate page's pin line; the history sentence.

## 5. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-pins-1-locks`: this spec, the locks (server).
2. `feat/schedule-pins-2-pins`: pins in the engine and the server.
3. `feat/schedule-pins-3-page`: the signup list, the Generate page and the history.

`Docs/plans/endurance-schedule-plan.md` renames row 5c "Locks and pins" (A1, A2) and links this spec; a new row 5d, "Re-timing and suggestions" (A3–A5, A10–A14), follows it.

## Results

- `apps/server`: `schedules.locked_through` (migration `20261220T2121_schedule_locked_through`) kept by `ScheduleOffPlan` and checked on every plan write; `schedule_pins` (migration `20261220T2127_schedule_pins`), `PUT /api/v1/schedules/:id/pins/:slotNo`, pins in undo (`slotOfTarget`) and restore (`restorePins`), and `applyPlan`'s refusal.
- `packages/types`: `generatePlans`' `pinned` option; `ScheduleDetail.lockedThrough` and `pins`.
- `apps/frontend`: the signup list's pin toggle and locked slots, `ScheduleSetup.setPin`, the Generate page's pins, the history's pin sentence.
- Tests for each, and an integration case (run against a local `_test` database).

## Deviations

- **A removed member's positions on driven slots stay** as the record (`clearPositions` takes `afterSlot` with a member): the spec said only that locked slots never change; removing someone no longer clears their driven slots.
- **Restore's pins** are a separate helper, `restorePins`, beside `restorePositions`, rather than one `restorePlan`; the DAO's `positionEntriesAfter` became `planEntriesAfter` (positions and pins).
- **The history's pin sentence and the detail's new fields land in PR 2**, so the frontend's exhaustive history text and fixtures keep building.
- **The candidate cards keep their "kept" marks as before**; only the Preview shows a pinned slot's names as kept in regenerate mode.
