# Design: correcting the race's actuals (sub-project 4c)

**Status:** approved 2026-12-20, to be built as a stack of PRs on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` T5–T7, T14, RT8.
**Builds on:** `Docs/Specs/schedule-actuals.md` (the actuals, read from the Race session and worked out by `actualsOf`), `Docs/Specs/schedule-undo-live.md` (change groups, undo, restore).
**Scope:** `packages/types`, `apps/server`, `apps/frontend`.

## Intent

Telemetry gets things wrong or misses them: a swap the session YAML reported late, a stint cut short by a gap, a long stop that wasn't a repair, a slot the matching put out of order. And it can't see who spotted. The team corrects the record by hand during the race; each correction is marked manual, overrides telemetry, and stays put whatever the plan's undo and restore do.

## Decisions

| Question               | Decision                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where corrections live | An overrides table, `schedule_corrections`, applied by `actualsOf` over what telemetry recorded. The session's records are never edited (T7, T12).                                        |
| History and undo       | Each correction is a change group in History, with no Undo; Restore never touches one (T7). A correction changes only by correcting again, or by "Back to telemetry".                     |
| Spotters (T5)          | **The planned spotter counts as the actual one unless someone corrects it** — the owner's decision, bending T5's "recorded by manual confirmation". Shown as "Spotter: Ben (as planned)". |
| Who may correct        | Any member, until the schedule is Completed (T6, T14, RT8).                                                                                                                               |

## 1. What can be corrected

Targets are stable keys within the linked Race session: a **stint** by its number (stable since 4b's seeding fix), a **stop** by its entry time, a **period's spotter** by the number of the period's first stint.

| Field     | Target | Value                                   | Effect on the reading                                           |
| --------- | ------ | --------------------------------------- | --------------------------------------------------------------- |
| `driver`  | stint  | a member's user id                      | Replaces the telemetry driver; running periods regroup with it. |
| `start`   | stint  | an ISO time                             | Replaces the stint's recorded start (T6).                       |
| `end`     | stint  | an ISO time                             | Replaces the stint's recorded end (T6).                         |
| `slot`    | stint  | a slot number in the plan               | The stint, and the period it opens, fill that slot (T14).       |
| `spotter` | period | a member's user id                      | Replaces the planned spotter (T5).                              |
| `kind`    | stop   | `ordinary`, `driver_change` or `repair` | Replaces the detected kind (RT8).                               |
| `repair`  | stop   | `false`                                 | Not a repair, even past the threshold (RT8).                    |

- **Matching with manual slots (T14).** A stint with a `slot` correction opens a period in that slot (a repair join still applies after it). The other periods take the remaining slots in order, so one correction never renumbers the rest.
- **Spotters.** A period's spotter is the slot's planned spotter (`positions`), unless corrected; the reading says which.
- **Marks.** Every corrected value in `ScheduleActuals` carries `manual: { by, at }` (the member's name and when).
- **Back to telemetry** removes a correction: the reading returns to what telemetry recorded.

## 2. Server

### Data (one migration)

`schedule_corrections`: `id`, `schedule_id` (FK, cascade), `session_key`, `target` (`stint` | `stop` | `period`, checked), `target_key` (text), `field` (checked to the list above), `value` (jsonb), `user_id` (FK, set null), `at`. Unique on `(schedule_id, session_key, target, target_key, field)`, so a new value replaces the old.

### Routes (`/api/v1/schedules/:id/corrections`)

- `PUT` `{ target, key, field, value }` sets a correction; `DELETE` `{ target, key, field }` removes it. Both answer the schedule's `ScheduleActuals`.
- Validated at the router (zod) by field: a member's id for `driver` and `spotter` (on the roster), an ISO time for `start` and `end`, a slot within the plan for `slot`, a stop kind for `kind`, `false` for `repair`; and the target must fit the field.
- Any member; refused when the schedule is Completed (`read_only`), or has no Race session (`invalid`).

### History

Each write is one change group: `scope: 'plan'`, an entry of kind `correction`, target `stint:<n>:<field>`, `stop:<entry>:<field>` or `period:<n>:spotter`, with the value before and after. The history reads "Ben corrected stint 7's driver to Tom" or "Ben put stint 7's driver back to telemetry". `NEVER_UNDONE` gains `correction`; Restore writes positions only, so it never touches one. A write pushes `schedule:changed` (the history) and `schedule:update { kind: 'actuals' }`.

### Reading

`ScheduleActualsService` loads the Race session's corrections for the schedule and passes them to `actualsOf` as `corrections`, with the slots' planned spotters.

## 3. The page

Corrections are offered while the schedule is not Completed.

- **Signup list:** each started slot's line shows its spotter, "Spotter: Ben (as planned)" or "(manual)", and a **Correct** button that opens a drawer for that period:
  - driver (a member, or "As recorded"), spotter (a member), slot (a number within the plan);
  - each stint's start and end times;
  - each field saves on its own and, once corrected, shows "manual · Ben, 14:05" and **Back to telemetry**.
- **Race panel:** tapping a stop opens a small dialog: its kind (Ordinary, Driver change, Repair), **Not a repair**, and **Back to telemetry**. A corrected stop is tagged "manual".
- **History:** the correction sentences, with no Undo.

## 4. Testing

- **Rules:** each field's effect; a stint moved to another slot leaving the others in order; a driver correction regrouping periods; spotter as planned vs corrected; removing a correction.
- **Server:** validation per field, members only, Completed refused; one `correction` group per write, never undoable, ignored by Restore; the replace-on-conflict; the push; the reading with corrections; integration (`DATABASE_TEST_URL`).
- **Frontend (Vitest):** the Correct drawer and its fields; Back to telemetry; the stop dialog; the manual marks and spotter wording; nothing to correct after End race; the history sentence.

## 5. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-corrections-1-rules`: this spec, `corrections` in `actualsOf`.
2. `feat/schedule-corrections-2-server`: the migration, routes, history and reading.
3. `feat/schedule-corrections-3-page`: the Correct drawer, the stop dialog, the marks.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 4c.
