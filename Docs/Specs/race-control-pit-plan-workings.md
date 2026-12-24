# Design: the Pit plan's workings, repairs and tyres

**Status:** Implemented 2026-12-22 on `feat/pit-plan-workings`, with the results and deviations at the end. Closes #51.
**Scope:** `apps/frontend` only (the Pit plan's Plan tab). No server or contract changes.
**Builds on:** `Docs/Specs/race-control-pit-plan.md` (the Pit plan), `Docs/Specs/race-control-lap-history.md` (its tabs). Data: `StrategySnapshot.pit` (`packages/types/src/analysis.ts`) from the dashboard feed, already in the browser.

## Intent

The Plan tab gives the headline (pit in, fuel to add, can we finish) but hides the working behind it. An engineer can't check the recommendation against their own sums, see what it assumed, or tell how long a stop with damage will take. The retired hub showed:

- the fuel needed to the finish, including the safety margin;
- the inputs and assumptions behind the recommendation;
- the pit menu's repair time, required and optional;
- which tyres are requested.

This brings back the last three. The fuel needed is left out: see Decisions.

## Decisions

| Question               | Decision                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Fuel needed            | Not shown. It is the input to Add and the finish line, not a figure the team acts on; the safety margin is in the workings. |
| Tyres                  | The menu line names the corners requested, instead of a count.                                                              |
| Repairs                | A line under the menu line, whenever the menu is known.                                                                     |
| Assumptions            | A collapsible "How this was worked out", with the missing inputs; open by itself when an input is missing.                  |
| Where the data is made | The browser, from the strategy it already has. The server's assumption sentences are shown as written.                      |

## Non-goals

- Adding repair time to the "Pit now" rejoin estimate. That changes how the rejoin is worked out; it is a follow-up.
- Structured assumptions from the server: the sentences read well as they are.
- The Laps tab, the Fuel section, Pit now and Last stop: unchanged.

## 1. What shows

### Readouts

Unchanged: Pit in and Add. The total fuel to the finish (`recommendation.fuelNeeded`) is not shown. In a long race it is hundreds of litres that cannot go in the car, and what it drives is already on the plate: Add is the fuel needed less the fuel in the tank, capped by the tank, and the finish line says whether one stop is enough. The safety margin it includes appears in the workings, as the server's "Safety margin … lap(s) of fuel".

### Menu line

The tyre count gives way to the corners requested, in the order LF, RF, LR, RR:

| `tiresRequested` | The line                      |
| ---------------- | ----------------------------- |
| all four         | `Menu: 43.5 L · LF RF LR RR`  |
| some             | `Menu: 43.5 L · LF LR`        |
| none             | `Menu: 43.5 L · no tyres`     |
| null (unknown)   | `Menu: 43.5 L` (no tyre part) |

Fast repair and the menu check (fuel fill off, litres short) stay as they are.

### Repairs line

Under the menu line, shown whenever the menu line is (`menuKnown`).

| `repairLeft` | `optRepairLeft` | The line                         |
| ------------ | --------------- | -------------------------------- |
| 200          | 35              | `Repairs: 3:20 · +35 s optional` |
| 45           | 0 or null       | `Repairs: 45 s`                  |
| 0 or null    | 35              | `Repairs: none · +35 s optional` |
| 0            | 0               | `Repairs: none`                  |
| null         | null            | `Repairs: not known`             |

While the driver is out of the car the game reports neither, and the held repair time stands in (`Docs/Specs/hold-repair-time.md` §2), shown even though the rest of the menu is gone: `Repairs: ~8:10 · +18 s optional (estimated, last seen 2:10 ago)`, or `Repairs: required done · +13 s optional (estimated, …)`, or `Repairs: should be done (last seen 6:00 ago)` when the estimate has run out. A **Clear** button follows it for a signed-in user, with a question first; it records who cleared it in the Events feed (under Trouble & flags).

A time is `m:ss` from a minute up, and `N s` below one, rounded to the second.

### How this was worked out

Below the repairs line, a native `<details>` titled "How this was worked out":

- It lists the server's `recommendation.assumptions` as written, then each of `recommendation.missing` as `Missing: <input>`.
- It opens by itself while any input is missing; otherwise it starts closed. A user's open or close is kept while the plate is mounted, and then wins over the default.
- With neither assumptions nor missing inputs, it is not rendered.
- The separate `Missing:` line under the menu is removed: this list carries the missing inputs. When no recommendation can be made (`fuelNeeded` null), the list is open with them, so the plan still says why.

## 2. Code

### `pit-plan.utils.ts`

Pure functions, unit-tested:

- `tyreCorners(tires)`: `'LF RF LR RR'`, `'LF LR'`, `'no tyres'`, or null when unknown. `menuLine` uses it.
- `formatRepair(seconds)`: `'3:20'`, or `'45 s'`.
- `repairLine(service)`: the repairs line, per the table above.
- `workingsOf(rec)`: `{ items: string[]; missing: string[] }`, the missing inputs already worded `Missing: …`.
- `missingLine` is deleted, with its tests.

### `pit-plan.tsx`

In `PlanBody`:

- The repairs line under the menu line, inside the same `menuShown` condition.
- `Workings`, a small component in the same file: `<details open={open}>` with `open = userChoice ?? hasMissing`. Its `onToggle` records only a change the user made, since the browser also fires `toggle` when `open` is first set (as the Laps tab's stints do).

## 3. Tests

- **Utils (Vitest):**
  - `tyreCorners`: all four, some, none, null.
  - `formatRepair`: under and over a minute, rounding.
  - `repairLine`: each row of the table.
  - `workingsOf`: assumptions and missing inputs, each empty.
- **`pit-plan.test.tsx`:**
  - the two readouts, unchanged;
  - the menu line names the corners (expectations that said `4 tyres` change);
  - `Repairs: none`, and a repair time;
  - the workings: closed with nothing missing, open when something is, a user's toggle kept, absent when empty.

## 4. Delivery

On `feat/pit-plan-workings`, one commit per step, each green:

1. The helpers and their tests.
2. The Plan tab and its tests.
3. The screenshots (`spotter-desktop.png` and `spotter-phone.png`, taken again with `npm run e2e:screenshots -- --grep "Spotter Screenshots"`, since the Plan tab changes), and this spec's status and results. The same run retakes `spotter-laps-*.png`, which this change does not touch: they are kept only if they look different for a reason.

Suite 008 needs no change: it runs without telemetry, where the plan shows no figures.

Gates: `npm run build && npm run typecheck && npm run lint && npm run format:check`, `npm test`, and `npm run e2e` (desktop and phone).

## Results

| Check                                                | Result                                                                                                                                                                                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`, `typecheck`, `lint`, `format:check` | Pass                                                                                                                                                                                                                          |
| `npm test`                                           | Pass: Race Control 449 (the helpers and the Plan tab's new cases included)                                                                                                                                                    |
| `npm run e2e`, one worker, desktop and phone         | 9 passed                                                                                                                                                                                                                      |
| Suite 005                                            | Pass; `spotter-desktop.png` and `spotter-phone.png` looked at and committed                                                                                                                                                   |
| Suite 009, Pit Plan Repairs Screenshots (new)        | Pass; `spotter-repairs-optional-*` (5 min optional) and `spotter-repairs-*` (10 min required, 5 min optional) looked at and committed. The simulator gained `--repair-left` and `--opt-repair-left` (default 0) to stage them |

## Deviations

- **Optional repairs under a minute.** The repairs table's `+0:35 optional` contradicts the time rule (`N s` below a minute): 35 s reads `+35 s optional`.
- **Suite 008 needed one change.** Its last step checked that the Laps panel was gone by finding no `<details>` in the plate; the plan's workings are a `<details>` too. It now checks that the Laps tab panel is gone.
- **Fuel needed was dropped** after the first build. As a third readout it took its own row on desktop (about 758 L, eight and a half hours out) and drew the eye before Add, which is the figure the team acts on; it added little the plate did not already say. #51 asked for it; the safety margin it carried is still shown, in the workings.
- **The Laps screenshots were not retaken**: the run rewrote `spotter-laps-desktop.png` only by time, so it was restored.
