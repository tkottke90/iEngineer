# Crash, tow and repair telemetry: what iRacing reports

**Status:** Findings from the first staged runs (2026-12-23). Runs 1 to 7 are analysed; run 8 (an AI car crashing) and the optional run 9 are not done.
**Issue:** #54, "Verify and hold repair time from iRacing telemetry".
**Method:** `Docs/Specs/crash-telemetry-capture.md`. The runs followed `Docs/Research/crash-telemetry-runbook.md`; the recordings, `.ibt` files, extracts and reports are in `runs/` (gitignored).
**Setup:** an offline AI race, incident limit off, full damage model, the player's own recorder at the racing PC. Each run is a Redis recording of both telemetry streams (`--full`) and an `.ibt` of the same drive.

Two views are compared throughout. **Direct** is the player in the car, from `PlayerCar*`, `PitRepairLeft`, `PitOptRepairLeft`, `PlayerCarInPitStall` and `Speed`. **Inferred** is one car's `CarIdx*` entries alone, which is all there is for a teammate driving, another car, or a replay. Times are seconds into the recording.

## Summary

1. A **tow** is the game moving the car into its pit stall. The car does not drive or fly there: `CarIdxTrackSurface` goes from 3 (on track) to 1 (in stall), either at once or through -1 (not in the world) for about 0.2 s. It never passes 2 (approaching the pits), which every stop the car drives to does.
2. **`PlayerCarTowTime`** is in seconds and counts down at 1.0 per second, starting the moment the car arrives in its stall. The car waits in the stall for it. In these runs it started between 62 and 185 s.
3. **`PitRepairLeft`** is in seconds and counts down at 1.0 per second, but only once the car is in its stall (never on track or on pit road). After a tow it starts when the tow time reaches 0. It was 375 s (one repair step) or 750 s (two).
4. **`PitOptRepairLeft`** is in seconds too, but it runs after the required repair. It sits at its start value through the tow wait and the repair, then counts down at 1.0 per second. The car leaves the stall about 1 s after it reaches 0, so the stall dwell is the tow, plus `PitRepairLeft`, plus `PitOptRepairLeft`.
5. A **tow is the driver's choice**: they can stay in the car and be towed (`IsOnTrack` stays true), or press ESC and get out (it goes false). The car can sit where it stopped for as long as the driver likes first (up to 40 s in these runs), so contact and tow are not close in time.
6. **What the client sends depends on whether the driver is in the car.** While `IsOnTrack` is false for over 1 s (the driver pressed ESC, or is in the garage), the live stream drops from 290 fields to 46 and the session stream from 56 to 16. `PitRepairLeft`, `PitOptRepairLeft`, `PlayerCarInPitStall` and `Speed` go, but `PlayerCarTowTime`, the incident counts and the `CarIdx*` arrays stay. The counters keep running unseen. See "In the car and out of it".
7. **In the lobby the client sends nothing.** Runs 1 and 4 have gaps of up to 318 s with no entries on either stream, inside tows and repairs.
8. From the **inferred** view alone, the arrival in the stall, the stall's end and the rejoin are found to within about 1 s of the direct view. The tow's end and the repair's start and end are not visible: the tow wait and the repair both happen with the car stationary in its stall.
9. **A spin** (surface 3 to 0 and back, with or without an incident point) and **a normal stop** (15 s in the stall) look nothing like the above and raise no false incident in the inferred view.

## The sequence, from run 1

A hard wall hit with a tow and a full repair (incident 1; the other tows in run 1 follow the same shape):

