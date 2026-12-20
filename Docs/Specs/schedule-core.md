# Design: endurance schedule core

**Status:** implemented 2026-12-18 on `feat/endurance-schedule`, in four stacked PRs (#25 to #28). Results and deviations at the end.
**Scope:** `packages/types` (types, `slotsOf`), `apps/server` (a migration, a DAO, a service, routes), `apps/frontend` (the Schedule section: list, join, setup).
**Requirements:** `Docs/Product/endurance-schedule-requirements.md`: P1, P2, P5, P9–P17, R1, R6, SU12, SU13, SU16, S1, S2, X1, X2, Z1–Z5.
**Mockups:** `Docs/Product/endurance-schedule-mockups/schedules.html`, `schedule-setup.html`.
**Plan:** sub-project 1 of `Docs/plans/endurance-schedule-plan.md`.
**Followed by:** sub-project 2, signup and constraints.

## Intent

A schedule is an object people can create, find, share, join and manage. The owner creates a Draft, fills in its race settings on the setup page, and shares a link. Signed-in people who open the link join the schedule. Every change is logged with who made it and when.

## Non-goals

These belong to later sub-projects:

- Driver and spotter positions, availability, preferences, rule checks, warnings, the progress list, undo and restore, live updates (sub-project 2).
- Generation (3). Session linking, Go Live and End race (4). Forecasts (5). The live view (6). Discord (7).
- Live and Completed are in the schema and the permission check, but nothing in this sub-project sets them.

Not planned at all:

- A team above a schedule, handing ownership over, or an admin who sees every schedule (P12 says a member sees only schedules they joined).
- A way to invite other than the link (SU16). The mockup's roster "+ Add" button is dropped.
- Rotating the invite link.

## Decisions

| Question                                         | Decision                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| How a schedule is created                        | "+ New schedule" creates an empty Draft at once. The setup page is the form, and its stint count and slot list are the preview (P2). |
| The invite link                                  | A random token, `/schedule/join/<token>`. It cannot be guessed and is never rotated.                                                 |
| Stint length or duration changes after names set | Names stay on their slot number. Sub-project 2 clears names on slots that no longer exist, with a warning first.                     |
| Undo                                             | Any single change can be undone, even with later changes after it. The log stores one entry per change with before and after values. |
| The event                                        | Free text.                                                                                                                           |
| Storage                                          | Relational tables and a change log (approach A). Slots are computed, not stored, until re-planning needs them.                       |

## 1. Data model

One migration package under `apps/server/migrations/app/`, planned from `src/prisma/contract.prisma` (run `npm run contract:emit`, then `npx prisma migration plan`).

### `schedules`

| Column               | Type                    | Notes                                                                         |
| -------------------- | ----------------------- | ----------------------------------------------------------------------------- |
| `id`                 | serial PK               |                                                                               |
| `owner_id`           | int, FK `users` cascade | Fixed (Z2).                                                                   |
| `name`               | text, not null          | Default `Untitled schedule`.                                                  |
| `event`              | text, null              | Free text.                                                                    |
| `status`             | text, not null          | Check: `draft`, `signup_open`, `final`, `live`, `completed`. Default `draft`. |
| `starts_at`          | timestamptz, null       | UTC (X1).                                                                     |
| `duration_min`       | int, null               |                                                                               |
| `stint_min`          | int, null               | Estimated stint length.                                                       |
| `lap_time_ms`        | int, null               | Planned lap time.                                                             |
| `max_stints_in_row`  | int, null               | Rule. Null is the default (unlimited), so the rule is off (RL1).              |
| `min_rest_min`       | int, null               | Rule, stored in minutes, shown in hours. Null is zero, so off.                |
| `min_stints`         | int, null               | Rule. Null is none, so off.                                                   |
| `off_plan_min`       | int, not null           | Default 10 (A16).                                                             |
| `repair_threshold_s` | int, not null           | Default 180 (RT2).                                                            |
| `repair_alerts`      | boolean, not null       | Default true (N15).                                                           |
| `invite_token`       | text, unique, not null  | `randomBytes(16).toString('base64url')`.                                      |
| `created_at`         | timestamptz             | Default now.                                                                  |
| `updated_at`         | timestamptz             | Default now, on update now.                                                   |

The fourth rule, "a spotter is never the driver of the same slot", is always on and has no value, so it has no column.

### `schedule_members`

| Column        | Type                        | Notes                    |
| ------------- | --------------------------- | ------------------------ |
| `schedule_id` | int, FK `schedules` cascade | PK with `user_id`.       |
| `user_id`     | int, FK `users` cascade     | Indexed, for the list.   |
| `colour`      | text, not null              | A hex colour, see below. |
| `joined_at`   | timestamptz, not null       | Default now.             |

- The owner has a row: they are the first invited driver (Z2).
- The role is not stored. A member is the owner when `user_id = schedules.owner_id`.
- Removing a driver deletes their row. Opening the link again adds a new row.
- **Colour:** the first colour of a 12-colour palette (`SCHEDULE_COLOURS`, `apps/server/src/utils/schedule-colours.utils.ts`) that no member of the schedule has. With all 12 taken, the least-used one, first in palette order on a tie.

### `schedule_changes`

| Column        | Type                                | Notes                                                         |
| ------------- | ----------------------------------- | ------------------------------------------------------------- |
| `id`          | bigserial PK                        |                                                               |
| `schedule_id` | int, FK `schedules` cascade         | Index `(schedule_id, id DESC)`.                               |
| `user_id`     | int, null, FK `users` set null      | The log outlives a deleted account.                           |
| `at`          | timestamptz, not null               | Default now.                                                  |
| `scope`       | text, not null                      | Check: `setup`, `plan` (S3's two permission groups).          |
| `kind`        | text, not null                      | See below.                                                    |
| `target`      | text, null                          | What changed, within the kind.                                |
| `before`      | jsonb, null                         | The value it replaced, in API form.                           |
| `after`       | jsonb, null                         | The value it set, in API form.                                |
| `undone_by`   | bigint, null, FK `schedule_changes` | The entry that reversed this one. Unused until sub-project 2. |

Kinds written by this sub-project, all `setup` scope:

| `kind`           | `target`                        | `before` / `after`               | Undoable |
| ---------------- | ------------------------------- | -------------------------------- | -------- |
| `created`        | null                            | null / null                      | no       |
| `copied`         | null                            | null / `{ "fromId": 12 }`        | no       |
| `setting`        | the field name, e.g. `stintMin` | the field's old / new value      | yes      |
| `status`         | null                            | old / new status                 | yes      |
| `member_joined`  | `user:<id>`                     | null / `{ "colour": "#60a5fa" }` | no       |
| `member_removed` | `user:<id>`                     | `{ "colour": … }` / null         | no       |

One PATCH that changes three fields writes three `setting` entries, so each can be undone on its own. Sub-project 2 adds the `plan` scope kinds (positions, pins).

### Slots

Slots are not stored before re-planning (sub-project 5) needs explicit times. `slotsOf` in `packages/types/src/schedules.ts` computes them:

```ts
interface Slot {
  n: number;
  startMin: number;
  endMin: number;
} // minutes from the race start, n from 1
function slotsOf(s: { durationMin: number | null; stintMin: number | null }): Slot[];
```

- Either input null: no slots.
- Count: `ceil(durationMin / stintMin)`. Every slot is `stintMin` long except the last, which ends at `durationMin` (P5).
- Clock times are `startsAt + startMin`, shown in the viewer's local time (X2). With no `startsAt`, the slot list shows race-clock offsets (`+0:55`).

Turns (consecutive slots with one driver) need positions, so `turnsOf` arrives with sub-project 2.

## 2. Server

### Structure

- **`SchedulesDao`** (`src/dao/schedules.dao.ts`, `app.dao.schedules`) owns the three tables. Every write runs in `db.transaction`, as in `UserDao`, and begins with `SELECT … FROM schedules WHERE id = $1 FOR UPDATE`. The lock serialises writes per schedule, so two joins cannot pick the same colour and a status check cannot race a status change. The write and its log entries commit together.
- **`ScheduleService`** (`src/entities/schedules/schedule-service.ts`, `app.schedules`) holds the rules: it loads the actor, calls `can`, validates, and calls the DAO. Handlers never call the DAO.
- **`can(actor, action, schedule)`** (`src/utils/schedule-access.utils.ts`) is a pure function and the only permission check. `actor` is `{ userId, member: boolean, owner: boolean }`. Later sub-projects add their actions to it.

### Actions in this sub-project

| Action         | Who                   | Also refused when                                       | Requirement  |
| -------------- | --------------------- | ------------------------------------------------------- | ------------ |
| `view`         | member                |                                                         | Z4           |
| `editSetup`    | owner                 | Completed                                               | P1, RL8, A16 |
| `setStatus`    | owner                 | Live or Completed; target not Draft, Signup open, Final | P9           |
| `removeMember` | owner                 | Completed; the target is the owner                      | SU16         |
| `copy`         | owner                 | (never: a Completed schedule can be copied)             | P11, P17     |
| `delete`       | owner                 | (never: a Completed schedule can be deleted)            | Z5, P17      |
| `join`         | anyone with the token | Completed, unless already a member                      | SU13, P17    |

### Errors

`ScheduleError` (`src/errors/schedule-error.ts`) is an `HTTPError` with `expose` set and a code that fixes its status. Match it with `isScheduleError`, never `instanceof`.

| Code          | Status | When                                                                     |
| ------------- | ------ | ------------------------------------------------------------------------ |
| `not_found`   | 404    | No such schedule, or the caller is not a member. An unknown token.       |
| `forbidden`   | 403    | A member without the right (Z4).                                         |
| `read_only`   | 409    | Any write to a Completed schedule (P17), including a new member joining. |
| `invalid`     | 400    | A value out of range, a status not allowed, removing the owner.          |
| `unavailable` | 503    | PostgreSQL is not reachable.                                             |

A member who cannot do something gets 403, not 404: they already know the schedule exists. When two people save the same field at once, the later save wins and both are logged. Telling the earlier editor (S5) is sub-project 2's.

### Routes

`/api/v1/schedules` (`src/handlers/schedules.ts`, `createSchedulesRouter({ requireUser })`), every route signed-in. Bodies and params are checked with the zod middleware.

| Route                         | Body / query                              | Answer                                                              |
| ----------------------------- | ----------------------------------------- | ------------------------------------------------------------------- |
| `GET /`                       |                                           | `ScheduleListItem[]`, ordered (below)                               |
| `POST /`                      |                                           | 201, `ScheduleDetail` of a new Draft                                |
| `GET /:id`                    |                                           | `ScheduleDetail`                                                    |
| `PATCH /:id`                  | `ScheduleSettingsPatch`                   | `ScheduleDetail`                                                    |
| `PUT /:id/status`             | `{ status }`                              | `ScheduleDetail`                                                    |
| `POST /:id/copy`              |                                           | 201, `ScheduleDetail` of the copy                                   |
| `DELETE /:id`                 |                                           | 204                                                                 |
| `DELETE /:id/members/:userId` |                                           | `ScheduleDetail`                                                    |
| `GET /:id/changes`            | `?before=<id>&limit=` (1–100, default 50) | `{ changes: ScheduleChange[], next: string \| null }`, newest first |
| `POST /join/:token`           |                                           | `{ id }`. Idempotent for a member.                                  |

**Create:** a Draft with only the defaults set, the caller as owner and first member, and a `created` entry.

**Copy (P11):** a new Draft owned by the caller, named `<name> (copy)` (cut to 80 characters), with a new token. It keeps `event`, `starts_at`, `duration_min`, `stint_min`, `lap_time_ms`, the three rules and the three thresholds. Its roster is the caller only. It writes `created` and `copied` entries in the new schedule.

**List order (P15):** by status (Live, Signup open, Final, Draft, Completed), then by last edit, newest first. The last edit is the newest `schedule_changes` row. The browser filters, and counts each filter from the full list.

### Validation (`ScheduleSettingsPatch`)

Every field is optional. A nullable field takes `null` to clear it. Unknown fields are refused.

| Field              | Range                            |
| ------------------ | -------------------------------- |
| `name`             | 1–80 characters after trimming   |
| `event`            | up to 120 characters, or null    |
| `startsAt`         | ISO 8601 with an offset, or null |
| `durationMin`      | 30–2880, or null                 |
| `stintMin`         | 5–360, or null                   |
| `lapTimeMs`        | 20,000–1,200,000, or null        |
| `maxStintsInRow`   | 1–20, or null (off)              |
| `minRestMin`       | 1–1440, or null (off)            |
| `minStints`        | 1–50, or null (off)              |
| `offPlanMin`       | 1–120                            |
| `repairThresholdS` | 30–1800                          |
| `repairAlerts`     | boolean                          |

A field whose new value equals the stored one writes no log entry.

### Types (`packages/types/src/schedules.ts`)

- `ScheduleStatus`, `ScheduleSettings` (every field above), `ScheduleSettingsPatch`.
- `ScheduleMember`: `{ userId, name, colour, owner, joinedAt }`. The name is the shown name (`chosen_name`, else the stored display name), as for overlay viewers.
- `ScheduleListItem`: `id`, `name`, `event`, `status`, `startsAt`, `durationMin`, `stintMin`, `slotCount`, `openPositions`, `missing` (which of `durationMin`, `stintMin`, `lapTimeMs` are unset), `roster` (`ScheduleMember[]`), `owner` (`{ userId, name }`), `isOwner`, `lastEdit` (`{ by: string | null, at }`).
- `ScheduleDetail`: `ScheduleSettings` plus `id`, `status`, `members`, `invitePath` (`/schedule/join/<token>`), `can` (a flag for each action above except `join`, for the caller), `lastEdit`.
- `ScheduleChange`: `{ id, at, by: string | null, scope, kind, target, before, after }`.
- In this sub-project `openPositions` is `2 × slotCount` (a driver and a spotter position per slot). Sub-project 2 counts the names set.

### Wiring

`createApp` builds `ScheduleService` after the DAOs and attaches it as `app.schedules` (typed in `src/types/express.ts`). `v1_Router` mounts the router at `/schedules`. Add a Schedules section to `apps/server/AGENTS.md`.

## 3. Frontend

The Schedule section already exists in `src/sections.ts`, routed to `NotFound`. Its description becomes "Plan who drives and spots in endurance races."

### Routes

| Route                   | Page                           | File                             |
| ----------------------- | ------------------------------ | -------------------------------- |
| `/schedule`             | The list                       | `routes/schedule/list-page.tsx`  |
| `/schedule/join/:token` | Joins, then opens the schedule | `routes/schedule/join-page.tsx`  |
| `/schedule/:id`         | Setup                          | `routes/schedule/setup-page.tsx` |

### The list (P12–P16)

- A header with the count ("4 in use or planned · 2 completed"), the filter buttons (All, Live, Signup open, Final, Draft, Completed, each with its count) and "+ New schedule". The filter is kept in the URL as `?status=`.
- A row per schedule, as in `schedules.html`:
  - the name, and "event · N stints of M min";
  - "You own this" or "Owner: <name>";
  - the status badge;
  - the race date (local) and duration;
  - the roster chips in each member's colour;
  - where it stands: the first missing setting ("Stint length not set") if any, else "N of M positions open";
  - who last edited and when, relative ("44 min ago");
  - the actions.
- The main action is Manage for Draft, Signup open and Final, Open live for Live, View for Completed (P16). Copy shows only on schedules the caller owns.
- "+ New schedule" and Copy stay on the list. The new Draft appears at the top, with a notice that says what to do next and links to its setup page (P16).
- Below `md` the rows become stacked cards. The list must work by touch at 390 px (M6).

### Join (SU13)

1. On mount, the page writes the token to `sessionStorage` (`iengineer.schedule.join`) before any API call, because a 401 sends the browser to sign in (`services/api.ts`).
2. It calls `POST /join/:token`. On success it clears the key and replaces the URL with `/schedule/:id`.
3. On `not_found` it clears the key and says the link does not open a schedule. On `read_only` it clears the key and says the race has finished.
4. After sign-in the browser lands on the app root (`Docs/Specs/auth-redirects.md`). On load, `app.tsx` checks the key, and if it is set and the page is not already a join page, routes to `/schedule/join/<token>`. A sign-in the user abandons leaves the key in that tab, so the next load there resumes the join; the join page's success or error clears it.

### Setup (`schedule-setup.html`, cut to this sub-project)

- **Header:** "← Schedules", the name (an input for the owner, text otherwise), the status badge, and, for the owner, the Draft / Signup open / Final buttons. Below it, the status banner with its next-step button.
- **Setup panel:**
  - Event (text).
  - Start in local time (`datetime-local`, sent as UTC).
  - Duration in hours and minutes.
  - Stint length with steppers, and "N stints cover the race".
  - Planned lap time as `m:ss.s`.
  - Off-plan threshold, with "That is P% of a M min stint", updated as either value changes (A16).
  - Repair threshold, and the repair-alert switch.
- **Roster:** chips in each member's colour, with Remove for the owner. No "+ Add".
- **Share panel:** the full link (`location.origin + invitePath`) and Copy link.
- **Rules panel:** the three values with steppers ("Unlimited" / "None" when off), and "Spotter is not the driver: always on". Each rule shows its plain-language description (RL4). The checks arrive in sub-project 2.
- **Slot list:** each slot's number, start and end, in local time or as offsets. Sub-project 2 adds the driver and spotter columns.
- **History:** the latest changes, "who · what · when", with "Show more" paging through `/changes`.
- **Owner actions:** Copy, and Delete, which asks for confirmation in a dialog (`components/dialog.tsx`) before deleting (Z5).
- A field saves itself with a PATCH on change, steppers debounced 500 ms. A failed save shows the server's message beside the field and restores the saved value.
- A non-owner sees the same page with the setup fields read-only, following `can`. A Completed schedule is read-only for everyone.
- The setup page reflows to one column on a phone. It must be reachable and not break there (M7).

### Code

- `services/schedules.service.ts`: one function per route.
- `models/schedule-list.model.ts` and `models/schedule-setup.model.ts`: signals, with actions that return an `Outcome` and never throw, as in `overlay-list.model.ts`.
- `routes/schedule/schedule.utils.ts`: pure helpers (the list's "where it stands", duration and lap-time formatting and parsing, the threshold percentage).
- Add a Schedules section to `apps/frontend/AGENTS.md`.

## 4. Testing

### Server (Mocha, every `it` tagged with its `TestTypes` value)

- **Unit:**
  - `slotsOf`: an exact division, a remainder slot, stint longer than duration (one slot), either input null.
  - `can`: every action for an owner, a member and a stranger, in each status.
  - The colour picker: first free, all taken, ties.
  - `ScheduleSettingsPatch`: each range's edges, null clears, unknown fields refused.
  - The list ordering.
- **Orchestration** (`ScheduleService`, the DAO stubbed): each error code; a PATCH of three fields writes three entries; an unchanged field writes none; copy's field list and roster; join twice is one membership; the owner cannot be removed.
- **DAO** (the Prisma collection stubbed, with a `// Contract:` comment).
- **Integration** (`DATABASE_TEST_URL`): two concurrent joins get different colours; a write and its log entries commit or roll back together; deleting a schedule removes its members and changes.

### Frontend (Vitest)

- `schedule.utils.ts`: every helper.
- The list model and page: filters and their counts, `?status=` in the URL, Copy shown only to the owner, the notice after New and Copy.
- The setup model: a save that fails restores the value; the debounce; read-only for a non-owner.
- The join page: the token is saved before the call, cleared on success and on each error, and resumed from `app.tsx`.

## 5. Rollout

Four PRs, stacked onto `feat/endurance-schedule`, each passing the gates:

1. **Schema:** the contract, the migration package and its ref, `packages/types/src/schedules.ts` with `slotsOf` and its tests.
2. **Server:** the DAO, `can`, `ScheduleService`, the errors, the routes, their tests, and the `apps/server/AGENTS.md` section.
3. **Frontend list and join:** the section description, `/schedule`, `/schedule/join/:token`, the service, the list model, the resume in `app.tsx`.
4. **Frontend setup:** `/schedule/:id`, its model, the `apps/frontend/AGENTS.md` section, and this spec's status updated to implemented.

## Results

- **Schema:** migration `20261219T0121_schedules`. The FK relations reuse the primary key and the log's `(schedule_id, id)` index instead of adding their own.
- **Server:**
  - `ScheduleService` on `app.schedules`, `SchedulesDao`, `src/utils/schedule-access.utils.ts`, `src/handlers/schedules.ts`;
  - 82 new tests: unit, orchestration, DAO and router;
  - `test/integration/schedules.test.ts`, which is written but has not run yet, because it needs a disposable `*_test` database.
- **Frontend:**
  - `/schedule` (`list-page.tsx`), `/schedule/join/:token` (`join-page.tsx`, `join-resume.ts`) and `/schedule/:id` (`setup-page.tsx`, `setup-fields.tsx`);
  - `ScheduleList` and `ScheduleSetup` models;
  - Vitest tests for the service, the helpers, both models and the three pages.

## Deviations

- **Locking.** Rows are locked with Prisma's `forUpdate()`; join locks the schedule it finds by token. The permission check runs again on the locked row inside the transaction, and the settings diff compares against that row.
- **`updated_at`** is set on every write by hand, because Prisma does not maintain it here.
- **Validation limits.** `packages/types` has no zod, so it exports plain limits (`SCHEDULE_LIMITS`). The server builds its zod schema from them, and the setup page's steppers use the same numbers.
- **The change log's index** is `(schedule_id, id)`. PostgreSQL scans it backwards for newest-first.
- **Removing someone who is not a member** answers `not_found`.
- **The list's new Draft.** A new or copied Draft is shown first while its notice is up (P16), wherever its status would sort it. The server's order (P15) applies once the notice is dismissed or the page reloads.
- **Steppers.** Each stepper is a number field between − and +. A typed value commits when the field is left.
- **Units.** Duration, rest, and the repair threshold are shown in hours or minutes and stored in minutes or seconds.
- **Join errors** that are not `not_found` show the server's message. A 401 keeps the token for the resume after sign-in.
- **The pages' header moved to the sub-header** (`Docs/Specs/schedule-sub-header.md`). The setup page's "← Schedules", name, status tag and status buttons, and the owner's Copy and Delete panel, are now in `ScheduleLayout`'s sub-header, with the name edited in the Setup panel. The list's title, count, filters and "+ New schedule" moved there too.
- **Share sits under Setup.** The Share panel is in the left column between Setup and Roster, rather than after Roster (§3, Setup), so the join link comes right after the setup and, on a phone, before the signup list.
- **Setup and rules are a summary and a drawer** (`Docs/Specs/schedule-setup-drawer.md`). The Setup panel summarises the setup and states each rule as a sentence with its value, and the Rules panel is gone. Edit opens a drawer with the fields and rule steppers, edited as a draft and saved with one `PATCH` of the changed fields; fields no longer save as you go (§3). A shorter race asks before clearing names at Save.
- **The Roster panel is the Team panel's drawer** (`Docs/Specs/schedule-team-panel.md`). §3's Roster panel is gone; the members are listed in the Team panel (right column), and the owner removes a member from its drawer, after the same confirmation.
