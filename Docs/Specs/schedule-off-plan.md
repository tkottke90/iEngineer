# Design: incidents and the off-plan state (sub-project 5b)

**Status:** implemented 2026-12-20 as two stacked PRs (`feat/schedule-off-plan-1-rules`, `-2-server`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` A6, A6a–A6e, A7 (A16, the threshold setting, is built).
**Builds on:** `Docs/Specs/schedule-actuals.md` (incidents from tows, the record), `Docs/Specs/schedule-forecast.md` (the forecast and its drift), `Docs/Specs/race-control-spotter-view.md` §1a (the per-car trouble statuses).
**Scope:** `packages/types`, `apps/server`, and two lines of the frontend's history. Sub-project 6 shows incidents and the plan state; 5c offers the ways to adjust; 7 sends the alerts (A15, the held repair alerts N11, N14).

## Intent

When something goes wrong in the race, the team needs to know whether it matters to the plan. An incident below the threshold is recorded and shown but changes nothing; once its cost passes the threshold, or the forecast drifts that far, the schedule is off plan, which later sub-projects turn into suggestions and alerts. 5b detects incidents, times them, and keeps the on/off-plan state with its history.

## Decisions

| Question                   | Decision                                                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it is shown          | Nowhere yet: served by the API; sub-project 6 shows it.                                                                                                                                                     |
| Contact detection (A6a)    | The car's incident count rises and, within **10 s**, the car is slow, off track or stopped (`CarStatusTracker`'s statuses: slow is below 50% of its reference pace over 3 s). Neither alone is an incident. |
| The plan state             | A pure rule, `planStateOf`, decides on or off. A server watcher re-evaluates Live schedules, stores each transition, logs it, pushes it, and offers the hook 7's alerts attach to.                          |
| End-of-race slack (A9, A7) | The length of the plan's last slot when it is shorter than a stint (a 24 h race of 55 min stints: 26 stints and 10 min of slack). Incidents use it up before they cost laps.                                |

## 1. Incidents (A6a, A6b, A7), in `actualsOf`

`actualsOf` gains two inputs, read from records the session already keeps:

- `incidentCounts`: when the team car's incident count rose (`car_incidents`). The game reports it only for a member's own car, so with no member's client in the car only a tow or a repair can start an incident.
- `troubles`: the car's status changes into and out of `slow`, `off_track`, `stopped` and `towing` (`status_change` race events).

**What starts an incident (A6a).** Contact (a count rise followed within 10 s by slow, off-track or stopped running); a tow (confirmed by the game's tow time, else probable, as today); or a repair (a stop classed as one, RT2–RT3). Evidence joins one incident when it overlaps it or follows within 10 minutes of its last evidence: the tow after the contact, the repair stop after the tow or the slow drive back.

**When it ends (A6b).** Back at race pace: the last pit exit, or the end of the last trouble status when there was no stop. Until then it is running. Its cost is its end, or now, minus its start. A contact that never becomes a tow or a repair costs its slow or off-track time.

**What each incident says (A7):** when it started; which stint, how many minutes and laps into it; the tow's duration and whether confirmed; the repair stop's duration and the repair time left when known; the expected return (now plus the repair time left, else unknown); the total time; and its trigger (`contact`, `tow` or `repair`).

## 2. The plan state (A6, A6c–A6e)

`planStateOf(actuals, forecast, settings, now)` in `packages/types/src/schedule-plan-state.ts`, so 5c's preview runs the same rule.

- **Drift**: the forecast's difference from the plan, the next slot ahead's `diffMin`; while the last slot is under way, its forecast end against its planned end. Early or late both count.
- **Off plan** when a running incident's cost has passed the threshold (`offPlanMin`) or the drift exceeds it (A6, A6d).
- **On plan** again only when no incident is running and the drift is within the threshold (A6e). An incident that ended at 18 min keeps the schedule off plan while the forecast stays 18 min behind; applying a suggestion (5c) replaces the plan, which brings the drift back.
- **Slack and laps lost (A7, A9)**: incidents use up the slack first, in order; each incident's laps lost is its cost beyond the slack left, at the working lap time, and it says how much slack it used.

## 3. Server

### Stored state

`schedules` gains `plan_state` (`on` | `off`, default `on`, checked) and `off_plan_since` (one migration). They record transitions; the rule stays the authority, and the forecast's `plan` reports the rule's state with `since` from the row.

### The watcher

`ScheduleOffPlan` (`src/entities/schedules/off-plan-watcher.ts`, wired in `setupScheduleActuals`) re-evaluates each Live, linked schedule:

- on the actuals' pushes (the throttled one and the prompt pit, tow and status-change one);
- on `schedule:changed`, since a plan change moves the drift;
- every 15 s while the schedule has a running incident, so the cost crosses the threshold at once even when no records arrive (A6d).

It reads the forecast through `ScheduleForecastService` and runs `planStateOf`. On a transition, under the schedule's lock, it stores `plan_state` and `off_plan_since`, logs one entry (kind `plan_state`, scope `plan`, target `plan_state`, `on` ↔ `off`, by no user), pushes `schedule:changed` and `schedule:update { kind: 'plan' }`, and calls its `onTransition` listeners: the hook 7's alerts attach to (none in 5b). A failure is logged and leaves the stored state; the next trigger tries again.

### History and undo

`plan_state` joins `NEVER_UNDONE`: the state follows the plan, so undoing a plan change (5c) moves the drift and the watcher records what follows. The frontend's history says "the schedule went off plan" / "came back on plan" and shows no name for an entry with no user.

### Routes

None new. `GET /api/v1/schedules/:id/forecast` gains `plan`; `GET /api/v1/schedules/:id/actuals`' incidents gain §1's fields.

## 4. The contract

```ts
interface ActualIncident {
  startedAt: string;
  endedAt: string | null; // null while running
  costS: number; // so far, while running
  trigger: 'contact' | 'tow' | 'repair';
  stint: { no: number; minutesIn: number; lap: number | null } | null;
  tow: { durationS: number; confirmed: boolean } | null;
  repair: { stopEnteredAt: string; durationS: number; leftS: number | null } | null;
  expectedBackAt: string | null;
}

// ScheduleForecast gains:
plan: {
  state: 'on' | 'off';
  since: string | null;
  driftMin: number | null;
  thresholdMin: number;
  running: { costS: number; ofThreshold: number } | null;
  slackMin: number;
  incidents: { startedAt: string; costS: number; slackUsedMin: number; lapsLost: number }[];
};
```

## 5. Testing

- **Rules (Mocha):** contact from a count rise and slow running within 10 s, and neither alone; a tow and a repair joining one incident, and the 10 min join; the end at the pit exit or at race pace, and the running cost; the A7 fields; `planStateOf` below the threshold, the cost crossing it, drift alone, the return needing both conditions, slack across two incidents, laps lost.
- **Server:** the two reads; the watcher (a transition stored, logged and pushed once; nothing written without a change; the 15 s timer only while an incident runs; only Live, linked schedules; failures logged); the forecast's `plan`; `plan_state` never undone; an integration case (`DATABASE_TEST_URL`).

## 6. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-off-plan-1-rules`: this spec, incidents in `actualsOf`, `planStateOf`.
2. `feat/schedule-off-plan-2-server`: the reads, the forecast's `plan`, the migration, the watcher, the history kind.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 5b.

## Results

- `packages/types`: `actualsOf`'s incidents (with the `incidentCounts`, `troubles` and `lapCompletions` inputs), `planStateOf` (`schedule-plan-state.ts`), and the forecast's `plan`.
- `apps/server`: the `car_incidents` and trouble reads, `schedules.plan_state` and `off_plan_since` (migration `20261220T1938_schedule_plan_state`), `ScheduleService.setPlanState`, the `ScheduleOffPlan` watcher and its wiring, and `plan.since` in the forecast.
- `apps/frontend`: the Race panel's incidents in the new shape, and the history's sentence for the plan state with no name.
- Tests for each, and an integration case (run against a local `_test` database).

## Deviations

- **The Race panel changes in PR 1**: it listed incidents by the old shape (a tow and its stop), so it now names the trigger (Contact, Tow, Repair) and shows the cost and whether the incident is running. Not a design change: the old fields are gone.
- **The plan state's history line** reads as a sentence with no name ("The schedule went off plan"), and the frontend's `NEVER_UNDONE` copy gains `plan_state`, so no Undo shows on it.
- **"Lap N of the stint"** counts the car's lap completions since the stint began, read with the forecast's `lapsOf`.