| Time (s) | Event                    | Fields                                                                                                                                             |
| -------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 199.2    | Contact                  | `PlayerCar*IncidentCount` 0 to 4. A second hit at 235.5 raised it to 8.                                                                            |
| 239.9    | Stopped                  | `Speed` below 1.5 m/s on track. Inferred: 240.2.                                                                                                   |
| 251.9    | Out of the world         | `CarIdxTrackSurface` 3 to -1.                                                                                                                      |
| 252.1    | In the stall, tow starts | Surface -1 to 1, `PlayerCarInPitStall` true, `PlayerCarTowTime` 149.9 (the tow starts here, not when the driver chose it). `IsOnTrack` goes false. |
| 252.5    | On pit road              | `CarIdxOnPitRoad` true (the 15 Hz stream, so up to 0.4 s late).                                                                                    |
| 402.0    | Tow ends                 | `PlayerCarTowTime` 0 (it reached 0.06 at 401.9).                                                                                                   |
| 402.2    | Repair starts            | `PitRepairLeft` 375, `PitOptRepairLeft` 17.9 (held while the repair runs). The pit menu only showed a time from here.                              |
| 776.8    | Repair ends              | `PitRepairLeft` 0.                                                                                                                                 |
| 794.6    | Optional repair ends     | `PitOptRepairLeft` 0.                                                                                                                              |
| 795.5    | Out of the stall         | `PlayerCarInPitStall` false. Inferred: 796.1.                                                                                                      |
| 796.0    | Approaching the pits     | Surface 1 to 2.                                                                                                                                    |
| 811.1    | Off pit road             | `CarIdxOnPitRoad` false.                                                                                                                           |
| 811.6    | On track                 | Surface 2 to 3. Inferred rejoin: 811.6.                                                                                                            |

The car sat in its stall for 544 s: 150 s of tow, 375 s of repair, 19 s until the optional repair finished. Of that, 38 s has no entries (the largest gap is 8.9 s).

## Signal reference

### `PlayerCarTowTime`

- Unit: seconds. Fall rate 1.000 per second in every tow (0.97 to 1.005 where the run ended early). Smallest step 0.05 s (the live stream), 0.017 s in the `.ibt`. Never negative, never rose within a tow.
- Starts at the stall arrival, not at contact or the driver's choice. Start values: 149.9, 97.9, 138.5, 182.4, 62.6, 92.2, 181.7 (run 1), 178.4 (2), 160.9 (4), 179.2 and 185.1 (5), 133.9 (7). What sets the length is not known: it may depend on where the car stopped.
- The client sends it while `IsOnTrack` is false, so the game dropping the car out of the world does not hide it.
- The `.ibt` holds it only if logging was running and the driver was in the car at the time (run 5, and the first tow of run 1).

### `PitRepairLeft`

- Unit: seconds, counting down at 1.0 per second (1.001 to 1.002 measured). 375 s for a hard hit, 750 s after a second one. Smallest step 0.3 s on the 15 Hz stream.
- Reads 0 before the repair, on the pit road and in a tow wait, and is absent only when the driver is out of the car. Run 4, where the driver drove to the pits with damage, never showed a value above 0 on track or on pit road, and read 375 s about 1 s after the stall arrival. This matches the driver's note of "0:00" before the pits and "6:14" in the stall.
- After a tow it starts when the tow ends (run 1: 402.0 and 402.2).
- A tow can come with no repair: in run 5 a 179 s tow ended and the car left, and `PitRepairLeft` never rose above 0.
- Missing is not 0: see "Irregularities".

### `PitOptRepairLeft`

- Unit: seconds, counting down at 1.0 per second (0.96 to 1.0 measured), but only after the required repair, so it looks slow if averaged over the whole stall. Start values: 17.9, 14.7, 42.9 (run 1), 53.3 (run 2), 14.9 (run 4).
- It holds its start value from the moment the repair starts, through the repair, then counts to 0: run 1 held 17.9 from 402.2 s, `PitRepairLeft` reached 0 at 776.8 s, and `PitOptRepairLeft` reached 0 at 794.6 s (17.8 s). In the 750 s repair, 42.9 s of optional repair followed (3519.7 to 3562.5 s).
- It reads 0, not absent, before any repair (the tow wait, the pit road). In run 2 it started at 53.3 on arrival in the stall, held for about 42 s, then counted; `PitRepairLeft` stayed 0. Why it held is not known.
- The car leaves the stall about 1 s after it reaches 0: 794.6 against 795.5, 1818.1 against 1818.8, 702.8 against 704.2, 352.8 against 353.5.

### Incident points (`PlayerCarMyIncidentCount`, `…TeamIncidentCount`, `…DriverIncidentCount`)

- The three counts rise together. A hard wall hit added 4 (runs 1 and 4, and a second hit within 36 s added 4 more). A hit on pit road added 2 (run 2), so did the contact before run 5's tow. A spin added 2, and a further spin 1 (run 6). Light contact added 1 (run 7). A hit on an AI car at the "4x" setting added 4 and caused no stop, tow or repair (run 3).
- A rise does not mean a tow or a repair, and a tow does not need a rise: run 1 had a tow at 2049 s where the count did not change.

