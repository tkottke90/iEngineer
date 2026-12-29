# Design: schedule undo, restore and live updates

**Status:** implemented 2026-12-19 in four PRs stacked on `feat/schedule-undo-spec` (on #29). Results and deviations at the end.
**Scope:** `packages/types` (group types), `apps/server` (a migration, change groups, undo and restore, the `schedule` WebSocket room), `apps/frontend` (the socket's channel parameters, live updates on the schedule page, the history panel, the overwritten-change notice).
**Requirements:** `Docs/Product/endurance-schedule-requirements.md`: S1–S5, M2, the undo rows of Z4, and M6 for undo.
**Plan:** sub-project 2b of `Docs/plans/endurance-schedule-plan.md`.
**Builds on:** `Docs/Specs/schedule-core.md` (the change log, the locked writes, `can`) and `Docs/Specs/schedule-signup.md` (positions, members' own settings, the clears).

## Intent

Every write to a schedule is one **change group** in the log. Any group can be undone on its own, by whoever is allowed to, as long as nothing later has touched what it changed. Any member can put the signup back to how it was at an earlier point. When someone else's save replaces yours, you are told, and you can undo it. Every change reaches everyone with the schedule open without a reload.

## Non-goals

- Restoring setup, rules or status to an earlier point. The owner puts those back one undo at a time.
- Undoing a join, a removal, a creation or a copy. A removed driver rejoins with the link.
- Completed turns (S4). Nothing is driven before sub-project 4, which fills in the check described in §1.
- Pins and manual corrections (sub-projects 4 and 5). They join the plan scope when they exist.

## Decisions

| Question                                                    | Decision                                                                                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Undoing a change when a later change touched the same thing | Refused. The refusal names the later change ("Ben changed slot 7's driver after this. Undo that first."). An undo never wipes out a later edit. |
| What restore covers                                         | Positions only. Any member may restore; setup, rules and status are undone one group at a time by the owner.                                    |
| How the overwritten user finds out (S5)                     | A live notice with Undo while the page is open, and an "Overwritten by" tag on their group in the history.                                      |
| How changes reach viewers (M2)                              | A `schedule:changed` signal to a per-schedule room; the page fetches again. The push carries no data.                                           |
| The unit of undo                                            | A change group: everything one write logged. A PATCH of three fields is one group (the page sends one field per PATCH).                         |
| Redo                                                        | Undoing an undo, under the same rules.                                                                                                          |

## 1. Data model

### `schedule_change_groups` (new)

One row per write, however many entries it logs.

| Column        | Type                             | Meaning                                                                                                 |
| ------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `id`          | bigserial PK                     |                                                                                                         |
| `schedule_id` | int, FK `schedules` cascade      | Index `(schedule_id, id)`, scanned backwards for newest first.                                          |
| `user_id`     | int, null, FK `users` set null   | Who made it.                                                                                            |
| `at`          | timestamptz, not null            | Default now.                                                                                            |
| `scope`       | text, not null                   | Check `setup`, `plan`, `member`. The widest of its entries: `setup` if any, else `member`, else `plan`. |
| `action`      | text, not null                   | Check `edit`, `undo`, `restore`. Default `edit`.                                                        |
| `reverts`     | bigint, null, FK groups set null | An undo: the group it reverts.                                                                          |
| `restore_to`  | bigint, null, FK groups set null | A restore: the group whose moment it went back to.                                                      |
| `undone_by`   | bigint, null, FK groups set null | Set when an undo reverts this group.                                                                    |

### `schedule_changes`

- Gains `group_id` (bigint, not null, FK `schedule_change_groups` cascade, indexed).
- Loses `undone_by`, which was never used: undo state belongs to the group.
- Its `user_id` and `at` stay, equal to the group's.

### Migration

1. Planned: the new table, `group_id` as nullable, the index.
2. Hand-written: one group per existing entry (`edit`, the entry's user, time and scope), and `group_id` set to it.
3. Planned: `group_id` not null, and `undone_by` dropped.

### What a group is

- `ScheduleWriter.log` writes one group and its entries, so one write is one group:
  - a position tap;
  - a `PATCH /me`;
  - a settings PATCH, with the names its shrink cleared;
  - a status change;
  - a join, a removal (with its clears), a creation, a copy.
- Later sub-projects keep the rule: an applied candidate (3) or suggestion (5) is one group.
- A group with a `created`, `copied`, `member_joined` or `member_removed` entry cannot be undone.

### Undo

An undo of group G, by user U, is refused when any of these is true. They are checked in this order, inside the locked write:

1. The schedule is Completed (`read_only`).
2. G cannot be undone by its kinds (`invalid`).
3. G is already undone (`conflict`).
4. U may not undo G's scope (`forbidden`):
   - `plan`: any member;
   - `setup`: the owner;
   - `member`: only the member who made it.
5. A later group touched one of G's targets (`conflict`). The latest entry on every target in G must be G's own.
6. A slot in G has already been driven (`conflict`). This is always false until sub-project 4.
7. Writing the old values back breaks a rule of the normal write (`invalid`). For example, a status cannot go back once the schedule is Live.

Otherwise the undo writes each entry's `before` back, in reverse entry order, through the same code as a normal write:

- a position goes through `setPosition`;
- a setting goes through the settings update. When G was a shrink, its clears are in G and come back with it. When the old value leaves fewer slots (undoing a longer race), the names on the slots it removes are cleared and logged in the undo group, so a redo brings them back;
- `/me` parts go through the member update.

The undo is one group: `action: undo`, `reverts: G`, and an entry per target with before and after swapped. G gets `undone_by`. Undoing that undo group is redo.

### Restore

`restore(to: group T)` puts each position back to its value right after T:

- For each position target, take the first `position` entry after T on that target. Its `before` is the value at T. Targets with no later entry keep their current value.
- Positions on slots that no longer exist are skipped. A name no longer on the roster becomes open.
- Positions on slots already driven are skipped (sub-project 4).
- It writes one group, `action: restore`, `restore_to: T`, scope `plan`, with one entry per position that changes. A restore that changes nothing writes nothing.
- Any member may restore, unless the schedule is Completed.

### Overwritten (S5)

Group H **overwrote** group G when:

- one of H's entries changes a target whose previous entry was G's;
- and H's user is not G's user.

Undos and restores count. `overwrote` is worked out on read (§2), never stored.

## 2. Server

### Routes

Added to `/api/v1/schedules`:

| Route               | Body                                                          | Answer                                                                  |
| ------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `POST /:id/undo`    | `{ groupId: string }`                                         | `ScheduleDetail`                                                        |
| `POST /:id/restore` | `{ to: string }`                                              | `ScheduleDetail`                                                        |
| `GET /:id/changes`  | `?before=`, `?after=` (group ids), `limit` 1–100 (default 50) | `{ groups: ScheduleChangeGroup[], next: string \| null }`, newest first |

- Group ids are bigints, sent as strings like change ids.
- `before` pages back, and `next` is the next page's `before`.
- `after` answers the groups newer than it, newest first, for the live fetch. With more than `limit` of them it answers the newest `limit` and `next` is set; the page then drops its history and keeps that newest page, as on a first load.

### `ScheduleChangeGroup`

```ts
interface ScheduleChangeGroup {
  id: string;
  at: string;
  by: string | null;
  byUserId: number | null;
  scope: ScheduleChangeScope;
  action: 'edit' | 'undo' | 'restore';
  reverts: string | null;
  restoreTo: string | null;
  undoneBy: { groupId: string; by: string | null } | null;
  entries: ScheduleChange[]; // kind, target, before, after
  /** Whether the caller may undo it now, and why not. */
  undo: { ok: true } | { ok: false; reason: string };
  /** Groups by other people whose values this one replaced (S5). */
  overwrote: { groupId: string; userId: number | null }[];
  /** The groups by other people that replaced this one's values (S5). */
  overwrittenBy: { groupId: string; by: string | null }[];
}
```

- `ScheduleChange` keeps its fields but loses its own `id`, `at` and `by`, which are the group's.
- `undo`, `overwrote` and `overwrittenBy` need every entry on the page's targets: the DAO reads them in one query (`target in …`, the schedule's).
- The rules are pure functions in `src/utils/schedule-undo.utils.ts`:
  - `undoCheck(group, entriesOnTargets, actor, status)`;
  - `restorePositions(current, laterEntries, slots, roster)`;
  - `overwrites(entries)`.

  The service uses the same functions inside the locked write.

### `ScheduleDetail`

Gains `lastGroupId: string`, so the page knows how up to date it is.

### Errors

- A new `ScheduleError` code, `conflict` (409): an undo blocked by a later change, an undo of a group already undone, or a driven slot (sub-project 4). Its message names the blocking change, built the same way as `undo.reason`.
- `invalid` covers a group that cannot be undone, a restore point or group id that is not in this schedule, and an undo whose old values a normal write would refuse.

### The live room (M2)

| Event                  | Direction | Details               | Notes                                                                                                                                                     |
| ---------------------- | --------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schedule:subscribe`   | in        | `{ id }`              | Signed in and a member; otherwise `system:error:unauthorized` or `system:error:not_found`. Joins the room `schedule:<id>`; replies `{ id, lastGroupId }`. |
| `schedule:unsubscribe` | in        | `{ id }`              | Leaves the room.                                                                                                                                          |
| `schedule:changed`     | out       | `{ id, lastGroupId }` | After a write commits. At most one per 250 ms per schedule, the last always sent.                                                                         |

- **Which writes push:** every write, including a delete (whose viewers' next fetch answers 404).
- **The push carries no data.** Everything a viewer sees comes from the access-checked GET routes. A removed member or a stranger learns nothing from a push, and their next fetch answers 404.
- **Wiring:** `ScheduleService` takes an `onChanged(id, lastGroupId)` callback, called after the DAO's transaction resolves and never after a failed write. `setupSchedules` wires it to a coalescing publisher on `app.channels`, so the service knows nothing of sockets.
- **Code:** the events are a router in `src/events/` (`createScheduleEvents(app)`), registered in `src/events/index.ts`.

## 3. Frontend

### Socket

- `SocketClient.subscribe(channel, listener, onRefused?, params?)`: with `params`, the client sends `<channel>:subscribe` with `params` as details, and sends them again after a reconnect.
- Listeners are kept per channel and params. A push or reply goes only to listeners whose params match its `details` (`id` here).
- Leaving sends `<channel>:unsubscribe` with the same params.
- `services/schedule-live.service.ts` (as `explore-live.service.ts`) turns pushes into `{ kind: 'changed', lastGroupId }`, and replies into `{ kind: 'joined', lastGroupId }`.

### Live updates in `ScheduleSetup`

- `watch()` subscribes, and returns the stop; the page calls it in an effect.
- It fetches again when:
  - a `changed` signal is past its `lastGroupId`;
  - once on `joined` (a first join or a rejoin after a reconnect);
  - once when a hidden tab is shown.
- It fetches the detail and the groups `after` its newest group. One fetch runs at a time, and a signal during one queues exactly one more.
- The caller's unanswered position taps stay laid over the fetched positions, as in 2a. A field keeps its draft unless its own saved value changed (the field keys already do this).

### History panel (`history-panel.tsx`)

One line per group, newest first:

| Group                     | Line                                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| One entry                 | as today: "Tom set the stint length to 55 min", "Ben changed the driver on slot 7 from Tom to Eric" (or "set … to Eric", "cleared … (was Tom)") |
| A setting with clears     | "Tom set the duration to 4 h, clearing 3 names"                                                                                                 |
| Several entries otherwise | the first, then "and N more", expandable                                                                                                        |
| Undo                      | "Ben undid Tom's change: slot 7's driver"                                                                                                       |
| Restore                   | "Tom put the signup back to 14:02 (5 positions)"                                                                                                |

- **Tags:**
  - "Undone by Ben";
  - "Overwritten by Ben", on the caller's own groups only (S5).
- **Undo:**
  - on every group that can ever be undone;
  - disabled, with `undo.reason` under it, when the server says no;
  - it never asks first, because an undo can be undone;
  - a refusal shows the server's message.
- **Restore to here:**
  - on every group, for a member, until the schedule is Completed;
  - asks first: "Put every driver and spotter position back to how it was after this change? You can undo this."
- Show more pages back with `before`.

### The overwritten notice (S5)

- **When:** after a fetch, each new group by someone else (`byUserId` not the caller) whose `overwrote` includes a group by the caller raises a notice.
- **What it says:** "Ben replaced your change: slot 7's driver", with **Undo** (it undoes Ben's group) and **Dismiss**.
- **Where:** notices stack at the top of the page, newest first, five at most.
- **An Undo the server refuses** turns the notice into the reason.
- **Not:**
  - a change the caller made in another tab, which is theirs;
  - anything that happened before the page loaded. Those show as tags in the history.
- 2a's "You replaced Ben" notice stays.

### Phone (M6)

Undo is a race-day action. Below `md`, Undo and the notice buttons are at least 40 px tall, and notices take the full width.

### Code

- The model gains `watch`, `undo(groupId)`, `restore(groupId)`, `notices` and `dismissNotice`. `changes` becomes `groups`.
- `services/schedules.service.ts` gains `undoScheduleChange` and `restoreSchedulePositions`, and `listScheduleChanges` takes `after`.
- `schedule.utils.ts` gains the group sentences.

## 4. Testing

### Unit (pure rules)

- `undoCheck`:
  - each refusal, in order;
  - a clash naming the later change;
  - already undone;
  - each scope's permission (plan any member, setup owner, member only its maker);
  - redo of an undo.
- `restorePositions`:
  - the value right after the point;
  - untouched targets kept;
  - missing slots skipped;
  - former members opened;
  - nothing to change.
- `overwrites`: someone else's later change, your own later change (not counted), an undo and a restore by someone else (counted).
- Group scope.

### Server orchestration (`ScheduleService`, the DAO stubbed)

- Undoing a shrink brings the cleared names back, in one group.
- Undoing a status change is refused once Live.
- Undo and restore permissions, and Completed.
- `onChanged` is called after a commit and not after a failed write.
- The history pages by `before` and by `after`, with `undo`, `overwrote` and `overwrittenBy` worked out for the caller.

### DAO, router and events

- **DAO:** groups written with their entries, and the reads by target.
- **Router:** the two routes and the `after` query.
- **Events:** a member subscribes and gets the reply, a stranger is refused, a push goes only to its schedule's room, and pushes are merged within 250 ms.

### Integration (`DATABASE_TEST_URL`)

- The migration gives existing entries a group each.
- An undo racing an edit on the same target: one wins and the other is refused cleanly.
- An undo commits its entries and the original's `undone_by` together.

### Frontend (Vitest)

- **Socket:** params sent and re-sent after a reconnect, routing by `id`, two schedules' listeners kept apart.
- **Model:**
  - a signal fetches;
  - a signal mid-fetch queues exactly one more;
  - pending taps survive a fetch;
  - the notice for someone else's overwrite, but not your own;
  - Undo from the notice.
- **History panel:** each group sentence, a disabled Undo with its reason, the restore confirmation, the tags.

## 5. Rollout

Four PRs, stacked on `feat/schedule-signup-spec` (#29), each passing the gates:

1. **Schema and groups:**
   - the migration (the groups table, `group_id`, the backfill, dropping `undone_by`);
   - `log` writing one group per write;
   - the group types;
   - the history route and the page's history panel reading groups, with Undo not yet offered.
2. **Undo and restore on the server:** the pure rules, the two routes, `undo` / `overwrote` / `overwrittenBy` on the history, the `conflict` code, and the `apps/server/AGENTS.md` notes.
3. **Live room:** on the server, the `schedule:*` events and `onChanged`; on the frontend, the socket's params, the live service and the model's fetch on a signal.
4. **Frontend undo:**
   - the history panel by groups, Undo and Restore, the S5 notices;
   - the `apps/frontend/AGENTS.md` notes;
   - this spec's status updated to implemented.

## Results

- **Schema:** migrations `20261219T1528_schedule_change_groups` (the groups table, `group_id` nullable) and `20261219T1528_schedule_change_groups_required` (the backfill, `group_id` required, `undone_by` dropped).
- **Server:**
  - `ScheduleWriter.log` writes one group per write;
  - `ScheduleService.undo` and `restore`, and the history's `undo`, `overwrote` and `overwrittenBy` for the caller;
  - the pure rules in `src/utils/schedule-undo.utils.ts`;
  - the `conflict` error code;
  - `src/events/schedule.ts`, and `createSchedulePublisher` wired in `setupSchedules`.
- **Frontend:**
  - socket channel params;
  - `services/schedule-live.service.ts`;
  - `ScheduleSetup.watch`, `refresh`, `undo`, `restore` and the notices;
  - `history-panel.tsx` and `notices.tsx`.
- **Tests:** the rules, the service (undo, restore, history facts, `onChanged`), the DAO, the router, the events and the publisher; on the frontend, the socket params, the live service, the model's refresh and notices, and the history panel. The new integration cases (undo with its group and `undone_by`, an undo racing an edit) are written but have not run: they need a disposable `*_test` database.

## Deviations

- **Two migration packages, not three.** The backfill is the first step of the second package, before `group_id` becomes required. A backfilled group takes its entry's id, so the two match without a lookup; the sequence is then moved past them. The integration suite migrates an empty database, so the backfill was checked by applying it to the dev database.
- **No separate `joined` signal.** The subscribe reply carries `lastGroupId` like a push, and the page fetches only when it differs from its own, so a rejoin after a reconnect fetches only if something was missed.
- **A deletion** is pushed with `lastGroupId: null`; the page's fetch then answers 404 and it shows the error.
- **Undo applies settings first**, then the status, the positions and members' own settings, rather than strictly in reverse entry order. A race grown back then has its slots before the names on them return.
- **Subscribing** answers `system:error:not_found` only for `not_found`; an outage is left to the router's error.
- **The undo reason** is shown under a disabled Undo, but not on a group already tagged "Undone by".
- **History pages are merged by group id.** Loads of the history can overlap: a position tap reloads the newest page when it is answered, and the tap's own `schedule:changed` (its answer carries no `lastGroupId`) starts a refresh that asks for groups after the newest it had. If the reload lands first, the refresh prepended a group already shown, and the list held it twice. "Show more" can likewise land while a refresh restarts the list. The refresh's newer groups and "Show more"'s older page now go through `mergeGroups(current, incoming)`: one entry per group id, the incoming copy kept (its `overwrittenBy` and undo state are the fresher), newest first by numeric id. A full reload (after a write, or when more than a page is newer) still replaces the list.
- **The History panel shows the newest 3** (`Docs/Specs/schedule-history-drawer.md`). §3's panel listed every group with Show more and Restore to here. The panel now shows the newest 3 groups with their tags and Undo, and "All history" opens a drawer with every group, Restore to here and Show more.
