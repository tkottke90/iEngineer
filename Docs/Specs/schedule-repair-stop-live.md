# Design: a repair stop, steady while it runs

**Status:** implemented 2026-12-22, on `feat/schedule-incident-panel`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` RT3, RT7, T13, A6b.
**Builds on:** `Docs/Specs/schedule-actuals.md` (stops, running periods), `Docs/Specs/schedule-forecast.md` (the slot under way), `Docs/Specs/schedule-incident-panel.md` (the accident scenario, which found these).
**Scope:** `packages/types` (`actualsOf`), `apps/server` (the strategy engine, the actuals service's live state), `apps/frontend` (`ScheduleSetup`), docs. No contract, payload or migration change.

## Intent

The accident scenario (suite 010) showed Race Control's Incident panel losing and regaining its Repair tile while the car sat in its stall, and the race going off plan for the length of the stop. The panel showed what it was given; the record under it changed from fetch to fetch. Four causes, each fixed here:

1. A stop under way was a repair only while the game's repair time **left** (counting down) exceeded the threshold, or once the stop outlasted it. A 60 s repair under a 50 s threshold passed for 10 s, failed for 40 s, then passed again. RT3 classes a stop as a repair "as soon as" the game reports more repair time than the threshold; it does not stop being one as that time counts down.
2. At the pit exit the stop under way leaves the live state before the recorded stop is written, so for one fetch the car had no stop at all.
3. A stint closes at its pit entry (RT9), so while the car is in the pits no period is running: the forecast ended the slot at the entry and started the next one at once ("ahead of plan −44 min", off plan). T13 says a repair the same driver carries on from does not end the period; until the car leaves, that is still the likely outcome.
4. The page fetched the actuals, then the forecast, and rendered between them: new actuals with the old plan state.

## Decisions

| Question                                  | Decision                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which repair time classes a stop (RT3)    | The most the game showed during the stop. The time shown on the panel and the expected return stay with the time left now.                                                                                                      |
| Where the most is kept                    | The strategy engine, which already reads the repair time at entry: it keeps the largest value seen while on pit road. The recorded `repair_left_at_entry` takes it, so a session frame that lags the entry no longer records 0. |
| How the exit gap is filled                | The live state also carries the stop the strategy engine recorded last; `actualsOf` adds it when the database does not have it yet (same entry time).                                                                           |
| Which stops hold the period running (T13) | A repair stop the period's last stint ended at, while it is under way and for 60 s after its exit with no stint recorded after it. An ordinary stop still ends the period (unchanged).                                          |
| A repair that ends in a driver change     | Held while under way (the driver change is not known before the exit), then ends the period as today.                                                                                                                           |
| How the page loads the race               | One single-flight load fetches the actuals and the forecast together and applies both in one batch. A correction's answer waits for its forecast and lands with it.                                                             |

## 1. The repair test (`packages/types/src/schedule-actuals.ts`, the strategy engine)

- `ActualsInput.live.inPit` gains `repairPeakS: number | null`: the most repair time the game showed during this stop.
- A stop under way is a repair when `durationS > threshold` or `(repairPeakS ?? repairLeftS ?? 0) > threshold`. `repair.leftS` stays `repairLeftS`; certainty is confirmed when the peak is above 0.
- A recorded stop is tested on its `repairLeftS` as today; that value is now the peak.
- `StrategyEngine`: while the car is on pit road, `pit.repairLeft` and `pit.optRepairLeft` take the largest session value seen. `openPit()` answers the stop under way (`enteredAt`, `repairLeft`), `lastPitStop()` the last recorded one. `PitStopRecord.repairLeftAtEntry`'s comment says what it now holds.

## 2. The exit gap (`actuals-service.ts`, `actualsOf`)

- `ActualsInput.live` gains `lastStop: ActualsStopInput | null`: the strategy engine's last recorded stop, as the database would hold it.
- `actualsOf` adds it to the stops when none has its `enteredAt`. Once the record is written the two are the same and one is dropped.
- `ActualsService.live` answers `lastStop` whether or not the car is on pit road, and `inPit.repairPeakS` from `openPit()`.

## 3. Holding the period (`actualsOf`)

- After the periods are built: the last period whose final stint ended within 10 s of a repair stop's entry, where that stop is under way or exited less than 60 s ago, and no later stint exists, is `running` with `endedAt: null`.
- The forecast then treats it as the slot under way: its end waits for the repair time left (RT7), and the next slot starts after it.
- When the exit's new stint is recorded, T13's join (repair, same driver) keeps one period; a driver change opens the next, as today.

## 4. One load for the race (`apps/frontend/src/models/schedule-setup.model.ts`)

- `#loadRace` fetches `getScheduleActuals` and `getScheduleForecast` at once and sets `actuals`, `forecast` and `forecastStale` in one `batch`. One load at a time; asking during one queues exactly one more. A failed half keeps what is shown (the forecast marked stale), as each loader does today.
- `#applyActuals` (a correction) applies its answer only together with a fresh forecast, in one batch.
- `loadForecast` stays for the changes that move only the plan.

## 5. Testing

- **`packages/types` (Mocha):** a stop under way stays a repair as its time left drops below the threshold, with `leftS` the time now; a recorded stop with a peak above the threshold is a repair; the last recorded stop fills the exit gap and is not doubled once written; a period is held running during a repair stop it ended at and for 60 s after the exit, not after a later stint, not for an ordinary stop. The forecast needs no change: its slot under way already waits for the repair time left (RT7) once the period is running.
- **Server (Mocha):** the strategy engine keeps the largest repair time over the stop (a session frame of 0 at entry, then 60); `openPit` and `lastPitStop`; `ActualsService` passes `repairPeakS` and `lastStop`.
- **Frontend (Vitest):** `ScheduleSetup` applies actuals and forecast in one render (a component reading both never sees new actuals with the old forecast); a correction waits for its forecast.
- **E2E:** suite 010 runs again; the recording shows the Repair tile lit from the stall to the exit, the race on plan throughout, and Now and Next once the car is back. Its step 4 also checks the race strip still reads on plan.

## 6. Docs

- `schedule-actuals.md`: the repair rule (the most repair time seen), the live last stop, the held period.
- `schedule-forecast.md`: the slot under way during a repair stop.
- `schedule-incident-panel.md`: the findings link here.

## Results

- `actualsOf` classes a stop on the most repair time shown (`live.inPit.repairPeakS`, or the recorded peak), adds `live.lastStop` until the database has it, and holds the last period running through a repair stop it ended at. 190 `packages/types` tests pass.
- `StrategyEngine` keeps the largest repair time over the stop and answers `openPit()` and `lastPitStop()`; `ActualsService.live` passes both on.
- `ScheduleSetup` loads the race through one queue that fetches what is asked together and applies it in one batch; `loadActuals` is gone. 1940 frontend tests pass.
- Suite 010 passes and checks the race strip reads On plan during the repair. Read once a second over the run: the plan stays on, slot 5 stays running, the stop is a repair from the stall to the exit, and the incident ends once, with its repair. The recording shows the Repair tile lit to the exit, then Now and Next.