### Track surface (`CarIdxTrackSurface`) and pit road

- A stop the car drives to: 3, then 2 (approaching), 1 (in stall), 2, 3. `CarIdxOnPitRoad` is true from the approach until the car is off pit road, about 15 s after leaving the stall.
- A tow from the track: 3 to 1 directly, or 3 to -1 to 1. `CarIdxOnPitRoad` follows 0.4 s later.
- A car released from the stall without a tow wait or a drive: in run 1 the tow at 883.6 s ended after 35 s of a 97.9 s timer with surface 1 to 3 directly. The cause is not known.
- Leaving the world from the stall: in run 1 at 2392.4 s, 1 to -1 for 1.8 s, then 3.
- A spin: 3 to 0 and back to 3 within 2 to 6 s (run 6), with no stop long enough to be an incident.

### Pit stall and the stop

- `PlayerCarInPitStall` is true from the arrival (a tow arrives with the tow timer) until the car leaves. `PitstopActive` is false during a tow wait and goes true when the repair starts (for a stop the car drove to, on arrival), until the car leaves.
- A normal stop (run 7, fuel and tyres) is 15 s in the stall, and `PitRepairLeft` and `PitOptRepairLeft` stay 0.
- The car leaves the stall 1 s after `PitOptRepairLeft` reaches 0: 16 to 19 s after `PitRepairLeft` reaches 0 for the 375 s repairs (optional repairs of 14.9 to 17.9 s), and 43 s after the 750 s one (42.9 s).

## In the car and out of it

`IsOnTrack` is true while the driver is in the car, the pit stall included, and false in the lobby, the garage, or the moment after pressing ESC. The Tauri client stops sending the "Car scope" fields once it has been false for 1 s (`publisher_task.rs`, `InCarGate`), so a recording shows two field sets:

|                | In the car | Out of the car                                                                                                                                                                                                            |
| -------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live stream    | 290 fields | 46: the clock and session fields, `IsOnTrack`, `PlayerCarIdx`, `PlayerCarTowTime`, `PlayerCarMyIncidentCount`, `PlayerCarTeamIncidentCount`, the `CarIdxLapDistPct` and `CarIdxTrackSurface` arrays and the camera fields |
| Session stream | 56 fields  | 16: the `CarIdx*` arrays (including `CarIdxOnPitRoad`) and the session clock                                                                                                                                              |
| Gone when out  |            | `PitRepairLeft`, `PitOptRepairLeft`, `PitSvFlags`, `PlayerCarInPitStall`, `PitstopActive`, `OnPitRoad`, `Speed`, `PlayerCarDriverIncidentCount`, fuel, tyres, laps                                                        |

The direct view is blind to a repair while the driver is out of the car. The tow time and the incident counts still arrive, and the inferred view is unaffected, since it uses only the arrays.

Out-of-car periods in the runs, from the `IsOnTrack` edges:

| Run, time (s)                                     | Out for                     | What happened                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 251.9                                          | 18 s                        | Out of the car at the tow's start. The timer ran meanwhile: 149.9 at the arrival, 132.1 when the driver was back.                                                                                                                                                         |
| 1, 702.6                                          | 5 s                         | Out of the car during the 375 s repair. `PitRepairLeft` read 73.2 before and 68.6 after: the repair kept counting at 1.0 per second, unseen.                                                                                                                              |
| 1, 883.6                                          | 35 s                        | Out for the whole short tow (a 97.9 s timer, last seen at 90.4 s). 27.7 s of it, 891.1 to 918.8 s, has no entries at all; the data resumes with the timer at 0 and the car on the track (surface 3).                                                                      |
| 1, 1290.4                                         | 2.6 s                       | A brief exit; the driver was back in the stall during the tow, and the 375 s repair was seen in full.                                                                                                                                                                     |
| 1, 2048.9                                         | 345 s                       | Out of the car with the tow running (182 s timer, last seen at 160.2 s at 2074.2 s). Then 318 s with no entries at all; the data resumes at 2392.4 s with the timer at 0 and the car out of the world, and on the track at 2394.2. Whether there was a repair is unknown. |
| 1, 2417.2                                         | 13.5 s                      | A 62.6 s tow timer seen at 60.7 s at 2419.1, then the car out of the world from 2420.1 s, and a 7.6 s gap before it is on the track at 2430.7.                                                                                                                            |
| 2, 477.2; 4, 850.3; 5, 470.9; 7, 620.9; 1, 3893.0 | to the end of the recording | A tow at the very end of the run.                                                                                                                                                                                                                                         |
| 1, 2677.5; 5, 172.5                               | none                        | Tows with the driver in the car throughout, so every field was sent. These are the tows to build the direct fixtures from.                                                                                                                                                |

