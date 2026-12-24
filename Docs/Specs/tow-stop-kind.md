# Design: a stop during a tow is a tow, not a repair

**Status:** Implemented (2026-12-23). The e2e suites were not run: the sandbox has no Docker or sign-in.
**Issue:** #54, "Verify and hold repair time from iRacing telemetry". Sub-project 4 of four, after the fixtures (`Docs/Specs/crash-fixtures-and-simulator.md`), the held repair time (`Docs/Specs/hold-repair-time.md`) and the inferred tow (`Docs/Specs/inferred-tow-detection.md`).
**Touches:** `packages/types` (`actualsOf`, a new stop kind), `apps/server` (the corrections route accepts the new kind), `apps/frontend` (the Race panel's tag and stop dialog), docs. No client, migration or Redis change. The new kind is additive, so no major version.
**Builds on:** `Docs/Specs/schedule-actuals.md` (RT1–RT5, T13), `Docs/Specs/schedule-incident-panel.md`, `Docs/Specs/schedule-corrections.md`, `Docs/Research/crash-telemetry.md`.

## Intent

A towed car sits on pit road for the whole tow wait, so the tow wait is itself a pit stop. `actualsOf` classes a stop as a repair when it outlasts the repair threshold, or the game showed more repair time than the threshold (RT2, RT3). A tow that waits past the threshold with nothing to repair (62 to 185 s were seen; the threshold defaults to 180 s) is therefore called a probable repair, and the Incident panel shows a Repair tile over the same span as the Tow tile.

This spec lets the schedule say what happened: a stop during a tow is a tow stop, and a repair only when there is evidence of one.

## Decisions

| Question                                          | Decision                                                                                                                                                                                                 |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How the schedule records it                       | A new stop kind, `tow`. `ordinary` would end the running period at the stop, and a stop that carries the same driver on must not (T13); a flag on `repair` would make `repair` sometimes mean no repair. |
| When a stop in a tow is not a repair              | When the game reported repair time as 0 for the whole stay (the stop's repair peak is exactly 0). That is our own car with the driver in it.                                                             |
| Cars where repair time is never reported (`null`) | Unchanged: a stop over the threshold is a probable repair, as today. The arrays cannot tell the tow wait from the repair (`Docs/Specs/inferred-tow-detection.md`).                                       |
| Out of scope                                      | The empty "expected back" during the tow wait, one merged "Tow and repair" tile for other cars, and the forecast. They stay as they are.                                                                 |

## Design

### 1. The rule (`packages/types/src/schedule-actuals.ts`)

A stop **overlaps a tow** when the stop's span (entry to exit, or to now while open) meets a tow's span (`input.tows`, confirmed or probable; an open tow runs to now).

The stop's kind, in order:

1. **driver change**, as now: the occupant just after the exit differs from the one before the entry.
2. **repair**, as now: it lasted longer than the threshold, or the repair peak exceeded it (RT2, RT3). One change: when the stop overlaps a tow and the repair peak is exactly 0, the duration alone no longer makes it a repair. A peak above 0 still does, confirmed as now.
3. **tow:** the stop overlaps a tow, and is not a repair or a driver change. It has no `repair` facts.
4. **ordinary**, otherwise.

The same holds for the stop under way that the session has not recorded yet (`inPit`).

- **Periods (T13).** A `tow` stop carries a period on across it when the same driver drives out, as a `repair` stop does, and holds the last period running while it is under way and for the seconds after its exit (the `HOLD_*` rules). Both places that test `kind === 'repair'` test for either kind.
- **Corrections (RT8).** The stop dialog offers Tow beside Ordinary, Driver change and Repair, and the corrections route accepts it (`ACTUAL_STOP_KINDS` feeds it). "It was not a repair" on a stop that overlaps a tow sets `tow`, else `ordinary`. Setting `tow` by hand clears any `change` and `repair`, as setting `ordinary` does.
- **Incidents.** A tow stop is not a repair evidence, so the incident carries the Tow tile only. It ends when the tow does (and by the existing joining, with trouble after it). A repair stop after the tow still joins it as now.

### 2. What follows from it

- **Incident panel.** A tow with nothing to repair shows Detected, Tow and Back on track. The Repair tile appears only with a repair.
- **Race panel.** The stop's tag reads `Tow` for the new kind (`stopTag`), and the stop dialog's label is "Tow". Incident titles are unchanged.
- **Plan matching.** The schedule matches periods to slots by order (T12), so a `tow` stop that carries the driver on neither adds a slot nor ends one, as a repair does.
- **Contracts.** `ActualStopKind` gains `tow`. An older web app reading a newer server shows no label for it; `stopTag` already falls back to `Stop`. Nothing in `Docs/Specs/contracts/` lists the kinds.

### 3. Tests

- **`packages/types` (`schedule-actuals.test.ts`):**
  - a stop over the threshold, inside a tow, with the repair peak 0: `tow`, no repair, and the incident has a tow and no repair;
  - the same with the peak `null`: a probable repair, as now;
  - the same with a peak above the threshold: a confirmed repair;
  - a stop over the threshold with no tow and the peak 0: a probable repair, unchanged (RT2);
  - a short stop inside a tow: `tow`;
  - a driver change inside a tow: `driver_change`;
  - the period carries on across a `tow` stop for the same driver and ends for another;
  - a correction to `tow`, and "not a repair" on a tow stop;
  - the stop under way (`inPit`).
- **Server:** the corrections route accepts `tow`.
- **Frontend:** `stopTag` and the dialog's options; the Incident panel with a tow and no repair (no Repair tile).
- **Real data:** `tow-no-repair` and `tow-repair` through the actuals input, built from the fixtures' stops, tows and repair peaks as the engine reports them: the first gives a `tow` stop and an incident with no repair, the second a repair. Replay of the pit stop and the peak is through the real `StrategyEngine`, as `strategy-engine.fixtures.test.ts` does; the tows come from the `CarStatusTracker` replay of sub-project 3.
- **E2E:** suite 009, "Spotter Sees A Tow With No Repair" (`apps/frontend/e2e/UserWorkflow/009-SpotterSeesATowWithNoRepair.ts`), on the simulator's `--accident-kind tow-no-repair` with a 60 s tow over a 50 s threshold: the Incident panel shows the Tow tile and never a Repair tile, the open stop is a `tow` stop once it outlasts the threshold, and the recorded stop is one too. It attaches a screenshot of the panel to the report. It runs before suites 010 and 011: their repair stops, within 10 minutes, would join its incident. Suite 010 covers a tow with a real repair and must still pass. Neither can run in the sandbox.

## Out of scope

- The "expected back" during the tow wait (`PlayerCarTowTime` is only known for our own car), and a merged "Tow and repair" tile for other cars.
- Anything in the forecast or the cost bar.
- A repair on a car whose repair time is never reported: it reads as a long tow, or a probable repair when over the threshold.

## Risks

- **Our own car only.** The known-zero rule rests on the game reporting 0 while the driver is in the car, which the recorded runs show (`PitRepairLeft` reads 0 until the repair starts). A driver who leaves the car during the stay gives a peak above 0 once the repair starts, or `null`, which keeps today's rule.
- **A repair after a long tow wait.** The peak turns above 0 when the repair starts, so the stop becomes a repair then, and not before.
- **A new kind in a stored correction.** Corrections store the kind as a string, so older rows are unaffected.

## Done when

- A tow-only stop on our own car is a `tow` stop with no Repair tile, the period carries on across it, and every other case is classed as before.
- The stop dialog, the tag and the corrections route know the kind.
- `npm run build && npm run typecheck && npm run lint && npm test` pass (the server's two `listen EPERM` failures are the sandbox's).
