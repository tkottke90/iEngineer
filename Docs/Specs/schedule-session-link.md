# Design: linking a schedule to its session (sub-project 4a)

**Status:** implemented 2026-12-20 as four stacked PRs (`feat/schedule-link-1-server` … `-4-race-control`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` L1–L7, AS3–AS5, T11.
**Builds on:** `Docs/Specs/schedule-core.md` (status, the permission check), `Docs/Specs/schedule-undo-live.md` (change groups, the schedule's live room), `Docs/Specs/session-bindings.md` (`user_sessions`), `Docs/Specs/concurrent-sessions.md` and `Docs/Specs/live-views.md` (the live scope), `Docs/Specs/contracts/browser-feed.md`.
**Scope:** `packages/types`, `apps/server` (the live server; `apps/hub-server` gets none of it), `apps/frontend`.

## Intent

A schedule is a plan until it is tied to the race it plans. This sub-project ties it: the owner links the schedule to an iRacing session, now or ahead of race day; the server finds the team's car in it; members can see that session as if it were their own; and the owner takes the schedule Live and, at the end, ends the race. Several teams' schedules can be Live at once, and race control lets a member on more than one choose. What actually happened in the race (stints, pit stops, repairs) is sub-project 4b; manual corrections are 4c.

## Decisions

| Question                                    | Decision                                                                                                                                                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What a link points at                       | The iRacing **subsession** (a session key's base), so practice, qualifying and the race share one link. Actuals (4b) use the session whose type is Race.                                                                                           |
| Linking before the session exists (L1)      | The owner picks one of their live sessions now, or arms the link to bind to the first session their client opens on race day: a session starting between 6 hours before the schedule's start and the end of the race.                              |
| How a member's client contributes (T11)     | Telemetry routing is unchanged. The schedule takes its actuals only from its own car, only while it is linked and not Completed; members' clients feeding that car is what contributing means. Two teams using iEngineer in one race keep working. |
| Where the link is stored                    | Columns on `schedules`: one link a schedule, never replaced (L4).                                                                                                                                                                                  |
| How members get access to the session (AS4) | `user_sessions` rows with a new source, `schedule`, kept in step with the link and the roster, plus the live membership hash.                                                                                                                      |
| Choosing between live schedules (L7)        | A picker in race control's sub-header when a member has two or more; the socket's scope follows the pick.                                                                                                                                          |

## 1. Linking and the lifecycle

### States

| `link_state` | Means                                             | `session_base` | `car_idx`                  |
| ------------ | ------------------------------------------------- | -------------- | -------------------------- |
| `none`       | Not linked.                                       | null           | null                       |
| `armed`      | Waiting for the owner's next session on race day. | null           | null                       |
| `linked`     | Bound to a subsession.                            | the subsession | the team's car, once found |

### Link (L1, L3, AS3)

The owner only, while the schedule is Draft, Signup open or Final, and only from `none` (L4: a link is never replaced; unlink first).

- **Pick a live session:** the choices are the owner's live sessions (the sessions the owner is bound to that are live now, `SessionMembership`), each with its track, session type and how long ago it started. Picking binds at once to its base. AS3 holds because these are sessions the owner may see.
- **The next session on race day:** arms the link. It needs the schedule's start time and duration; without them it is refused (`invalid`, "Set the start time and duration first"). The binder (§2) binds the first session the **owner's** client opens whose start falls in the window `[startsAt − 6 h, startsAt + durationMin)`. A session outside the window, or another member's, leaves it armed. Changing the start time or duration while armed moves the window.
- **Cancel** an armed link returns it to `none`.

### Unlink (L3)

The owner only, from `armed` or `linked`, not while Live or Completed. It asks first ("Members lose access to the session's data through this schedule."). It removes the `schedule` access rows (§2). Linking again afterwards is allowed; it is a new link.

### The team's car (L2)

There is no team id on the wire, so the car is found from who is in it. When a link binds, and again on each occupancy or drivers change in a session of that base while the car is unknown, the server picks:

1. the car in which the most schedule members' iRacing accounts (`users.iracing_id`) appear as drivers (`car_occupancy.driver_id`, or the session YAML's drivers), ties going to the car the owner appears in, then the lower `car_idx`;
2. else the car of the owner's client (`player_car_idx`).

Once found it is kept for the life of the link. The panel shows "Car #12 · Team Name" from `session_cars`, or "Looking for your car…".

### Go Live (L5)

The owner only, from Draft, Signup open or Final, and only when `linked`. It sets the status to Live. Live schedules appear in race control (§3) and, later, the live Schedule view (6).

### End race (L6)

The owner only, while Live. The request carries the name the owner typed, which must equal the schedule's name (`invalid` otherwise). It sets the status to Completed (P17). The dialog (§3) says what freezes and warns when the session is still running. Members keep their access to the session afterwards: AS4 ends it only on unlink or delete, and a Completed schedule cannot be unlinked.

### History

Each link change is one change group in the `setup` scope, kind `link`, target `session`, with the state before and after (`{ state, sessionBase }`). The binder's automatic bind and car-finding are logged as the owner's (the link is theirs), so the history reads "Tom linked the session (Daytona 24h, Race)". A `link` group cannot be undone, like a join: the link changes only through its routes. Go Live and End race are `status` changes as today; End race cannot be undone (L6), and Go Live is undone only by the owner, while still Live.

## 2. Server (`apps/server`)

### Data (one migration)

- `schedules` gains:
  - `link_state text not null default 'none'`, checked to `none`, `armed`, `linked`;
  - `session_base text` (the subsession id, as session keys spell it);
  - `car_idx int`;
  - `linked_at timestamptz`;
  - an index on `session_base` where it is not null, for the binder.
- `user_sessions.source`'s check gains `schedule` (`UserSessionRecord['source']` widens to match).

### Contract (`packages/types/src/schedules.ts`)

```ts
export type ScheduleLinkState = 'none' | 'armed' | 'linked';

export interface ScheduleLink {
  state: ScheduleLinkState;
  /** The subsession, once linked. */
  sessionBase: string | null;
  carIdx: number | null;
  /** From `session_cars` once the car is found. */
  car: { number: string | null; team: string | null } | null;
  /** The newest session of the base: its track, type and whether it is live now. */
  session: { key: string; track: string | null; type: string | null; running: boolean } | null;
  /** When armed, the window the next session must start in. */
  window: { from: string; to: string } | null;
}
```

- `ScheduleDetail` gains `link: ScheduleLink`.
- `ScheduleCan` gains `link` (link, cancel, unlink), `goLive`, `endRace`.
- `ScheduleChangeKind` gains `'link'`.
- `ScheduleLinkChoice` for the picker: `{ sessionBase, key, track, type, startedAt }`.

### Permissions (`schedule-access.utils.ts`)

| Action    | Who       | When                                                           |
| --------- | --------- | -------------------------------------------------------------- |
| `link`    | the owner | Draft, Signup open, Final                                      |
| `goLive`  | the owner | Draft, Signup open, Final, and linked (checked in the service) |
| `endRace` | the owner | Live                                                           |

Live and Completed stay out of the hand-set statuses (`HAND_SET_STATUSES`): Go Live and End race are the only ways in.

### Routes (`/api/v1/schedules/:id`)

| Route                | Body                                  | Does                                             |
| -------------------- | ------------------------------------- | ------------------------------------------------ |
| `GET /link/sessions` |                                       | The owner's live sessions to pick from.          |
| `PUT /link`          | `{ sessionBase }` or `{ next: true }` | Binds now, or arms. From `none` only.            |
| `DELETE /link`       |                                       | Cancels an armed link or unlinks.                |
| `POST /go-live`      |                                       | Draft, Signup open or Final → Live, when linked. |
| `POST /end-race`     | `{ name }`                            | Live → Completed when `name` matches.            |

Each answers the `ScheduleDetail`. Errors as today: `forbidden`, `read_only`, `invalid` (no window, wrong name, not linked), `conflict` (already linked).

### The binder (`src/entities/schedules/schedule-links.ts`)

`ScheduleLinks` runs beside the session pipeline, built in the app's start-up with the registry, `SessionMembership` and `ScheduleService`.

- **Arming and binding:** on `SessionRegistry.onOpened` and on a client's session event, if the client belongs to the owner of an armed schedule and the session starts in its window, it binds that schedule to the session's base through `ScheduleService` (under the row lock, logged).
- **Finding the car:** while a linked schedule's car is unknown, it applies §1's rule on `SessionMembership.onOccupancy` and drivers changes for sessions of that base, and stores the car the same way.
- **Access (AS4):** when a link binds, a member joins, or a new session of the base opens, it writes `user_sessions` rows `(member, session key, 'schedule', car_idx)` for every member and every session key of the base, and joins them to the live hash (`SessionMembership.join`) when the session is live. On unlink, member removal and delete it deletes that schedule's `schedule` rows, and removes a user from the live hash only when no other binding remains (the check `hasClientIn` makes for clients).
- **Pushes:** each change pushes `schedule:changed` to the schedule's live room, so open pages refresh.
- **Restart:** `user_sessions` rows persist; armed links and linked bases are read back from `schedules` on start-up.

### Contribution (T11)

Routing is unchanged. 4b builds the schedule's actuals from its own car only, while linked and not Completed.

## 3. Frontend (`apps/frontend`)

### Session panel (`routes/schedule/session-panel.tsx`)

In the left column under Setup, for everyone.

- **Not linked:** "Not linked to a session." The owner gets **Link**, which opens a drawer:
  - the owner's live sessions (track, type, started "12 min ago"), each with **Link**;
  - **Link to the next session I join on race day**, or why not ("Set the start time and duration first").
- **Armed:** "Waiting for your next session between Sat 08:00 and Sun 14:00." The owner gets **Cancel**.
- **Linked:** the track and session type, "Running" or "Not running", and "Car #12 · Team Name" or "Looking for your car…". The owner gets **Unlink**, which asks first, hidden while Live or Completed.

### Lifecycle

- **Go Live** joins the owner's status buttons in the sub-header once linked. The status banner's next step reads "Link a session" before a link and "Go Live" after.
- **End race** replaces the status buttons while Live. Its `ConfirmDialog`:
  - "The plan, the assignments and the record of actuals freeze. Nothing can be corrected afterwards.";
  - when the session is still running, "The session is still running.";
  - a field "Type Daytona 24 to confirm"; End race is enabled only on an exact match.
- The panel and buttons follow `ScheduleDetail.link`, which the live room keeps current.

### Race control: several live schedules (L7)

`browser-feed.md`'s live scope gains, additively:

- `live:scope` → `{ scope, schedules: { id, name }[], scheduleId: number | null }`: the Live schedules the user has joined, and the one this socket shows.
- `live:schedule` (client → server) `{ scheduleId }`: shows that schedule. The server checks the user is a member and the schedule is Live and linked, then scopes the socket to its Race session (else the newest session of its base) and its car. A refusal is `system:error:forbidden` or `invalid-message`.
- Without a pick, a user with exactly one Live schedule is scoped to it; otherwise the scope is the oldest bound live session, as today.

Race control's sub-header shows a select of `schedules` when there are two or more; with one it opens straight in and shows no picker. `live-views.md` and `concurrent-sessions.md` record that a user's view is "the schedule picked, else their only live schedule, else the oldest bound session".

## 4. Testing

- **Server (Mocha):**
  - permissions for `link`, `goLive`, `endRace` by role and status;
  - the routes: link now, arm (refused without a window), cancel, unlink (refused while Live), Go Live refused unless linked, End race refused on a wrong name;
  - the binder with the registry and membership stubbed: binds an armed link for the owner's session in the window, ignores another member's and one outside the window, moves with the start time;
  - the car rule: most members, the owner's tie, the owner's client fallback;
  - access rows written on bind, join and a new session of the base, and removed on unlink, removal and delete, keeping the live hash for a user with another binding;
  - the live scope: picks a schedule, refuses a non-member's or a non-Live one, opens the only live schedule without a pick;
  - DAO and integration cases (`DATABASE_TEST_URL`).
- **Frontend (Vitest):** the Session panel in each state and for a member; the link drawer; Go Live; End race's typed confirmation and the running warning; race control's picker shown only with two or more schedules and sending `live:schedule`.

## 5. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-link-1-server`: this spec, the migration, contract, permissions and the link, Go Live and End race routes.
2. `feat/schedule-link-2-binder`: `ScheduleLinks` (arming, the car, access rows and the live hash), `session-bindings.md`.
3. `feat/schedule-link-3-page`: the Session panel, Go Live and End race.
4. `feat/schedule-link-4-race-control`: the live scope's schedules and pick, the picker, `browser-feed.md`, `live-views.md`, `concurrent-sessions.md`.

`Docs/plans/endurance-schedule-plan.md` splits row 4 into 4a (this spec), 4b (actuals) and 4c (corrections).

## Results

- `packages/types`: `ScheduleLink`, `ScheduleLinkChoice`, `ScheduleLinkRequest`, the `link`, `goLive` and `endRace` permissions, the `link` change kind; `LiveScheduleChoice` and `LiveScopeMessage` (`dashboard.ts`).
- `apps/server`: the migration `20261220T1550_schedule_link`; `link`, `unlink`, `goLive`, `endRace`, `bindLink`, `setLinkCar`, `linkSessions` and `liveSchedulesOf` on `ScheduleService`, with their routes; `ScheduleLinks` (the binder) and its wiring; `SessionMembership.joinSchedule`, `release`, `liveKeysOf`; `UserSessionsDao.syncSchedule`; the live scope's schedules and `live:schedule`.
- `apps/frontend`: `SessionPanel`, the link drawer and `EndRaceDialog`; Go Live and End race on the schedule page; the socket's `liveSchedules`, `liveScheduleId` and `pickSchedule`; race control's `SchedulePicker`.
- Tests for each; the integration cases (the lifecycle, and the access sync) need `DATABASE_TEST_URL`.

## Deviations

- **No migration for the `link` kind** (PR 1): `schedule_changes.kind` has no check constraint, so `link` is a TypeScript change only (`ScheduleChangeKind`, the history sentence, `NEVER_UNDONE`). The migration (`20261220T1550_schedule_link`, by hand: the planner cannot alter a check) adds the link columns and widens `user_sessions_source_check`.
- **The binder's car is stored unlogged** (PR 1): `setLinkCar` is not a change group, since the car is found, not chosen; `bindLink` is logged as the owner's. `ScheduleService` takes the owner's live sessions as a constructor dependency (`liveSessionsOf`), which the binder's wiring supplies (PR 2).
- **Binding hooks the session transition** (PR 2): `SessionRegistry.onTransition` (`started`), not `onOpened`, at which a context has no key and no clients yet. A session's start time is the transition's (`Date.now()`), which is what `session_start` records.
- **The car comes from the drivers list** (PR 2): `teamCarOf` counts members' iRacing accounts per car in the field client's drivers (`SessionEvent.drivers[].user_id`) on each `session_event`, falling back to the owner's client's car. Occupancy history is not queried.
- **Access is re-synced per subsession** (PR 2): `ScheduleLinks` works out the wanted `schedule` bindings for every schedule linked to a subsession and writes the difference in one transaction (`UserSessionsDao.syncSchedule`), for sessions already recorded; the live hash gets `SessionMembership.joinSchedule` and loses a user only through `release`, which keeps anyone a client or their driving still binds.
- **The binder follows the schedule publisher** (PR 2), not a new service callback: each coalesced `schedule:changed` also tells `ScheduleLinks.onScheduleChanged`, which reloads the schedule's link and roster and re-syncs its subsession (old and new). After the registry recovers its sessions, `resyncLive` re-syncs what is live, since recovery fires no transitions.
- **End race is its own dialog** (PR 3): `EndRaceDialog` is a `Modal` with a form, since `ConfirmDialog` can neither hold an input nor keep its confirm disabled. The banner's race step ("Link a session", then "Go Live") shows only when the schedule is Final; Draft and Signup open keep their signup steps, and Go Live is in the sub-header's status buttons from any of the three once linked.
- **Race control re-scopes from the binder** (PR 4): when a linked schedule's status, link, car or roster changes, `ScheduleLinks` names its members (`onViewersChanged`) and `LiveViewers.reconcile` runs for each, rather than a new service callback. `LiveViewers` reads the Live schedules with a light query (`SchedulesDao.liveSchedulesOf`), and a schedule's session is its subsession's live context whose session type is Race, else the newest. The schedules travel beside `scope` in `live:scope`'s details (`LiveScopeMessage`), so a parked socket can still list them.