Before the car is entered the recording starts out of the car too: 5 s, 79.9 s (run 2, the lobby), 27.6 s, 3 s and 2.4 s.

"Tow" and "Get Out" are visible here. A tow the driver stays in the car for leaves `IsOnTrack` true. Leaving the car (ESC) sets it false, usually at the time of the tow, and it comes back when the driver does.

### Gaps: no entries at all

Some stretches have no entry on either stream, which is not the reduced field set. The client publishes nothing while iRacing has no live session for it, which is the driver in the lobby (`update_suppression`, `publisher_task.rs`). The cause of these particular gaps is not confirmed. Run 1 has 11 over 2 s, the largest 2074.2 to 2392.4 s (318 s) during a tow, and 891.1 to 918.8 s (27.7 s); run 4 has 4.7 s and 26.2 s during its 375 s repair (530.1 to 561.5 s). Runs 2, 3, 5, 6 and 7 have none. A car "in its stall" across a gap was not observed there: the report shows how much of each stall dwell has no entries.

## Detection rules

### Direct (the player in the car)

The signals below need `IsOnTrack` true. While it is false, only the tow time and the incident counts are available (see above); use the inferred rules for the repair.

| Scenario               | Signal                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accident               | `PlayerCar*IncidentCount` rises. Not enough alone: a spin also raises it. Count it as a crash when `Speed` then stays below 1.5 m/s, or a tow or a damaged stop follows.                                        |
| Towed                  | `PlayerCarTowTime` rises above 0. Ends when it returns to 0, or when the car leaves the stall first.                                                                                                            |
| Under repair           | `PlayerCarInPitStall` true and `PitRepairLeft` above 0 (not before the stall). Ends when `PitRepairLeft` reaches 0. The car is not ready until `PitOptRepairLeft` is also 0 and `PlayerCarInPitStall` is false. |
| Repaired and rejoining | `PlayerCarInPitStall` false, then surface 2, off pit road, surface 3 with `Speed` above 5 m/s. About 16 s from stall out to track in these runs.                                                                |

### Inferred (`CarIdx*` for one car)

| Scenario               | Signal                                                                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accident               | The car, moving, stops on track (`Speed` derived from `CarIdxLapDistPct`, under 1.5 m/s for 3 s), or it appears in its stall without passing the pit approach.                                                                                         |
| Towed                  | The car goes from the track into its stall without surface 2 (`CarIdxTrackSurface` 3 or 0 or -1 straight to 1). The tow's end is not visible.                                                                                                          |
| Under repair           | A stall dwell longer than a normal stop (90 s in the report, against 15 s for a normal stop here). After a tow it is the tow wait and the repair together. For a car that recovered and then pitted within five minutes, the long dwell is its repair. |
| Repaired and rejoining | Surface 1 to 2 to 3, `CarIdxOnPitRoad` false, and moving on track for 2 s. Agrees with the direct view to within 1 s on these runs.                                                                                                                    |

The tuned rules are `inferIncidents` and `linkPitRepairs` in `scripts/lib/scenario-analysis.mjs`. Against the direct view in run 1: stopped 0.3 to 0.7 s late, stall in 0 to 1.1 s, stall out 0 to 0.7 s late, rejoin 0.5 to 0.6 s late. A hit that never stops the car (run 1 incident 5, run 3) is not seen, and should not be.

## Irregularities

- **Absent is not zero.** Whenever the driver is out of the car (next section), `PitRepairLeft` and `PitOptRepairLeft` are missing from the entries, and the count resumes where it should be. Code that reads a missing `PitRepairLeft` as 0 would end a repair early. The report script did, until this was fixed.
- **The recordings are slower than the contract says.** Live entries arrive about 12 per second and session entries about 3 per second, not 60 and 15. The publisher's own timestamps are 60 to 80 ms apart, so it is not the recorder dropping them evenly. Why is not known. Times in this document are good to about 0.1 to 0.3 s for that reason.
- **Tows that end early.** Three tow timers stopped long before 0: 90.4 of 97.9 s (run 1, 891 s), 160.2 of 182.4 s (2074 s) and 60.7 of 62.6 s (2419 s). Each is followed by the driver being out of the car or a gap, so the timer's end is not seen. The tow time only reached 0 in view for tows with the driver in the car (402.0, 1428.8, 2769.8, and run 5's 351.8 s).
- **`.ibt` against Redis.** The `.ibt` misses the tow time and repair time for any period the driver was out of the car (runs 2 and 4). It never has the `CarIdx*` arrays.
- **`IsInGarage`** is not in these `.ibt` files, so the extractor skips it.

