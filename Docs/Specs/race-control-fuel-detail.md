# Design: fuel detail in Race Control

**Status:** Implemented 2026-12-22 on `feat/fuel-detail`, with the results at the end. Closes #50.
**Scope:** `apps/frontend` only: the Driver view's Fuel readout and the Pit plan's Fuel section. No server or contract changes.
**Builds on:**

- `Docs/Specs/race-control-driver-view.md` (the Driver view);
- `Docs/Specs/race-control-pit-plan.md` and `race-control-pit-plan-workings.md` (the Pit plan);
- `Docs/Specs/unknown-is-null.md`.

Data: `StrategySnapshot.fuel` (`FuelAnalysis`, `packages/types/src/analysis.ts`) from the dashboard feed, already in the browser.

## Intent

Race Control shows the fuel level, the average use per lap and the laps of fuel left, but nothing that says how far to trust them. An average from two laps looks the same as one from twenty, and a heavy last lap goes unnoticed. The retired hub showed the last lap's fuel, the tank and how full it is, and the estimate's confidence. This brings them back, split by role:

- **the driver** gets what reads at a glance: the tank gauge and the last lap beside the average;
- **the spotter** gets the trust detail: the level against the capacity, the last lap against the average, and the confidence with the laps behind it.

## Decisions

| Question                  | Decision                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Where                     | Both: the Driver view's Fuel readout (gauge, last lap) and the Pit plan's Fuel section (level of capacity, last lap, confidence). |
| A heavy last lap          | Shown beside the average, not flagged.                                                                                            |
| Laps left from the clock  | Not repeated: the session bar already reads `~244 laps`, and the Pit plan's workings say the laps left are estimated.             |
| Laps behind the average   | The confidence line gives the green-flag laps counted; the workings already name the averaging window.                            |
| Where the wording is made | One set of pure helpers, so both views say the same thing.                                                                        |

## Non-goals

- Warning on a heavy last lap (a leak, a setup change): left to the reader.
- Repeating what is already shown: the laps-left estimate and the averaging window.

## 1. What shows

### Driver view: the Fuel readout

```
FUEL
31.4
[██████░░░░░░]
L · 3.10/LAP · LAST 3.22
```

- **The gauge** shows `level / tankCapacity`, clamped to 0–1, as a thin bar between the value and the sub-line.
  - It has `role="meter"`, with `aria-valuenow` as a percentage and the label `Fuel 31.4 of 104 L`.
  - It is styled like the Stint plate's progress bar.
  - It is not rendered when the level or the capacity is unknown.
- **The sub-line** gains `· last 3.22` (`perLapLast`, two decimals) after the average.
  - That part is left out while there is no last lap.
  - The `est.` label and the no-telemetry text stay as they are.

### Spotter: the Pit plan's Fuel section

Two lines above the settings summary (`Nothing set for this car and track · edit`):

```
31.4 of 104 L · 3.10/lap · last 3.22
Confidence high · 12 green-flag laps
```

**The first line** joins with `·` whichever parts are known:

- the level: `31.4 of 104 L`, or `31.4 L` with no capacity, or left out with no level;
- the average: `3.10/lap`;
- the last lap: `last 3.22`.

With none of them known, the line is not rendered.

**The second line** is the first rule that applies:

| When                                  | The line                                   |
| ------------------------------------- | ------------------------------------------ |
| `perLapSource === 'configured'`       | `Fuel per lap set for this car and track`  |
| `source === 'estimated'`              | `Confidence low · estimated level`         |
| `confidence === 'none'` (no laps yet) | `Confidence: none yet`                     |
| otherwise                             | `Confidence <level> · N green-flag lap(s)` |

N is `validLaps`, every green-flag lap counted towards fuel. The average uses the last five of them; the workings say so. The confidence is the server's: high from five laps, medium from three, low from one (`confidenceFor`, `apps/server/src/entities/strategy-engine.ts`). The line says "lap" for exactly one.

Unknown values are left out or shown as `—`, never 0.

## 2. Code

### `routes/race-control/driver-view.utils.ts`

Pure functions of `FuelAnalysis`, unit-tested:

- `tankFraction(fuel): number | null`: the level over the capacity, clamped to 0–1. Null when either is unknown.
- `lastLapPart(fuel): string | null`: `'last 3.22'`, or null.
- `fuelLevelLine(fuel): string | null`: `'31.4 of 104 L'`, `'31.4 L'`, or null.
- `confidenceLine(fuel): string`: per the table above.

### `routes/race-control/driver-view.tsx`

- `Readout` takes an optional `meter: { fraction: ReadonlySignal<number | null>; label: ReadonlySignal<string> }`, drawn between the value and the sub-line when the fraction is not null. Position, Delta and Pit in pass none.
- `HeroRow` gives the Fuel readout its meter, and adds `lastLapPart` to its sub-line.

### `routes/race-control/pit-plan.tsx`

`FuelSection` renders the two lines above its settings summary, from the strategy it already receives.

## 3. Tests

- **Helpers (Vitest):**
  - `tankFraction`: a normal level, a level above the capacity (clamped), and each value unknown.
  - `lastLapPart`: known and unknown.
  - `fuelLevelLine`: with and without the capacity, and no level.
  - `confidenceLine`: configured, estimated, none, one lap, and several laps at each level.
- **`driver-view.test.tsx`:**
  - the sub-line with and without the last lap;
  - the gauge's `aria-valuenow` and label;
  - no gauge without a capacity.
- **`pit-plan.test.tsx`:** both Fuel lines, the configured wording, and the line left out when nothing is known.

## 4. Delivery

On `feat/fuel-detail`, one commit per step, each green:

1. The helpers and their tests.
2. The Driver view and the Pit plan, with their tests.
3. The screenshots and this spec's status and results.
   - `spotter-desktop.png` and `spotter-phone.png` are taken again (`npm run e2e:screenshots -- --grep "Spotter Screenshots"`), since the Fuel section changes.
   - The same run retakes `spotter-laps-*.png`; they are kept only if they look different for a reason.

Gates:

- `npm run build && npm run typecheck && npm run lint && npm run format:check`;
- `npm test`;
- `npm run e2e -- --workers 1`, desktop and phone. No suite checks fuel text, but all of them run.

## Results

| Check                                                | Result                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`, `typecheck`, `lint`, `format:check` | Pass                                                                                                                                |
| `npm test`                                           | Pass: Race Control 459, the helpers, the gauge and the Fuel lines included; `HeroRow` still does not re-render on a push            |
| `npm run e2e`, one worker, desktop and phone         | 9 passed                                                                                                                            |
| Suite 005                                            | Pass on its second run; `spotter-desktop.png` shows `60.5 of 104 L · 3.10/lap · last 3.10` and `Confidence low · 2 green-flag laps` |

- **No deviations from the design.** The test fixtures for the Driver view and the Pit plan gained the `FuelAnalysis` fields the helpers read; the real snapshot always carries them.
- **A Driver view screenshot was added**, in suite 005 after the Laps shot: `driver-desktop.png` and `driver-phone.png` show the tank gauge and `L · 3.10/lap · last 3.10`.
- **`spotter-phone.png` does not reach the Fuel section**: the phone shot ends at the Pit plan's menu line.
- **Suite 005 timed out once** waiting for the Pit plan to have fuel per lap, right after a full e2e run, and passed when run again. Its drive's first laps do not count for fuel (a partial lap, a yellow, an incident), so the wait is close to its 90 s limit on a busy machine. That is separate from this change.
