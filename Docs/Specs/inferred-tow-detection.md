# Design: detect a tow from the field arrays

**Status:** Implemented (2026-12-23). Suite 010, restored to TOW, was not run: the sandbox has no Docker or sign-in.
**Issue:** #54, "Verify and hold repair time from iRacing telemetry". Sub-project 3 of four: after the fixtures (`Docs/Specs/crash-fixtures-and-simulator.md`) and the held repair time (`Docs/Specs/hold-repair-time.md`).
**Touches:** `apps/server` (`CarStatusTracker`, its tests, a fixture replay test, one session-processor test), e2e suite 010, docs. No contract change: `CarStatus` already has `towing`, and its events already exist. No client, migration or frontend change.
**Builds on:** `Docs/Specs/race-control-spotter-view.md` §1a (the status rules), `Docs/Specs/schedule-actuals.md` (probable tows), `Docs/Research/crash-telemetry.md`, and the fixtures in `fixtures/crash-telemetry/`.

## Intent

`CarStatusTracker` calls a car `towing` only when `CarIdxTrackSurface` is -1 (not in the world) after the car was racing. In the staged runs that was true of five of twelve tows, each for about 0.2 s, which a 12 to 15 Hz stream can miss. The other seven went from the track straight into the pit stall (surface 3 to 1) with no -1 at all. So a teammate's or another car's tow mostly goes unseen: no "is being towed" event, no TOW on the Spotter, no probable tow for the schedule.

What does show a tow is where the car arrives. A car that drives into its stall always passes the pit approach (surface 2, on pit road) first. A towed car never does. This spec turns that into the rule.

## Decisions

| Question                        | Decision                                                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How long a car counts as towing | Until it leaves its stall, for every car. The tow wait and the repair both happen with the car stationary in the stall and cannot be told apart from the arrays, so TOW lasts through the repair too. |
| Our own car                     | The same rule as every other car. Its exact tow time stays in the confirmed `hero:tow` event and the Incident panel's Tow and Repair tiles.                                                           |
| New status or field             | None. `towing` changes meaning from "out of the world" to "being held in the stall by a tow", with out of the world still a way in.                                                                   |

## Design

### 1. The rule

In `CarStatusTracker`, `towing` is first match, ahead of `pit`, with two ways in and one way out. The guards are today's: the car was in the world and off pit road this session (`lastInWorldOnPit === false`), and the session phase is Racing or Caution.

- **In, from the world:** surface -1 after the car was racing, as now.
- **In, into the stall:** surface 1 (in stall) where the previous sample was surface 3, 0 or -1, not surface 2, and not on pit road, and was no more than 2 s older. After a longer gap the car could have driven in unseen, so it is not called a tow.
- **Out:** the car's surface is not 1. The flag no longer clears on any in-world sample, because the car comes back into the world at the stall and must stay `towing` there. It then reads `pit` (on pit road), `racing`, or `out` (as today, when it vanishes from pit road).

The tracker keeps each car's previous surface, pit-road state and sample time. Not covered: a car placed in its stall at the start of a session, or never seen in the world (the guard); a car with no fresh frame, which keeps its last status (as today); a reset to the pits in practice, which looks the same from the arrays (the race rules do not allow it).

### 2. What follows from it

These read `towing`, and change with it:

- **The Spotter.** TOW from the start of the tow until the car leaves the stall, then PIT down pit road. Towed cars stay out of the lap bar and "Around us".
- **Events.** Every tow produces `hero:` or `competitor:status_change` to `towing` ("is being towed"), including the seven of twelve that produced none, and leaving the stall produces the change back.
- **The schedule.** `towsOf` reads those changes as probable tows. A car with no confirmed tow gets one lasting the stall dwell (tow and repair together), labelled "Probable". Our own car's confirmed `hero:tow` still stands for any inferred tow that overlaps it.
- **Suite 010.** Its Spotter assertions went to PIT in sub-project 1, because the car was in its stall. They go back to TOW through the tow and the repair; the Repair tile tells the phases apart.
- **Docs.** The `towing` row of §1a in `race-control-spotter-view.md`, the line in `schedule-incident-panel.md` §3.1 and §3.2 about the Spotter, the status line in `apps/server/AGENTS.md`, and the bullet in `Docs/Research/crash-telemetry.md` on inferred towing.

The simulator needs no change: its tow plays the -1 path then the stall, and `drive-in` passes surface 2 first.

### 3. Tests

- **Unit** (`car-status.test.ts`): a tow straight into the stall is `towing`, holds while the surface stays 1, and reads `pit` on surface 2; -1 then the stall stays `towing` across the arrival; a normal stop (3, 2 on pit road, 1) never is; a car never in the world, one last on pit road, one outside Racing or Caution, and one after a gap over 2 s are not; a tow released straight to the track (1 to 3, as in run 1 at 883 s) ends it; a reset clears it.
- **The real data** (`car-status.fixtures.test.ts`): the fixtures' `CarIdx` entries for the car through the tracker. `towing` starts within 0.5 s of each tow's start and ends within 1.5 s of the car leaving its stall, in `tow-repair`, `tow-repair-leave-car`, `tow-no-repair` and `lobby-gap`'s two tows; it is never `towing` in `drive-in-repair`, `normal-stop` or `spin`.
- **Event** (`session-processor.test.ts`): a stall arrival emits the change to `towing`, and leaving the stall the change back.
- **E2E:** suite 010 as above; it cannot run in the sandbox.

## Out of scope

- Telling the tow wait from the repair for a car other than ours: the arrays cannot.
- A second status for the repair, any change to the Spotter's labels, and the schedule's tow-against-repair classification (sub-project 4).
- Recording a tow of another car: run 8 (an AI car crashing) was not captured.

## Risks

- **Our own car only.** Every observation is the player's car. Another car's tow looks the same from the arrays, but that is an assumption until one is recorded.
- **A missed approach.** If the stream is too slow to catch surface 2 before the stall (a very short approach at a low rate), a normal stop would read as a tow. The 2 s guard covers a gap, not a coarse stream.
- **Reset to pits** in practice reads as a tow.
- **Long TOW labels.** A teammate's car shows TOW through the repair, and its probable tow lasts the whole dwell; this was chosen and is documented.

## Done when

- The tracker calls the tow from the fixtures' arrays as above, and the replay test passes.
- The events, the Spotter and the schedule's probable tow follow, with suite 010 and the docs updated.
- `npm run build && npm run typecheck && npm run lint && npm test` pass (the server's two `listen EPERM` failures are the sandbox's), and suite 010 passes on a machine with Docker and the sign-in.