## What this means for the application

From reading the code, not from running these recordings through it. Each point needs a test against a fixture before anything is changed.

- **Confirmed tows are right.** `LiveProcessor` emits `hero:tow` from `PlayerCarTowTime`, which these recordings support.
- **The repair peak is right.** `StrategyEngine.trackPit` keeps the most `PitRepairLeft` seen on pit road, which suits a time that only appears in the stall. It must not take an absent field for 0.
- **Inferred towing missed most tows, and now finds them** (`Docs/Specs/inferred-tow-detection.md`). `CarStatusTracker` called a car towing only if it left the world (-1) from the track, and seven of the twelve tows in these runs went from the track to the stall with no -1. It now also reads a car that arrives in its stall without passing the pit approach as towed, until it leaves the stall. The schedule then calls a stop that meets a tow a tow stop, not a repair, when the game reported no repair time (`Docs/Specs/tow-stop-kind.md`).
- **A tow with no damage reads as a repair.** A stop longer than the repair threshold (default 180 s) is classed a repair, "probable" when no repair time was seen (`packages/types/src/schedule-actuals.ts`). Run 5's tow had no repair.
- **"Expected back" is empty during the tow wait.** It uses the repair time left, which is 0 until the tow ends. The repair after it was 375 s, so the first 60 to 185 s have no estimate.
- **The repair time disappears when the driver leaves the car, and is now held** (`Docs/Specs/hold-repair-time.md`). This is the client's in-car gate, by design, and matches your note that the iEngineer UI lost the repair times when you exit: the counter keeps running unseen at 1.0 per second, so the last `PitRepairLeft` minus the time since it was last seen is a good estimate (run 1: 73.2 became 68.6 over 4.7 s). It is not possible when the last value was never seen, as in run 1 at 2049 s.
- **A teammate's or another car's incident** has only the `CarIdx` view, which cannot split the tow wait from the repair.

## Not verified

- Run 8, an AI car's crash, so false positives and negatives for other cars are untested.
- Run 9, getting out of the car during a repair, was not staged. Run 1 has one accident of it, 5 s long (702.6 to 707.7 s).
- The fast repair: run 5 never produced a repair, so there is no before and after. `PitSvFlags` was recorded but not analysed.
- What sets the tow length, and what releases a car early from a tow.
- Which tow was "Tow" and which was "Get Out": the driver's notes do not say, so the table above infers it from `IsOnTrack`.
- Whether the 12 and 3 Hz rates come from the client or the game.
- Another car, track, or sim version. All runs are one car and one track.

## Fixtures

Cut from these runs by `scripts/cut-crash-fixtures.mjs` into `fixtures/crash-telemetry/` (design: `Docs/Specs/crash-fixtures-and-simulator.md`; what was done to them: that folder's README). Each has a `.labels.json` with its phase times.

| Fixture                | From                  | Shows                                                |
| ---------------------- | --------------------- | ---------------------------------------------------- |
| `tow-repair`           | run 1, 2650 to 3600 s | A 92 s tow, a 750 s repair, a 42.9 s optional repair |
| `tow-repair-leave-car` | run 1, 1260 to 1850 s | A tow straight to the stall, 2.6 s out of the car    |
| `repair-leave-car`     | run 1, 690 to 720 s   | 5 s out of the car mid-repair, the counter resumes   |
| `drive-in-repair`      | run 4, 230 to 730 s   | No tow, the repair appears in the stall              |
| `tow-no-repair`        | run 5, 150 to 380 s   | A tow, then the car leaves                           |
| `lobby-gap`            | run 1, 2040 to 2432 s | A 318 s gap inside a tow                             |
| `spin`, `normal-stop`  | runs 6 and 7          | No incident, a short stall dwell                     |
