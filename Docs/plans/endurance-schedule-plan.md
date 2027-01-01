# Endurance schedule: sub-projects

**Status:** draft, 2026-12-19. Sub-project 1 is built (PRs #25 to #28). Sub-project 2 is split into 2a (signup, built) and 2b (undo, restore and live updates, built). Sub-project 3 (plan generation), 4a (session link and lifecycle), 4b (actuals), 4c (corrections), 5a (forecast), 5b (incidents and the off-plan state), 5c (locks and pins), 5d (re-timing and suggestions) 6a (the live Schedule view), 6b (off plan in the live view) and 6c (the race on a phone; its 390 px checklist is run by hand) and 7a (the Discord core; its by-hand checklist against a real bot is still to run) are built.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md`. Requirement IDs below (P1, SU12, …) refer to it.
**Mockups:** `Docs/Product/endurance-schedule-mockups/` (open `index.html`).
**Where it lives:** `apps/server` (Express, Prisma, WebSockets) and `apps/frontend` (Preact SPA). `apps/hub-server` gets none of it.

## Intent

The requirements cover seven subsystems. Each is designed on its own: spec, implementation plan, then a stack of PRs. This document lists them, the order to build them in, and what each spec has to settle. It is the index: once a sub-project has a spec, the table links it and the spec is the authority.

## Branches

- `feat/endurance-schedule` is the integration branch, cut from `main`.
- Each sub-project's PRs stack onto it, smallest first (schema, then server, then UI). A PR targets the branch below it in the stack.
- The integration branch merges to `main` once it holds a usable slice: sub-projects 1 and 2 at the least, so a team can create a schedule and sign up to it.

## Summary

| Done | #   | Sub-project                      | Requirements                                         | Depends on                    | Mockups                                                         | Spec                                    |
| ---- | --- | -------------------------------- | ---------------------------------------------------- | ----------------------------- | --------------------------------------------------------------- | --------------------------------------- |
| [x]  | 1   | Schedule core                    | P1–P17, SU12–SU16, R1, R6, S1–S2, X1–X2, Z1–Z5       | none                          | `schedules.html`, `schedule-setup.html` (create, share, status) | `Docs/Specs/schedule-core.md`           |
| [x]  | 2a  | Signup and constraints           | SU0–SU11, SU14–SU15, R3–R5, PF1–PF7, RL5–RL7, G5, P8 | 1                             | `schedule-setup.html` (signup, rules, progress)                 | `Docs/Specs/schedule-signup.md`         |
| [x]  | 2b  | Undo, restore and live updates   | S3–S5, M2                                            | 2a                            | `schedule-setup.html` (history)                                 | `Docs/Specs/schedule-undo-live.md`      |
| [x]  | 3   | Plan generation                  | G1–G4, G6–G13                                        | 2a                            | `schedule-generate.html`                                        | `Docs/Specs/schedule-generate.md`       |
| [x]  | 4a  | Session link and lifecycle       | L1–L7, AS3–AS5, T11                                  | 1; the session pipeline       | `schedule-setup.html` (race day panel)                          | `Docs/Specs/schedule-session-link.md`   |
| [x]  | 4b  | Actuals                          | T1–T3, T9, T10, T12–T13, RT1–RT7, RT9–RT10           | 4a; the `CarTracker` pipeline | `schedule-setup.html` (race day panel)                          | `Docs/Specs/schedule-actuals.md`        |
| [x]  | 4c  | Corrections                      | T5–T7, T14, RT8                                      | 4b                            | `schedule-setup.html` (race day panel)                          | `Docs/Specs/schedule-corrections.md`    |
| [x]  | 5a  | Forecast                         | T4, T8, F1–F6, A9                                    | 4                             | `schedule-view.html` (shown in 6)                               | `Docs/Specs/schedule-forecast.md`       |
| [x]  | 5b  | Incidents and the off-plan state | A6–A7, A16                                           | 5a                            | `schedule-incident-growth.html`                                 | `Docs/Specs/schedule-off-plan.md`       |
| [x]  | 5c  | Locks and pins                   | A1, A2                                               | 5b                            | `schedule-setup.html` (signup)                                  | `Docs/Specs/schedule-locks-pins.md`     |
| [x]  | 5d  | Re-timing and suggestions        | A3–A5, A10–A14                                       | 5c; 3's engine                | `schedule-off-plan.html`                                        | `Docs/Specs/schedule-replan.md`         |
| [x]  | 6a  | Live Schedule view               | M1, M3, M4, A8, X3, L7                               | 5                             | `schedule-view.html`, `schedule-off-plan.html` (the bars)       | `Docs/Specs/schedule-live-view.md`      |
| [x]  | 6b  | Off plan in the live view        | A6, A10–A14 (in the browser)                         | 6a                            | `schedule-off-plan.html`, `schedule-incident-growth.html`       | `Docs/Specs/schedule-adjust-view.md`    |
| [x]  | 6c  | Phone width                      | M6, M7                                               | 6b                            | `schedule-view.html`                                            | `Docs/Specs/schedule-phone.md`          |
| [ ]  | 6d  | Automated UI tests               | M6 (the 390 px checks first)                         | 6c                            | none                                                            | none                                    |
| [x]  | 7a  | Discord core                     | N1                                                   | none                          | none                                                            | `Docs/Specs/discord-core.md`            |
| [x]  | 7b  | Discord turn alerts              | N1–N4, N8, N10, N16, R2, R5                          | 5, 7a                         | none                                                            | `Docs/Specs/discord-schedule-alerts.md` |
| [ ]  | 7c  | Discord plan alerts              | N5, N6, A15                                          | 7b                            | none                                                            | none                                    |
| [ ]  | 7d  | Discord repair alerts            | N11–N15                                              | 7b                            | none                                                            | none                                    |

Build order: 1, 2a, then 2b, 3 and 4 in parallel, then 5, 6, then 7a and 7b. Sub-project 4 is split into 4a (link and lifecycle), 4b (actuals) and 4c (corrections), each needing the one before; the live fair share (T4) and working lap time (T8) moved to 5, beside the forecast that uses them. Sub-project 5 is split the same way: 5a (the forecast, rules and API only), 5b (incidents and the off-plan state), 5c (locks and pins) and 5d (re-timing and suggestions), each needing the one before. Sub-project 6 is split into 6a (the view, in Race Control, watch only), 6b (the incident card and the ways to adjust), 6c (the race-day actions in the view, at phone width) and 6d (Playwright with `@tkottke90/playwrite-test-runner` for automated UI tests, starting with 6c's 390 px checks), each needing the one before.

## Groundwork already in place

Section 19 of the requirements lists two dependencies. Both exist in `apps/server`:

- **Accounts and sign-in (Z1, R6):** OIDC through Authentik, `users` rows, `requireUser` (`apps/server/AGENTS.md`, Auth).
- **User-scoped sessions (AS2):** `user_sessions` bindings, `SessionMembership`, `sessionAccess` (`Docs/Specs/session-bindings.md`).
- **iRacing ID per member (R1):** `users.iracing_id`, linked by the desktop client (`Docs/Specs/iracing-account-link.md`).

## Sub-projects

### 1. Schedule core

The schedule as an object people can create, find, share, join and manage, with no signup yet.

- **Scope:** create a schedule from stint length, planned lap time, race duration and start time, with a preview of the slots and turns before saving (P1, P2, P5). Status and its transitions, set by hand (P9, P10). The schedule list, with its ordering, filters, "where it stands" and actions (P12–P16). The stable link, joining by opening it, the roster, and removing a driver (SU12, SU13, SU16). Copy (P11), delete (Z5), read-only when Completed (P17). The permission table (Z4) as one check every later sub-project reuses. The change log: every write records who made it and when (S1, S2).
- **Builds on:** `users`, `requireUser`, the zod validators, the DAO and DTO patterns.
- **The spec must settle:**
  - The schema: schedules, members, slots, and the change log. Slots are stored, or derived from stint length and duration until someone edits them.
  - How the change log records changes: whole snapshots of the plan, or one entry per change. Sub-project 2's undo and restore (S3, S5) depend on this choice, so it is made here.
  - The invite link's token: its form, whether it can be rotated, and what a removed driver sees on opening it again.
  - Where Z4 lives: one function `can(member, action, schedule)` that all routes call.
  - Rules (RL1–RL4) are set at creation (P1). Store their values here; sub-project 2 adds the checks.

### 2. Signup and constraints

Who is put where, and what the plan breaks. Built in two parts: 2a is signup, positions, availability, preferences, the rule checks, totals and progress (`Docs/Specs/schedule-signup.md`); 2b is undo, restore, the overwritten-edit notice (S3–S5) and live updates (M2).

- **Scope:** set, replace and clear the driver and spotter positions, with the replaced name kept (SU1–SU3, SU9). Availability per member per schedule, hour by hour, hard or soft (R3, R4, SU10). Each member's alert lead time is stored here (R5); sub-project 7 sends the alerts. Preferences: one saved set per member, copied into a schedule on joining (PF1–PF7). The rule catalogue and its checks (RL1–RL8). The warnings engine: a pure function from plan, availability and rules to warnings, never blocking (G5, SU4, PF4). Running totals and the fair share in planning (SU5, P8). The progress list (SU14, SU15). Undo, restore and lost-edit notice (S3–S5). Plan changes reach every open viewer without a reload (M2).
- **Builds on:** sub-project 1's change log and permission check; the WebSocket channels (`ChannelHub`).
- **The spec must settle:**
  - Naming. "Preferences" already means a user's app settings (`Docs/Specs/preferences.md`, `users.preferences`). The schedule preferences need a distinct name in code.
  - Whether the saved set of schedule preferences lives in `users.preferences` (a key, as that spec prescribes) or in its own table.
  - The schedule channel for M2: one channel per schedule, pushed through `createChangeNotifier`.
  - How S5 tells the earlier editor their change was overwritten.

### 3. Plan generation

Three candidate plans from the constraints.

- **Scope:** generate three named candidates (most even laps, fewest warnings, most preferences met) that fill only unnamed, unpinned positions, or, for the owner, everything except pins (G1–G3, G9, G10, G12). Precedence of inputs (G4, G8). Name what makes a plan impossible (G6). Preview, apply as a recorded and undoable change (G13). Available only before Live (G11). Returns within a few seconds (G7).
- **Builds on:** sub-project 2's warnings engine, which scores candidates.
- **The spec must settle:**
  - The algorithm: greedy with local search, or a small constraint solver. The plan is at most about 50 slots and a few drivers, so a search in TypeScript on the server should meet G7. The spec confirms that with a worst case.
  - Whether it runs on the request or in a worker thread.
  - The engine's interface, kept pure and separate from storage, because sub-project 5's suggestions reuse it on the remaining slots.

### 4. Session link and actuals

What actually happened in the race, matched to the plan.

- **Scope:** link, unlink and relink a schedule to an iRacing session, before the session exists (L1, L3, L4). Find the team's car (L2). Go Live and End race, with the typed confirmation (L5, L6). Several live schedules at once (L7, AS5). Grant schedule members access to the linked session, and let their clients contribute to it (AS4, T10, T11). Record stints, drivers and laps per driver (T1–T3). Match running periods to slots by order (T12–T14). Pit stops classed as ordinary, driver change or repair, with the repair threshold, confirmed or probable (RT1–RT9). Tows (RT10). Manual corrections that override telemetry and survive undo (T5–T7). Telemetry gaps (T9).
- **Builds on:** `CarTracker` (stints, pit stops, occupancy), `CarStatusTracker` (towing, off track), `SessionMembership` and `user_sessions`, `CarSources` (several clients feeding one car).
- **The spec must settle:**
  - What "link before the session exists" stores: the owner's next session, an iRacing subsession ID, or a team and event. Whatever it is, the link must resolve once a session key appears.
  - How membership of a linked schedule becomes access to the session (AS4). This is likely a new `user_sessions` source, `schedule`, that `session-bindings.md` must then describe.
  - Tows. `PitRepairLeft`, `PitOptRepairLeft` and `PlayerCarTowTime` are all on the wire (the client sends every SDK variable); `PlayerCarTowTime` is not yet decoded. Settled in `Docs/Specs/schedule-actuals.md`.
  - Where schedule actuals live: views over `stints` and `pit_stops`, or schedule tables that copy them and hold manual corrections beside them (T6, T7).

### 5. Forecast, incidents and re-planning

The plan re-projected from what happened, and ways to catch up.

- **Scope:** working lap time, excluding in-laps, out-laps and laps under caution (T8, F6). Projected lap total and the live fair share (T4, F4, F5). Forecast of the next turn and every remaining slot against the plan (F1–F3). Incident detection, time cost and the on-plan / off-plan state (A6–A6e, A7). The race end is fixed, so the final slot shortens or one is added (A9). Suggestions with their stated effects, preview, apply and undo (A3, A10–A14). Locked and pinned slots (A1, A2). Off-plan threshold (A16).
- **Builds on:** sub-project 4's actuals, sub-project 3's engine, `IncidentTracker` and the existing incident counts.
- **The spec must settle:**
  - The incident detector's fixed slow-speed limit and time window (A6a).
  - The off-plan state machine, with its transitions written out from A6c–A6e.
  - Where the forecast runs: in the session's analysis pipeline, off the 60 Hz path, or in a schedule service that reads the race state on a timer.

### 6. Live Schedule view

Everything above, on one live page that works on a phone.

- **Scope:** plan, actuals, forecast, current driver and next handover, live (M1). The time-proportional plan-and-forecast view with the incident marked (A8). Each viewer's local time, and the race clock beside wall time (M3, X3). A member's own duties (M4, F2). Usable by touch at 390 px for the listed views and race-day actions (M6). Owner setup reachable but not designed for phones (M7). Choosing between live schedules in race control (L7).
- **Builds on:** the frontend's signals and live feeds (`apps/frontend/AGENTS.md`), the schedule channel from sub-project 2.
- **The spec must settle:**
  - Whether the schedule view is its own route, a Race Control drawer, or both.
  - What the schedule feed pushes, and how often.

### 7. Discord

Discord is a general integration through bots that belong to users (N1). The pre-reset Discord code stays removed. Sub-project 7 is split into 7a (the core every Discord feature uses) and the schedule alerts built on it: 7b (turn alerts), 7c (plan changes, off plan, fair share) and 7d (repairs).

#### 7a. Discord core

Spec: `Docs/Specs/discord-core.md`. Each user connects their own bot; the server holds its token encrypted, receives clicks at a signed HTTP interactions endpoint, and routes them to the feature that registered them. Proven by two features: a notice when the owner joins a session, and a test message with a Confirm button.

#### 7b–7d. Discord schedule alerts

Alerts from the schedule owner's bot, plus the acknowledge and repair-confirmation buttons, as features on 7a.

- **Scope:** each member's Discord identity (R2). Choosing the server and channel per schedule (N16). Turn reminders with each member's lead time (N3, R5), the handover alert (N4), assignment changes (N5), fair-share warnings (N6), the off-plan alert (A15). Nothing below the off-plan threshold (N8), no escalation (N9). Acknowledge buttons, with only the addressed member's press counting (N10). Repair confirmation and repair-ended alerts, which can be switched off (N11–N15).
- **Builds on:** sub-project 5's events and 7a (clicks arrive at 7a's interactions endpoint).
- **The spec must settle:**
  - How a member links their Discord identity: Discord OAuth, or picking themselves from the server's members.
  - Where scheduled alerts are timed, and how they survive a server restart.

## Cross-cutting notes

- "Stint" in the requirements matches `stints` in the database (`Docs/Specs/multi-driver-tracking.md`). "Slot" and "turn" are new, and stay planning terms only (T12).
- Every time is stored in UTC and shown in the viewer's local time (X1, X2).
- The root `AGENTS.md` still describes `apps/hub-server` as the hub. When sub-project 1 lands, add a short section on schedules to `apps/server/AGENTS.md` and `apps/frontend/AGENTS.md`. Separately, the root guide needs updating for the server that replaced the hub.
