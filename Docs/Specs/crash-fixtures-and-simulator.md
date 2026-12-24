# Design: real-data crash fixtures and a simulator that matches them

**Status:** Implemented (2026-12-23). Corrected after probing the recordings again: `PitOptRepairLeft` counts down after the required repair, not alongside it.
**Issue:** #54, "Verify and hold repair time from iRacing telemetry". This is the first of four sub-projects that act on what the staged runs found (`Docs/Research/crash-telemetry.md`). The others (hold the repair time; inferred tow detection; tow against repair in the schedule) each get their own spec and test against what this one delivers.
**Touches:** `scripts/` (the simulator, a new scenario module, the report's fixture cut), a new `fixtures/crash-telemetry/` folder, `apps/frontend/e2e` (the simulator options and suite 010), one server test, docs. No server behaviour, contract, client or `packages/types` change.
**Builds on:** `Docs/Specs/crash-telemetry-capture.md` (the recorder and report), `Docs/Specs/schedule-incident-panel.md` §3.1 (the simulator's accident, which this replaces), `Docs/Specs/contracts/redis-streams.md` (field scope and the in-car gate).

## Intent

The simulator's accident, the tests and the screenshots use invented values. The staged runs show what iRacing really sends, and it differs in ways the app's code depends on: the car is in its stall during the whole tow, not out of the world; the repair time only appears in the stall; the optional repair is not a time; leaving the car drops the Car-scope fields and leaves the counters running.

This sub-project makes the test data real. Recorded excerpts become fixtures for server and package tests, and the simulator plays the same sequence with controllable durations for e2e. A conformance test keeps the two in step, so the simulator cannot drift from what iRacing sends again.

## Decisions

| Question              | Decision                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What the data is for  | Both: recorded excerpts for server and package tests, a rewritten simulator accident for e2e.                                                                                                                                                                                   |
| How they stay in step | A shared scenario model (`scripts/lib/accident-scenario.mjs`) drives the simulator, and a conformance test checks it against each fixture. Not hand-written phases that can drift, and not the simulator playing recordings (a 375 s repair could not be shortened or skipped). |
| Variants              | `tow` (the default), `drive-in`, `tow-no-repair`, and a leave-the-car window. A lobby gap is a fixture only.                                                                                                                                                                    |
| Where fixtures live   | `fixtures/crash-telemetry/`, at the repo root, because server, package and script tests all read them.                                                                                                                                                                          |
| What is committed     | Excerpts only: the fields the app reads, thinned where nothing changes. Whole recordings stay in the gitignored `runs/`.                                                                                                                                                        |

## Design

### 1. The scenario model

`scripts/lib/accident-scenario.mjs` is pure. Given a variant, its options and the seconds since contact, it returns the player's state: whether they are in the car, the track surface, the pit-road and stall flags, `PlayerCarTowTime`, `PitRepairLeft`, `PitOptRepairLeft`, speed and the incident count. `simulate-session.mjs` calls it each tick in place of its hard-coded phases.

| Variant         | Sequence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tow` (default) | Contact (+4 incidents). Stopped on track (surface 0). Surface -1 for 0.2 s, then the stall (surface 1, in-stall flag on, `PitstopActive` off) with the tow timer from its start value at 1.0 per second, `PitRepairLeft` and `PitOptRepairLeft` reading 0. Then the required repair: `PitstopActive` on, `PitRepairLeft` from its start value at 1.0 per second, `PitOptRepairLeft` held at its start value. Then the optional repair: `PitOptRepairLeft` counting to 0. About 1 s later the stall flag goes off. Then surface 2, then 3. |
| `drive-in`      | Contact. The car keeps moving and drives to the pits (surface 2, then 1), `PitstopActive` on arrival. `PitRepairLeft` reads 0 until the stall, then counts down, then the optional repair as in `tow`.                                                                                                                                                                                                                                                                                                                                    |
| `tow-no-repair` | As `tow`, with no repair: `PitRepairLeft` never rises and the car leaves when the tow ends.                                                                                                                                                                                                                                                                                                                                                                                                                                               |

The runs show both paths into the stall, 3 to -1 to 1 (five tows) and 3 straight to 1 (seven); the fixtures carry both, and the model plays the -1 path. Defaults stay as they are (stopped 5 s, tow 20 s, repair 40 s, optional repair 0 s), because suite 010 and the screenshots are timed against them; the real values (tow 62 to 185 s, repair 375 or 750 s, optional 15 to 43 s) are what the conformance test runs with. `--stopped-s`, `--tow-s` and `--repair-s` keep their names and meaning, and `--opt-repair-s` adds the optional repair. A new `--accident-kind tow|drive-in|tow-no-repair` picks the variant.

`--leave-car-at S --leave-car-s D` puts the driver out of the car for `D` seconds starting `S` seconds after contact. `IsOnTrack` goes false, the Car-scope fields are dropped (the simulator's existing `lean` field set), and the counters keep counting underneath. On return the fields come back with the counters where they would be. `--skip-after-s` jumps the repair counter as it does today.

### 2. The fixtures

`fixtures/crash-telemetry/` holds, for each fixture, a `.jsonl` and a `.labels.json`, and a README.

- **Format.** The recorder's JSONL, cut by `scenario-report --fixture-out`. Fields stay as published (wire strings, absent when the driver is out of the car) and `_ts` keeps its real spacing. Two new cut options keep the files small: `--keep-fields` (only the fields the app reads, about 30 of 290) and `--thin` (1 entry per second where nothing changes, full rate around each change).
- **Labels.** The phase times from the report (contact, stopped, stall in, tow end, repair start and end, stall out, rejoin), checked by hand against the report. Tests assert against these, not against magic numbers.
- **Budget.** Aimed at about 1 MB each; as cut they are 0.2 to 1.5 MB (the longest is a 950 s window). A quiet stretch is 1 entry per 2 s, and the driver's identity is replaced.

| Fixture                | From                    | Covers                                                      |
| ---------------------- | ----------------------- | ----------------------------------------------------------- |
| `tow-repair`           | run 1, 2663.9 to 3600 s | Driver in the car throughout, a 92 s tow and a 750 s repair |
| `tow-repair-leave-car` | run 1, 1272.9 to 1840 s | A 2.6 s exit during the tow, then a 375 s repair            |
| `repair-leave-car`     | run 1, 690 to 720 s     | 5 s out of the car mid-repair, the counter resumes          |
| `drive-in-repair`      | run 4, 241 to 720 s     | No tow, the repair appears in the stall                     |
| `tow-no-repair`        | run 5, 158 to 367 s     | A tow, then the car leaves                                  |
| `lobby-gap`            | run 1, 2040 to 2432 s   | The frames before and after a 318 s gap inside a tow        |
| `spin`, `normal-stop`  | runs 6 and 7            | No incident, a short stall dwell                            |

### 3. The tests and what they touch

- **Conformance** (`scripts/accident-scenario.test.mjs`, in `npm run test:scripts`, no Redis). For each variant it runs the model with the start values from the matching fixture's labels and checks invariants: the phase order and the surface path; the stall flag on through the tow and the repair; `PlayerCarTowTime` and `PitRepairLeft` falling at 1.0 per second to within 0.05; `PitOptRepairLeft` held through the repair, then counting at 1.0 per second to 0, about 1 s before the stall flag goes off, and `PitstopActive` off during the tow wait; `PitRepairLeft` absent before the stall in `drive-in`; and, with the driver out, the Car-scope fields absent while the tow time, the incident counts and the arrays stay.
- **Fixture validity** (one server test). Every fixture decodes through `telemetry-decode.utils.ts`, and out-of-car entries decode with the Car-scope fields null, not 0. It tests the data, not the app's behaviour, so it does not fail on the known tracker gaps; those get their tests in the later sub-projects.
- **E2E.** `e2e/Utilities/simulator.ts`'s `Drive` gains `accidentKind`, `leaveCarAt` and `leaveCarS`. Because the car is now in the stall during the tow, the spotter shows it in the pit, not as "towing"; the confirmed tow from `PlayerCarTowTime` still arrives. Suite 010 ("Spotter Sees An Accident") is updated to expect what the app does today with realistic data. Its current assertions are read during planning, since some may depend on the old out-of-the-world path. Sub-project 3 will change that expectation when inferred towing improves.
- **Docs.** `schedule-incident-panel.md` §3.1 is updated to the real sequence, and the fixtures table in `Docs/Research/crash-telemetry.md` links to the files.

## Out of scope

- Any server, client or contract change, including the inferred tow rule, the repair-time hold and the tow-against-repair classification.
- A simulated lobby gap, and a "Get Out" variant.
- Fixtures for another car or track, and run 8 (an AI car's crash), which was not captured.
- Replacing the screenshots' invented data, unless suite 010 needs it.

## Risks

- **Suite 010 and the screenshot suites may assume the old sequence.** Read them first; update only what the new sequence breaks.
- **Fixtures may not thin to under budget.** The repair is 375 to 750 s, so a window with 1 entry per second is a few hundred entries per fixture; if that is still large, drop fields the app does not read.
- **All the data is one car and one track.** The model's defaults (150 s tow, 375 s repair) are what these runs showed, not iRacing's rule. Options keep them adjustable.
- **The recordings are at about 12 and 3 Hz, not 60 and 15** (`Docs/Research/crash-telemetry.md`, "Irregularities"). The fixtures carry the recorded rate, and the cause is open.

## Done when

- The fixtures are cut, labelled and under budget.
- `--accident-lap` plays the three variants and the leave-the-car window.
- The conformance and decode tests pass, and suite 010 passes.
- `npm run build && npm run typecheck && npm run lint && npm test` pass.
