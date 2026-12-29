# Design: the race's forecast (sub-project 5a)

**Status:** implemented 2026-12-20 as three stacked PRs (`feat/schedule-forecast-1-rules` … `-3-server`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` T4, T8, F1–F6, A9.
**Builds on:** `Docs/Specs/schedule-actuals.md` (the actuals, read from the Race session), `Docs/Specs/schedule-corrections.md` (corrections applied to them), `Docs/Specs/schedule-signup.md` (slots, positions, the plan-time fair share).
**Scope:** `packages/types`, `apps/server`, `apps/hub-server` (the race end only). No frontend: sub-project 6, the live Schedule view, shows the forecast. Incidents and the off-plan state are 5b; suggestions, pins and locks are 5c.

## Intent

The plan was made with a guessed lap time and a race that goes as planned. During the race the team needs it re-projected from what happened: when each remaining slot will really start, who drives next, and whether each driver will reach the fair share. 5a works this out and serves it; it changes nothing in the plan.

## Decisions

| Question                  | Decision                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it is shown         | Nowhere yet: 5a is the rules and an API. Sub-project 6 shows it, and 7's alerts read it.                                                                                                                      |
| Where it is computed      | A pure `forecastOf` in `packages/types`, run by the server on request (`GET /schedules/:id/forecast`), like `actualsOf`. 5c's previews run the same function in the browser against a plan that is not saved. |
| The race's end            | The Race session's own length: `sessions.planned_end_at`, set from the first Race frame's time remaining. Until there is a Race session, the plan's start plus its duration stands in.                        |
| Driver count (fair share) | The roster count, labelled a stand-in (the game does not expose the team's registered drivers), or the number of distinct drivers seen in the car when that is higher.                                        |
| Fair-share opt-out (F5)   | A per-member flag any member may set until Completed, logged and undoable like a position. 5a stores and honours it; 6 adds the button.                                                                       |

## 1. The rules (`packages/types/src/schedule-forecast.ts`)

`forecastOf(input)` takes the plan (settings, slots, positions, members with their availability), the actuals (`actualsOf`'s output), the Race session's laps for the team's car, the race's start and end, the opt-outs and `now`.

- **Working lap time (T8).** The mean of the last 10 laps that are valid for pace (`laps.valid_for_pace`, which already excludes in-laps, out-laps, pit and caution laps, laps with missing data and outliers). With fewer than 3 such laps, the planned lap time stands in, and the forecast says which it used.
- **Overall average and projected lap total (§2, F6).** The average is the time since the race started divided by the laps completed, pit time included; before the first lap, the planned lap time. The projected total is the laps completed plus the time left divided by that average. Once the race has ended, it is the final count.
- **Slot length (F6).** A slot is planned as laps: the stint length divided by the planned lap time. Its forecast length is those laps at the working lap time.
- **The forecast, slot by slot (F3, A9).**
  - Slots already driven take their recorded times, matched to slots as the actuals match them (T13, with corrections).
  - The slot under way ends after its remaining laps at the working lap time. While the car is in the pits, the end also waits for the stop: the game's repair time left when known, else the end moves with the clock (RT7). A repair stop holds the slot under way open (`Docs/Specs/schedule-repair-stop-live.md` §3), so the next slot does not start at the pit entry.
  - Later slots follow one after another, each the forecast length.
  - The race end is fixed (A9). The slot that crosses it is shortened; slots that would start after it are `dropped`; if the chain ends early, slots with no driver are `added` until it reaches the end.
  - A slot driven or under way carries the member who drove it (T13); the planned driver stays when that was nobody on the roster.
  - Each slot carries its planned driver (ahead) and spotter, its planned start, its forecast start and end, and the difference from the plan in minutes.
- **Next turn and duties (F1, F2).** The next turn is the first run of slots after the current driver's turn, with its driver and forecast start. For each member: the forecast start of their next driving slot and of their next spotting slot.
- **Fair share (T4, F4, F5).**
  - The driver count is the roster count (`standIn: true`), or the distinct drivers seen in the car when that is higher (`standIn: false` once it is).
  - The fair share is `ceil(projected total / driver count × 0.25)`.
  - Per driver: laps now, projected laps (laps now plus the laps their remaining forecast slots give at the working lap time), laps still needed, and remaining availability in hours (the race hours still ahead they have not marked unavailable).
  - A warning when a driver's projected laps fall short of the fair share and they are not opted out.
  - Laps by someone who is not a member count in the team's total and get a row without a user id.
- **Before the race.** With no Race session, the forecast is the plan: planned times, the planned lap time, every slot ahead, `basis: 'plan'`.

## 2. Server

### The race's end

`sessions` gains `planned_end_at`. The pipeline sets it the first time a frame of a Race session carries a time remaining: the frame's time plus `SessionTimeRemain`. That is the session's own length, read from data the client already sends, so no client release is needed. It is written once, through the persistence queue like the session row. Both pipelines (`apps/server`, `apps/hub-server`) change together. The race's start is the Race session's `started_at`.

### The read

`ScheduleForecastService` (`src/entities/schedules/forecast-service.ts`), on the actuals service's pool. It takes the actuals from `actualsFor` (so corrections and the End race freeze apply), reads the Race session's laps for the team's car (number, time, valid for pace, completed at) and its `planned_end_at`, and hands them with the plan to `forecastOf`. Before a link or a Race session, it forecasts from the plan alone.

### Routes

- `GET /api/v1/schedules/:id/forecast` answers `ScheduleForecast`: members only.
- `PUT /api/v1/schedules/:id/members/:userId/fair-share` `{ optOut: boolean }`: any member, until Completed (the `setPosition` permission). Stored as `schedule_members.fair_share_opt_out` (one migration), logged as a `fair_share` entry in the `plan` scope with target `user:<id>`, and undoable like a position.

### Push

None of its own. The forecast changes when the actuals do, so pages fetch it again on `schedule:update { kind: 'actuals' }`, and on `schedule:changed` for a plan change.

## 3. The contract

```ts
interface ScheduleForecast {
  basis: 'plan' | 'race';
  raceStart: string; // the Race session's start, else the plan's (added by 6a, Docs/Specs/schedule-live-view.md)
  raceEnd: { at: string; source: 'session' | 'plan' };
  lapTime: { workingMs: number; source: 'observed' | 'planned'; averageMs: number };
  projectedLaps: number;
  slots: {
    slotNo: number;
    state: 'done' | 'running' | 'ahead' | 'added' | 'dropped';
    driverId: number | null;
    spotterId: number | null;
    plannedStart: string | null;
    start: string;
    end: string;
    diffMin: number | null;
  }[];
  nextTurn: { driverId: number | null; slotNo: number; start: string } | null;
  members: { userId: number; nextDrive: string | null; nextSpot: string | null }[];
  fairShare: {
    value: number;
    driverCount: number;
    standIn: boolean;
    drivers: {
      userId: number | null;
      name: string;
      lapsNow: number;
      projected: number;
      needed: number;
      availableH: number;
      optedOut: boolean;
      warning: boolean;
    }[];
  };
}
```

Errors: a stranger gets `not_found`; a database outage `unavailable` (503), as for the actuals. Missing data is never an error: what is not known yet falls back to the plan, and `basis` and the `source` fields say so.

## 4. Testing

- **Rules (Mocha):** the working lap time (valid laps only; planned with fewer than 3); the overall average with pit time; slot lengths at a faster and a slower lap time; the running slot in the pits with and without repair time; A9's shortened, dropped and added slots; the next turn and per-member duties; the fair share with the roster stand-in, a higher count of drivers seen, an opt-out silencing the warning, and a non-member driver; the plan-only forecast.
- **Server:** `planned_end_at` written once, in both pipelines; the service's reads and the forecast frozen after End race; the routes, validation and permissions; the opt-out logged and undoable; an integration case (`DATABASE_TEST_URL`).

## 5. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/schedule-forecast-1-rules`: this spec, `forecastOf`.
2. `feat/schedule-forecast-2-pipeline`: `planned_end_at` (migration, both pipelines).
3. `feat/schedule-forecast-3-server`: the service, the routes, the opt-out.

`Docs/plans/endurance-schedule-plan.md` splits row 5 into 5a (this spec), 5b (incidents and the off-plan state: A6–A7, A16) and 5c (re-planning: A1–A5, A10–A14).

## Results

- `packages/types/src/schedule-forecast.ts`: `forecastOf` and the `ScheduleForecast` contract; `turnsOf` is exported from `schedule-check.ts` for it.
- Both pipelines: `session_planned_end`, persisted on a Race session's first frame with a time remaining, written to `sessions.planned_end_at` only where it is null (server migration `20261220T1848_session_planned_end`, hub `010_session_planned_end.sql`). `scripts/pipeline-parity.mts` gains a `timed-race` scenario; persisted records match in every scenario.
- `apps/server`: `ScheduleForecastService`, `GET /api/v1/schedules/:id/forecast`, `schedule_members.fair_share_opt_out` (migration `20261220T1856_schedule_fair_share_opt_out`), `PUT /api/v1/schedules/:id/members/:userId/fair-share` and its undo.
- Tests for each, and an integration case (run against a local `_test` database).

## Deviations

- **The opt-out's history target is `fair_share:<id>`**, not `user:<id>`: undo matches entries by target, and `user:<id>` is the member's own availability, preferences and alert lead time, so either would have blocked undoing the other.
- **The frontend gains two lines** despite "no frontend": the history's `changeText` and `targetText` are exhaustive over the change kinds, so `fair_share` needs its sentence ("opted a driver out of the fair share").
- **Some values are nullable** where the spec's contract had numbers: `lapTime.workingMs` and `averageMs`, `fairShare.value` (no lap time, observed or planned) and a driver row's `availableH` (someone not on the roster). Missing data falls back or is null, never an error.
- **With neither a start time nor a Race session**, slot times count from 1970-01-01T00:00Z: the race clock.
- **Next duties are the slots ahead**: a member's `nextDrive` is the start of their next turn that has not begun, so a driver in the car is told when they drive again, not when the current turn started.
