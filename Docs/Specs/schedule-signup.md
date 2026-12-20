# Design: schedule signup

**Status:** implemented 2026-12-19 in four PRs stacked on `feat/schedule-core-4-setup` (#28). Results and deviations at the end.
**Scope:** `packages/types` (types, `checkPlan`), `apps/server` (a migration, positions, members' own settings, the `driving` preferences group), `apps/frontend` (the signup list and the member panels on the schedule page, the Driving preferences tab).
**Requirements:** `Docs/Product/endurance-schedule-requirements.md`: SU0–SU11, SU14, SU15, R3–R5, PF1–PF7, RL5–RL7, G5, P8, and M6 for signup and a member's own settings.
**Mockups:** `Docs/Product/endurance-schedule-mockups/schedule-setup.html` (signup, rules, progress).
**Plan:** sub-project 2a of `Docs/plans/endurance-schedule-plan.md`.
**Builds on:** `Docs/Specs/schedule-core.md` (the locked writes, `can`, the change log, `slotsOf`).
**Followed by:** sub-project 2b, undo, restore, the overwritten-edit notice (S3–S5) and live updates (M2).

## Intent

Members put names on positions. Each slot has a driver position and a spotter position, and any member can set, replace or clear any of them with one tap. Each member records their own availability, preferences and alert lead time for the schedule. One pure function, `checkPlan`, works out what the plan breaks, what it misses, and the totals. The browser runs it on every tap, so warnings and totals change as names go in. Nothing is ever blocked: a broken rule or a hard-availability conflict only warns (G5, SU4).

## Non-goals

- Undo and restore, the notice that someone overwrote your edit, and changes reaching other viewers without a reload. These are sub-project 2b. Until then, a member sees others' changes when they reload or when their own write answers with the current positions.
- Generation (3), pins (3 and 5), alert delivery (7). This sub-project stores the alert lead time; sub-project 7 uses it.
- The fair share from the session's registered drivers (T4). In planning the roster count stands in (P8).
- Per-driver rule values (RL3).

## Decisions

| Question                                           | Decision                                                                                                                                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Splitting sub-project 2                            | 2a is signup (this spec). 2b is undo, restore, S5 and M2.                                                                                                                                                    |
| Storage                                            | Approach A, as in sub-project 1: a positions table, columns on `schedule_members`, entries in `schedule_changes`.                                                                                            |
| What availability is keyed by                      | Clock hours in UTC. When the owner moves the start time, availability stays on the same clock hours, so "I can't do 02:00–05:00" keeps meaning that.                                                         |
| How preferred times of day are recorded            | A set of preferred local hours (0–23) and the member's IANA time zone.                                                                                                                                       |
| What happens to names when slots disappear         | They are cleared, after a confirmation that says how many and on which slots. Each clear is logged.                                                                                                          |
| What happens to names when a driver is removed     | Their positions are cleared and logged. Their availability and preferences for the schedule go with their member row.                                                                                        |
| Naming ("preferences" is already the app settings) | In code the schedule preferences are **driving preferences**. The saved set is the `driving` group in `users.preferences`; the per-schedule copy is on the member row.                                       |
| Where the saved set lives (PF6)                    | `users.preferences.driving`, following `Docs/Specs/preferences.md`: a key, not a table.                                                                                                                      |
| Warnings and notes                                 | A hard-availability conflict or a broken rule is a **warning**. A soft-availability conflict is a **note**: it is marked on the position (SU10) but not counted as a warning. Preferences are neither (PF3). |
| The alert lead time                                | Per member per schedule, on the member row, edited beside availability (R5).                                                                                                                                 |
| Conflicting edits                                  | The last write wins (SU2). Each position write answers with every current position.                                                                                                                          |

## 1. Data model

One migration package, planned from `src/prisma/contract.prisma` as in sub-project 1. The applied migration `20261219T0121_schedules` is not edited.

### `schedule_positions`

One row per name set on a position. An empty position has no row.

| Column        | Type                        | Notes                       |
| ------------- | --------------------------- | --------------------------- |
| `schedule_id` | int, FK `schedules` cascade |                             |
| `slot_no`     | int, not null               | From 1, as in `slotsOf`.    |
| `role`        | text, not null              | Check: `driver`, `spotter`. |
| `user_id`     | int, FK `users` cascade     | Indexed.                    |
| `updated_at`  | timestamptz, not null       | Set by hand on each write.  |

- The primary key is `(schedule_id, slot_no, role)`, so a position holds at most one name (SU2, SU0).
- Clearing a position deletes its row.
- The FK on `schedule_id` reuses the primary key's index, as `schedule_members` does.

### `schedule_members`: new columns

| Column                | Type                 | Default | Meaning                                                                                                           |
| --------------------- | -------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `availability`        | jsonb, not null      | `{}`    | `{ "2027-01-23T19:00:00.000Z": "hard", … }`. Keys are UTC hours, values `soft` or `hard`. A missing hour is open. |
| `availability_set_at` | timestamptz, null    |         | When the member last saved availability. Null is never, which the progress list needs.                            |
| `preferred_hours`     | smallint[], not null | `{}`    | Local hours, 0–23, in `time_zone`. Empty is no preference.                                                        |
| `time_zone`           | text, null           |         | The IANA zone of `preferred_hours`.                                                                               |
| `target_stints`       | int, null            |         | Null is no target.                                                                                                |
| `preferences_set_at`  | timestamptz, null    |         | When the member last saved preferences, or when join copied the saved set.                                        |
| `alert_lead_min`      | int, not null        | 10      | R5.                                                                                                               |

A copied schedule starts with only its owner, so none of this is copied (R3).

### The saved set (PF6, PF7)

`Preferences` in `packages/types/src/preferences.ts` gains a `driving` group:

```ts
driving: {
  preferredHours: number[]; // local hours 0–23, no repeats, ascending
  timeZone: string | null;  // IANA
  targetStints: number | null;
}
```

The default is `{ preferredHours: [], timeZone: null, targetStints: null }`, and `resolvePreferences` checks each key as it does `streaming`. On join, when the user's resolved `driving` group differs from the default, it is copied onto the new member row and `preferences_set_at` is set. After that, edits on either side never reach the other (PF7).

### The change log

- A new scope, `member`, for a member's changes to their own settings. Sub-project 2b needs the scope, because only that member may undo those. A new migration widens the scope check to `setup`, `plan`, `member`.
- New kinds:

| `kind`         | scope  | `target`        | `before` / `after`                                                                 |
| -------------- | ------ | --------------- | ---------------------------------------------------------------------------------- |
| `position`     | plan   | `slot:7:driver` | the user id or null, on each side. Set, replace and clear are all this kind (SU9). |
| `availability` | member | `user:<id>`     | the whole map, before and after                                                    |
| `preferences`  | member | `user:<id>`     | `{ preferredHours, timeZone, targetStints }`                                       |
| `alert_lead`   | member | `user:<id>`     | minutes                                                                            |

- A write that leaves a value unchanged logs nothing.

### What clears positions

Always in the same transaction as the change that causes it, with one `position` entry per cleared position (after: null):

- **A settings PATCH that leaves fewer slots.** A change to `durationMin` or `stintMin`, including clearing either to null (no slots), deletes the positions whose `slot_no` is above the new slot count.
- **Removing a driver** deletes their positions. Their member row, and with it their availability and preferences, is deleted as before.

## 2. The checker

`checkPlan` in `packages/types/src/schedule-check.ts` is a pure function and the only place the rules are checked. The browser runs it on every tap; the server runs it for the list; sub-project 3 will run it to score candidates.

### Input

```ts
interface PlanInput {
  settings: Pick<
    ScheduleSettings,
    | 'startsAt'
    | 'durationMin'
    | 'stintMin'
    | 'lapTimeMs'
    | 'maxStintsInRow'
    | 'minRestMin'
    | 'minStints'
  >;
  members: PlanMember[]; // the roster
  positions: SchedulePosition[]; // { slotNo, role, userId }
}

interface PlanMember {
  userId: number;
  availability: Record<string, 'soft' | 'hard'>;
  availabilitySet: boolean;
  preferredHours: number[];
  timeZone: string | null;
  targetStints: number | null;
  preferencesSet: boolean;
}
```

Positions on a slot that does not exist, or held by someone not on the roster, are ignored.

### Output

```ts
interface PlanCheck {
  slots: Slot[];
  turns: { userId: number; slots: number[] }[]; // consecutive slots with one driver, in order
  warnings: PlanWarning[];
  notes: { userId: number; slotNo: number; role: PositionRole }[]; // soft availability
  totals: {
    userId: number;
    driving: number;
    spotting: number;
    projectedLaps: number | null;
    target: number | null;
  }[];
  fairShare: { lapTotal: number; laps: number; driverCount: number; standIn: true } | null;
  unmet: {
    userId: number;
    target: { driving: number; target: number } | null;
    outsideHours: number[];
  }[];
  progress: { userId: number; state: 'done' | 'partly' | 'not_started' }[];
  openPositions: number;
}

interface PlanWarning {
  rule: 'availability' | 'spotterIsDriver' | 'maxStintsInRow' | 'minRest' | 'minStints';
  userId: number;
  slots: number[];
}
```

Warnings carry no text. The page writes the sentence and links the rule (RL5), and the rules panel's "slots that break this rule" (RL7) is the warnings filtered by `rule`.

### The checks

| Rule              | Warns when                                                                                                                        | One warning per | `slots`                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------------------- |
| `availability`    | A member holds a position, driver or spotter (R4), on a slot that touches an hour they marked hard. Skipped without a start time. | member          | the slots, ascending        |
| `spotterIsDriver` | One member holds both positions of a slot. Always on.                                                                             | member          | the slots                   |
| `maxStintsInRow`  | A turn is longer than the limit.                                                                                                  | turn            | the turn's slots            |
| `minRest`         | The gap from the end of a driver's turn to the start of their next turn is shorter than `minRestMin`.                             | short gap       | the later turn's first slot |
| `minStints`       | A roster member drives fewer slots than the limit, none included.                                                                 | member          | empty                       |

- **A rule at null is off** and produces nothing (RL1).
- **Availability:** a slot covers `[start, end)` in UTC, where start is `startsAt + startMin`. A position's level is the worst level of any UTC hour that range touches: hard is a warning, soft a note, open nothing. A 55-minute slot from 18:30 touches the 18:00 and 19:00 hours.
- **Turns** are runs of consecutive slots with the same driver. An empty driver position ends a run.
- Warnings are sorted by rule (the order above), then by first slot, then by user id, so both sides produce the same list.

### Totals, fair share and preferences

- **`totals`:** for each roster member, the driver and spotter positions held, the target, and the projected laps: the sum of their driving slots' minutes × 60,000 ÷ `lapTimeMs`, unrounded. Null without a lap time.
- **`fairShare` (P8):** `lapTotal = durationMin × 60,000 ÷ lapTimeMs`, `driverCount` is the roster size, and `laps = ceil(lapTotal ÷ driverCount × 0.25)`. Nothing is rounded before the final `ceil`, so the browser and the server agree. `standIn` is always true in planning: the page says the roster count stands in until a session reports its registered drivers. Null when the duration or lap time is not set.
- **`unmet` (PF4):** one entry per member with something unmet, otherwise none.
  - `target`: set when the member has a target and drives a different number of slots.
  - `outsideHours`: the member's driving slots that touch a local hour not in `preferredHours`, read in the member's `timeZone` (with `Intl.DateTimeFormat`). Empty when they have no preferred hours, no time zone, or the schedule has no start time.
- **`progress` (SU14):** Done when the member holds at least one position and has set both availability and preferences; Not started when they have done none of the three; otherwise Partly.
- **`openPositions` (SU6):** two per slot, minus the positions with a name.

## 3. Server

### Permissions

`can` in `src/utils/schedule-access.utils.ts` gains two actions:

| Action        | Who    | Also refused when | Requirement |
| ------------- | ------ | ----------------- | ----------- |
| `setPosition` | member | Completed         | SU1, SU3    |
| `editOwn`     | member | Completed         | R3, R5, PF1 |

Both are allowed in Live. `ScheduleCan` gains both flags. There is no action for editing another member's own settings, because the route only ever writes the caller's row (SU11, PF5).

### Routes

Added to `/api/v1/schedules`:

| Route                              | Body                                                 | Answer                                                        |
| ---------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------- |
| `PUT /:id/positions/:slotNo/:role` | `{ userId: number \| null }`                         | `{ positions: SchedulePosition[], replaced: number \| null }` |
| `PATCH /:id/me`                    | any of `availability`, `preferences`, `alertLeadMin` | `ScheduleDetail`                                              |

**`PUT …/positions/…`** sets, replaces or clears one position.

- `slotNo` must be a slot of the schedule (from `slotsOf`), `role` must be `driver` or `spotter`, and `userId`, when not null, must be on the roster. Otherwise `invalid`.
- It logs one `position` entry, or none when the value is unchanged.
- `replaced` is the user id the write took off the position, when it replaced one name with a different one (SU2). It is null for a set on an empty position, a clear, or no change.
- `positions` is every current position, so the caller also picks up what others changed.

**`PATCH /:id/me`** changes the caller's own member row. One log entry per part that changed.

| Field          | Rule                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `availability` | The whole map. Needs a start time and a duration (`invalid` without them). Keys are whole UTC hours (`…T19:00:00.000Z`) that touch the race window `[startsAt, startsAt + durationMin)`; values are `soft` or `hard`. Sets `availability_set_at`. |
| `preferences`  | `{ preferredHours, timeZone, targetStints }`, all three. Hours 0–23 with no repeats, stored ascending; `timeZone` a valid IANA zone, required when `preferredHours` is not empty; `targetStints` 1–50 or null. Sets `preferences_set_at`.         |
| `alertLeadMin` | 1–120.                                                                                                                                                                                                                                            |

Saving availability after the owner moved the start time: hours that no longer touch the window are refused, so the browser sends only the hours of the current window, and the save drops the rest.

The limits join `SCHEDULE_LIMITS` in `packages/types` (`targetStints`, `alertLeadMin`), and the server builds its zod schemas from them.

**The saved set** uses the existing route, `PATCH /api/v1/users/me/preferences`. `PreferencesPatchSchema` (`src/utils/preferences.utils.ts`) gains the `driving` group with the same checks as `preferences` above; null resets a key.

### Changes to existing behaviour

- **`ScheduleDetail`** gains `positions` (`SchedulePosition[]`). Its `members` become `ScheduleDetailMember`: `ScheduleMember` plus `availability`, `availabilitySet`, `preferredHours`, `timeZone`, `targetStints`, `preferencesSet` and `alertLeadMin`. Members see each other's availability and preferences: SU10 marks conflicting positions for everyone, and the totals show everyone's target.
- **The list item** gains `warnings`, the number of warnings `checkPlan` finds. `openPositions` now comes from `checkPlan`. The DAO's list bundles load the positions and the new member columns.
- **Join** copies the saved `driving` group (above).
- **Remove member** clears and logs the member's positions in the same transaction.
- **A settings PATCH** clears and logs the positions on slots it removes, in the same transaction. It compares the slot count of the locked row with the slot count after the patch.

### Conflicts

Writes keep sub-project 1's lock: each locks the schedule row, so two writes to one schedule never interleave. Two members setting different positions at once both land. Two setting the same position: the later one wins, and both are logged (SU2). Telling the earlier one is 2b's (S5).

## 4. Frontend

The schedule page (`routes/schedule/setup-page.tsx`) grows into the signup page of `schedule-setup.html`. It stays a layout; the new parts are their own components in `routes/schedule/`.

### Signup list (`signup-list.tsx`)

It replaces the read-only slot list.

- One row per slot: the number, the start time (local, or `+h:mm` without a start time), the driver position and the spotter position. Each position shows one chip per roster member, in their colour.
- **Tapping a name sets it; tapping the name already set clears it** (SU1, SU3). The screen changes at once and one PUT goes out. If the PUT fails, the position goes back and the reason shows.
- **Replacing someone** shows a short notice naming who was replaced (SU2), from the server's `replaced`.
- **Turns:** a divider wherever the driver changes. The caller's own positions are highlighted.
- **Conflicts:** a line under the row. Red for a hard-availability conflict or a broken rule, amber for a soft one (SU10).
- **Filters:** All, Open (a position without a name) and Mine.
- Read-only, with no chips to tap, when `can.setPosition` is false.

### Member panels

- **My availability (`availability-grid.tsx`):** the race's hours in the browser's local time. Tapping an hour cycles open → rather not → can't. The whole map saves 500 ms after the last tap (`useDebouncedSave`). Without a start time the panel says the owner has to set one first. The alert lead time (R5) is a stepper in the same panel.
- **My preferences (`my-preferences.tsx`):** a strip of 24 local hours to tap and a target-stints stepper. The browser's time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`) is shown and saved with them. Below, what the plan misses for the caller (PF4): "You drive 3 stints; your target is 4", "Slots 12 and 13 are outside your preferred hours".
- **Team totals:** driving, spotting, projected laps and target per member, the caller first. Below, "Fair share: N laps. The roster count stands in until the session reports its drivers." (SU5, P8).
- **Warnings:** one sentence per warning, linking to its rule in the rules panel (RL5).
- **Progress:** one row per member, with their chip, reading Done, Partly or Not started (SU14). Information only (SU15).
- **Rules panel:** each rule lists the slots that currently break it, the caller's highlighted (RL7).

### Confirmations

- **A setting change that removes slots with names on them** asks first, with `ConfirmDialog`: "This clears 3 names on slots 25–27." Cancel puts the field back to its saved value. A change that removes only empty slots saves without asking.
- **Removing a driver** says how many positions it clears.

### Preferences page

A new Driving tab, `/preferences/driving` (`routes/preferences/driving-page.tsx`), holds the saved set: preferred hours, target stints, and the time zone (PF6). It says that joining a schedule copies this set, and that later changes here do not reach schedules already joined (PF7).

### Phone (M6)

Below `md`, a slot row stacks the driver chips over the spotter chips, and each chip is at least 40 px tall. The member panels stack in one column under the list. Signup, availability and preferences must work by touch at 390 px.

### Code

- **`ScheduleSetup`** gains:
  - `positions`, shown as the server's last answer with the caller's pending writes laid over it. A failed write drops its pending entry and shows why, so the position returns to the server's value;
  - `check`, a computed signal from `checkPlan`;
  - `setPosition(slotNo, role, userId)` and `saveMine(patch)`, returning an `Outcome`;
  - `replacedNotice`, set from `replaced`.
- **`services/schedules.service.ts`** gains `setSchedulePosition` and `updateMyScheduleSettings`.
- **`schedule.utils.ts`** gains the warning sentences, the race window's local hours, and the confirmation text.
- The Schedules section of `apps/frontend/AGENTS.md` gains the signup notes.

## 5. Testing

### `checkPlan` (Mocha, `packages/types/test/schedule-check.test.ts`)

These matter most, since everything leans on them.

- A 55-minute slot touching two clock hours takes the worse level; availability is skipped without a start time; a spotter conflicts as a driver does.
- Each rule at its limit and one past it, and off at null.
- Min rest measured between turns, not between slots.
- Min stints counting a member with no slots.
- Turns split by a driver change and by an empty driver position.
- The fair share: the arithmetic, rounding up, and null without a lap time.
- Preferred hours read in the member's own time zone (a fixed zone such as `America/New_York`, not the test machine's).
- Progress states, open positions, and positions on missing slots or non-members ignored.

### Server (Mocha, every `it` tagged)

- **Unit:** the two new actions in `can`; the `/me` and position schemas; the `driving` group in `PreferencesPatchSchema` and `resolvePreferences`.
- **Orchestration** (`ScheduleService`, the DAO stubbed):
  - any member can set any position; a stranger gets `not_found`, Completed gets `read_only`;
  - a non-member user or a missing slot gets `invalid`;
  - `replaced` is set only on a replacement, and an unchanged value logs nothing;
  - `PATCH /me` writes only the caller's row, needs a start time and a duration for availability, and refuses hours outside the window;
  - join copies the saved set and sets `preferences_set_at`, and copies nothing when the set is the default;
  - removing a driver clears and logs their positions;
  - a PATCH that removes slots clears and logs their positions in the same write;
  - the list item's `warnings` and `openPositions`.
- **DAO**, the collections stubbed, with the `// Contract:` comment.
- **Integration** (`DATABASE_TEST_URL`): two members setting different positions at once both land; a PATCH that removes slots and its clears commit or roll back together.

### Frontend (Vitest)

- The model: a tap shows at once, a refused write puts the position back, and a write answered after a newer tap does not undo that tap.
- The signup list: a tap sets, a second tap clears, the replace notice shows, the filters, and read-only without `setPosition`.
- The availability grid: taps cycle, one save after the debounce, the message without a start time.
- The confirmations: shrinking with names asks and Cancel restores; shrinking without names saves; removal says how many positions it clears.
- The Driving tab saves the group.
- `schedule.utils.ts`: the warning sentences and the local hours of the window.

## 6. Rollout

Four PRs, stacked on `feat/schedule-core-4-setup` (#28), each passing the gates:

1. **Schema and checker:** the contract, the migration package (`schedule_positions`, the member columns, the wider scope check) and its ref, the types, `checkPlan` and its tests.
2. **Server:** the two actions, the routes, the service rules, join, removal, the slot-removal clears, the list's warnings, the `driving` preferences group, their tests, and the `apps/server/AGENTS.md` notes.
3. **Frontend signup:** the signup list, the model, totals, warnings, progress, the rules panel's breaking slots.
4. **Frontend personal settings:** the availability grid, my preferences, the alert lead time, the Driving tab, the confirmations, the `apps/frontend/AGENTS.md` notes, and this spec's status updated to implemented.

## Results

- **Schema:** migrations `20261219T1419_schedule_signup` (the positions table and the member columns) and `20261219T1420_schedule_change_member_scope` (the wider scope check).
- **Types:** `packages/types/src/schedule-check.ts` (`checkPlan`), the signup types and race-hour helpers in `schedules.ts`, and the `driving` group in `preferences.ts`.
- **Server:**
  - `ScheduleService.setPosition` and `updateMine`, and the clears in `patch` and `removeMember`;
  - `src/utils/schedule-signup.utils.ts` (schemas, the availability check, the member log entries);
  - the writer's position and member methods in `SchedulesDao`;
  - the two routes, and the `driving` group in `PreferencesPatchSchema`.
- **Frontend:**
  - `signup-list.tsx`, `team-panels.tsx`, `availability-grid.tsx` and `my-preferences.tsx`, with the earlier panels moved to `setup-panels.tsx`;
  - `ScheduleSetup` gains positions, `check`, `setPosition`, `saveMine` and `resetField`;
  - `/preferences/driving` (`driving-page.tsx`).
- **Tests:** `checkPlan`, the server's unit, orchestration, DAO and router tests, and Vitest tests for the model, the signup list, the member panels, the confirmations and the Driving tab. The integration cases in `test/integration/schedules.test.ts` are written but have not run: they need a disposable `*_test` database.

## Deviations

- **Two migrations.** The migration planner cannot alter a check constraint, so widening the change log's scope check is a hand-written package after the planned one.
- **`ScheduleDetail.you`.** The detail carries the caller's user id, so the page knows which member is "me" (Mine, the highlighted positions, the member panels) without the user service.
- **Marking settings set.** Saving availability or preferences sets its `*_set_at` even when nothing changed, because the member has now looked at them (SU14); only a change is logged. The availability panel has "Save as shown", so a member who is free the whole race can mark it set without a tap.
- **Out-of-order answers.** Each position write answers with every position. An answer older than one already taken supplies only its own position, so a slow answer never undoes a newer change.
- **Removing a driver asks first,** in a dialog that says how many positions it clears. Before this sub-project it removed at once.
- **Availability warnings link to nothing.** Availability is a member's own setting, not a rule, so only rule warnings link to the rules panel.
- **The fair share** is computed as one integer division, `ceil(durationMin × 60,000 ÷ (lapTimeMs × driverCount × 4))`, so floating point cannot push an exact share up.
- **The history** describes the new kinds ("set the driver on slot 7", "changed their availability").
- **One settings panel and a drawer** (`Docs/Specs/schedule-my-settings.md`). "My availability" and "My preferences" (§4) are now one "My availability & preferences" panel that summarises the member's choices, with Edit opening a drawer that saves availability, preferences and the alert lead time together. They no longer save as you go, and "Save as shown" is gone: Save marks both set.
- **The rules' breaks are in the Setup summary** (`Docs/Specs/schedule-setup-drawer.md`). The Rules panel (§4) is gone; each rule's sentence in the Setup panel has the slots that break it under it, and the warnings' links land there.
- **One Team panel** (`Docs/Specs/schedule-team-panel.md`). §4's Team totals and Progress panels are one Team panel: each member's stints driven and spotted beside their progress tag, and the caller's laps against the fair share (SU5). Laps, targets and the notes are in its drawer. SU14's "no counts of positions" defines what progress measures; the totals already showed every member's counts, so the merged row shows nothing new.
- **Warnings sit under Share, in the left column.** §4 put Warnings among the team panels on the right. The left column is now Setup, Share with the team, then Warnings, and the right is My availability & preferences, Team, then History. Each warning links to its rule in the Setup summary, now just above it in the same column. On a phone, where the left column comes first, the warnings show before the signup list. `WarningsPanel` (`team-panels.tsx`) is unchanged and rendered by the page; `TeamPanels` renders only the Team panel.
