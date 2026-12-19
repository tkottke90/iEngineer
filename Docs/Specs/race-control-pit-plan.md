# Design: the Pit plan on the Spotter view

**Status:** Implemented 2026-12-14 on `feat/race-control-pit-plan`.
**Scope:** `apps/frontend` only. No server or contract changes.
**Builds on:** `Docs/Specs/race-control-spotter-view.md`, `Docs/Specs/race-control-event-feed.md`. Data: `StrategySnapshot` (`packages/types/src/analysis.ts`) from the dashboard feed, `RaceState` from the race feed.

## Intent

The spotter, acting as race engineer, needs two answers at any moment: our stop plan (when must we pit, how much fuel to add, can we finish, is the pit menu set right) and what pitting now would cost (where we would rejoin in class, and which cars we would come out between).

## Non-goals

- Rivals' likely stops and undercut/overcut warnings.
- Server-side pit loss or rejoin (both are worked out in the browser).
- Accounting for other cars stopping during ours, or for service time differing from the measured stop.
- Setting the pit menu from the page.

## 1. Our stop plan

From `dashboard.strategy`:

| Item       | Shows                                                                                                                                             | From                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Pit in     | Whole laps of fuel left; **FINISH** (lime) when no stop is needed; red at 2 laps or fewer                                                         | `pitIn()` in `src/routes/race-control/driver-view.utils.ts`              |
| Add        | Litres to add at the next stop                                                                                                                    | `pit.recommendation.suggestedAdd`                                        |
| Finish     | "Can finish · +1.2 laps" (lime), "Can't finish without a stop · −10.6 laps" (amber), "More than one stop needed" (red)                            | `canFinishWithoutStop`, `marginLaps`, `needsAdditionalStops`             |
| Pit menu   | "Menu: 20 L · 4 tyres · fast repair"                                                                                                              | `pit.service`: `pitSvFuel`, `tiresRequested` (corners set), `fastRepair` |
| Menu check | Amber "8.4 L short" when `pitSvFuel` is more than 0.5 L under `suggestedAdd`; amber "Fuel fill off" when `fuelFill` is false and a stop is needed | the menu against the recommendation                                      |
| Last stop  | "Lap 18 · 54.2 s on pit road · +62.0 L"                                                                                                           | `pit.lastStop`: `lap`, `durationS`, `fuelAdded`                          |

- When `pit.recommendation.missing` is not empty, a muted line names it: "Missing: fuel per lap".
- Unknown is `—`, never 0.

## 2. Pit loss and the rejoin

Both are pure functions in `src/routes/race-control/pit-plan.utils.ts`.

### Pit loss

- **Measured:** the newest lap in `strategy.laps` with `in_lap` in its `exclusions`, and the lap after it with `out_lap`. Loss = in-lap `lapTime` + out-lap `lapTime` − 2 × `lapStats.average`. No measurement when either lap, either time or the average is missing, or the result is not positive.
- **Remembered:** `strategy.laps` holds only the last 20 laps, so a measurement is kept in this browser per track: `localStorage` key `iengineer.pit-loss.<trackName>`, value `{ measured, measuredLap, manual }`, read and written in try/catch. A fresh measurement replaces the stored one.
- **Manual:** an "edit" link beside the loss opens a number input (seconds, > 0). A manual value is used until cleared ("Use measured"). Saving reads the input itself, not the component's draft state, which can lag a submit that follows the last keystroke.
- **Used:** manual, else measured now, else measured and stored, else none. The line names the source: "Loss 54.2 s · measured lap 18", "Loss 50 s · set by hand".
- With no loss, the rejoin reads "Set the pit loss to see where you'd rejoin", with the input open.

### Rejoin

`pitRejoin(race, loss)`, with our car (`race.hero`) and the field:

- **Class position after the stop:** our time behind the leader becomes `hero.gapToLeader + loss`. Class cars (same `carClassId`, `classPosition > 0`, status not `out` or `towing`) with a smaller `gapToLeader` are ahead of us: position = 1 + their count. Places lost = that − `hero.classPosition`.
- **Cars around us on rejoin:** the rejoin point is our `lapDistPct − loss ÷ referenceLap` (our last lap, else best, else estimated), wrapped into [0, 1). Of the cars on track (any class, not `out` or `towing`, not on pit road), the nearest ahead of and behind that point; each gap is the on-track offset × our reference lap, `+1.8s` ahead and `−0.6s` behind, other classes tagged. Without a lap time the gaps are `—`.
- A note under the rejoin: "Estimate: assumes nobody else stops; service time as at the measured stop".

## 3. Layout and states

### Spotter view grid

From `lg` (1024 px) the Spotter view is a three-column grid, rows `auto auto 1fr`:

| Area                         | Columns | Rows                                   |
| ---------------------------- | ------- | -------------------------------------- |
| Track strip and trouble line | 1–2     | 1 (`self-start`: keeps its own height) |
| Around us                    | 1       | 2                                      |
| Standings                    | 2       | 2                                      |
| Events                       | 1–2     | 3                                      |
| Pit plan                     | 3       | 1–3                                    |

Below `lg`, one column: Track, Trouble, Pit plan, Around us, Standings, Events; from `md` to `lg` Around us and Standings stay side by side. From `lg` their wrapper is `display: contents`, so they become grid items and fill row 2 by auto-placement; only the Pit plan (column 3, rows 1–3) and Events (columns 1–2) are placed explicitly.

Standings' Int, Last, Best and Pits columns show from `xl` (was `md`), so the narrower middle column fits between 1024 and 1279 px.

### Pit plan plate

`src/routes/race-control/pit-plan.tsx`: a `.ht-plate` with a lime edge. Top to bottom: Pit in and Add as two `.ht-readout`s (smaller than the Driver view's); the finish line; the pit menu line and its check; the missing line; a "Pit now" section (class position and places lost, the cars around us, the loss with its source and the edit control, the note); the last stop.

### States

- No strategy: "No pit plan without our car's fuel data".
- No player car (`race.hero` null): "No car to plan for".
- Stale or offline: dims with the rest of the Spotter view.
- Unknown is `—`, never 0.

## 4. Files

```
src/routes/race-control/pit-plan.utils.ts   pitLoss, stored loss, pitRejoin, stop-plan text
src/routes/race-control/pit-plan.tsx        PitPlan
src/routes/race-control/spotter-view.tsx    the grid; Standings columns from xl
```

## 5. Testing

Vitest:

- `pitLoss`: measured from the newest in/out pair; none without the pair, a lap time or the average, or when not positive; manual over measured over stored; a fresh measurement stored per track; storage unavailable.
- `pitRejoin`: position and places lost; other classes, `out` and `towing` left out; the cars around the rejoin point with wrap-around; other classes tagged; no lap time; the class leader stays P1.
- Stop-plan text: each finish state; menu short and fuel fill off; missing; last stop; `—`.
- `PitPlan`: readouts; edit and clear the loss; the no-loss prompt; no strategy; no player car.
- `SpotterView`: the Pit plan follows the trouble line in the DOM (one column) and carries the `lg` grid placement.

By eye: the Spotter stand-in API with a strategy holding an in/out lap pair and a pit menu, at 375, 1024 and 1440 px.

Gates: the frontend's typecheck, test and build; the root lint.
