# Plan: Discord repair alerts (#88, part 3)

## Context

The **Repair alerts** switch does nothing. The approved design is `Docs/Specs/discord-repair-alerts.md`: when the schedule is off plan because of a repair, the channel is asked whether it is one, and told when the car is back.

Work goes on `claude/laughing-ride-80pjb4-repair-alerts`, stacked on part 2: one commit per task, tests first. Its PR, when asked for, targets part 2's branch.

Server paths are under `apps/server/src/`.

## Tasks

### 1. One stop, one identity (fixes a web app bug)

`packages/types/src/schedule-actuals.ts`: a `sameStop(a, b)` rule (entry times within 60 s) used for corrections of target `stop`, for the just-recorded stop and for the live pit. The newest matching correction of a field wins. `schedule-service.ts` `correct()` finds an existing stop correction by the same rule and reuses its key, so "Back to telemetry" removes it.

Write the failing test first: a correction made on an open stop still applies to the finished record 3 s apart.

### 2. Confirming a repair

- `repair` corrections accept `true` (`CORRECTION_VALUES` in `handlers/schedules.ts`, the value's type in `packages/types`).
- `correctedStop`: `true` makes the repair `confirmed` and keeps the kind, so a driver change stays one; an `ordinary` or `tow` stop becomes `repair`.
- History text for `true` in `apps/frontend/src/routes/schedule/schedule.utils.ts`.

### 3. State column

`schedules.repair_asks jsonb`: by stop key, `{ enteredAt, messageId, attempts, shown, finished }`. Migration, `saveRepairAsks` in `dao/schedules.dao.ts`, integration case.

### 4. What to do (pure)

`utils/repair-alerts.utils.ts`: `repairActions(input) → ask | edit | finish`. One test each:

- Ask: a repair stop, no manual mark, schedule off plan, its incident's `costS` over `offPlanMin`, open or ended within 15 minutes. Once per stop (`sameStop`).
- A stop first seen ended: one past-tense question, marked finished.
- Edit: the message's answer no longer matches the stop (answered on the web, or put back to telemetry).
- Finish: the stop has exited, was asked about, and still counts as a repair; once.
- Switch off, or schedule not Live: nothing.

### 5. Messages, buttons and sending

- `entities/discord/features/repair-alerts.ts`: bodies with no mentions; `custom_id` `repair:<schedule id>:<entry ms>:y|n`. A press: the bot must be the schedule owner's; the presser a member linked by Discord id, else a private note; already marked → private "Already marked by …"; otherwise remove any `kind` correction, set `repair`, and answer with the updated text and no buttons. A refusal (Completed) is answered privately with its message.
- `entities/schedules/repair-alerter.ts`: run from `AlertRunner`'s pass after the plan update, so off plan is announced first. Reads `app.scheduleActuals.actualsFor(id, ownerId)` only when Live, the switch is on, and the schedule is off plan or has a question open. Saves before posting; 3 attempts.
- Wire in `discord.ts`.
- Orchestration tests with signed presses: ask, answer, web answer, finish, restart, failed post, unlinked presser.

### 6. Web app and docs

- `routes/schedule/setup-drawer.tsx`: the switch's note is true again ("Discord alerts when a repair starts and ends.").
- `contracts/discord.md`, `Docs/Specs/schedule-corrections.md` (`true`, the 60 s rule), the plan's row 7d, `apps/server/AGENTS.md`, `apps/docs/content/docs/scheduler/` (turn-alerts, settings-and-rules).
- Retake the drawer screenshots.

## Verification

- `npm run build && npm run typecheck && npm run lint && npm run format:check && npm test`, with `DATABASE_TEST_URL`; `npm run docs:shots:check`.
- Boot the server with Discord on.
- **Needs you:** real Discord and a recorded race with a repair (`Docs/Specs/ibt-replay.md`, or `fixtures/crash-telemetry/`).

## Risk

Two real stops less than 60 s apart would be treated as one. That needs a car to leave the pits and come back within a minute.
