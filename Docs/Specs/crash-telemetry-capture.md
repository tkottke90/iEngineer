# Design: capturing crash, tow and repair telemetry

**Status:** The tooling is implemented (2026-12-23, on `feat/crash-telemetry-capture`; see "Implemented"). The staged runs and the write-up are not done.
**Issue:** #54, "Verify and hold repair time from iRacing telemetry". This spec is its first step: find out what the game reports. The repair-time hold, the manual clear and the simulator's countdown follow once the facts are written down.
**Touches:** `scripts/` (recorder, extractor, a new report script, simulator playback), `Docs/Research/`, a fixtures folder. No server, contract, client or `packages/types` change.
**Builds on:** `Docs/Specs/ibt-replay.md` (what an `.ibt` holds), `Docs/Specs/multi-client-telemetry.md`, `Docs/Specs/contracts/redis-streams.md`, `Docs/Specs/schedule-incident-panel.md` §3.1 (the simulator's accident model, whose values are invented).

## Intent

The server and the schedule make calls about accidents, tows and repairs, but nothing in the repo records what iRacing reports for them. Every value in the tests, the simulator and the screenshots is made up. This work records real incidents, writes down what the telemetry looks like for each, and works out how to detect each phase in two situations:

- **Direct:** the player is in the car, and the client sends the player's own fields: `PlayerCar*`, `OnPitRoad`, `Speed` and the pit flags on the 60 Hz stream, `PitRepairLeft` and `PitOptRepairLeft` on the 15 Hz one.
- **Inferred:** only the `CarIdx*` arrays are available, as when a teammate without the app drives, for any other car, and for a replay that has no player-only fields. They come from both streams: `CarIdxTrackSurface` and `CarIdxLapDistPct` at 60 Hz, `CarIdxOnPitRoad` and `CarIdxLapCompleted` at 15 Hz (`packages/types/src/telemetry.ts`).

The result is a written reference, detection rules for both views, and trimmed recordings that can drive mock sessions and e2e tests.

## Decisions

| Question                  | Decision                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where the data comes from | New staged sessions, an offline AI race, run by the developer against a checklist (Part B). Existing `.ibt` files are not mined.                                                            |
| Ground truth              | The direct view of the same recording. The player's `PlayerCar*` fields label the event, and the inferred rules see only `CarIdx[player]`. Their agreement is the test of an inferred rule. |
| Redis recording           | `scripts/record-session-events.mjs` gains `--full`: every entry of both telemetry streams exactly as published, no watch-list.                                                              |
| `.ibt`                    | Logged by iRacing alongside each run. `ibt:extract`'s watch-list gains the repair, tow and pit-stall variables.                                                                             |
| Labels                    | By anchors found in the data (Part A, §3). The developer's notes are a cross-check, not an input.                                                                                           |
| Output                    | A research write-up with detection rules, fixtures, and simulator playback of a fixture.                                                                                                    |
| Hypotheses                | Every signal below is a hypothesis until a recording confirms it. The write-up replaces them with observed values, and says where the game surprised us.                                    |

## Out of scope

- The server's detection code, and any change to what Race Control shows.
- The repair-time hold, the manual clear and its race event (#54's later parts).
- Wiring fixtures into suite 010 or other e2e suites: the fixtures and `--fixture` make it possible, a later change does it.
- A genuinely teammate-driven session. It cannot be staged alone. The inferred rules are checked on the player's own car, which has the same `CarIdx*` signals. The first real teammate session is a check of the rules, noted as a follow-up.
- Official-session rules. Offline AI sessions may tow and repair differently; the write-up says it is offline data.

## Part A: Design

### 1. The scenarios

One incident is a sequence of phases: Racing → **Contact** → **Stopped** → **Towed** → **Repair in stall** → **Rejoin** → Racing. A car that drives itself to the pits skips Towed. A spin it recovers from goes from Stopped back to Racing.

| #   | Scenario                 | Direct signals (hypothesis)                                                                                                                                           | Inferred signals (hypothesis)                                                                                                 |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Accident                 | `PlayerCarMyIncidentCount`, `PlayerCarTeamIncidentCount`, `PlayerCarDriverIncidentCount` rise; acceleration spike with a speed drop (what `LiveProcessor` uses today) | `CarIdxTrackSurface` 3 (on track) → 0 (off track), or the car stops on track; speed from `LapDistPct` deltas falls to about 0 |
| 2   | Tow                      | `PlayerCarTowTime` above 0 and counting down; the player's surface -1 (not in the world)                                                                              | `CarIdxTrackSurface` -1, then the car reappears in its stall: `LapDistPct` jumps to the pit position                          |
| 3   | Repair in the pits       | `OnPitRoad`, `PlayerCarInPitStall`, `PitstopActive`; `PitRepairLeft` and `PitOptRepairLeft` counting down                                                             | `CarIdxTrackSurface` 1 (in stall) and `CarIdxOnPitRoad`; the only evidence is a dwell far longer than a normal stop           |
| 4   | Repairs finished, rejoin | Repair time 0; leaves pit road; surface 3; speed returns                                                                                                              | Surface 1 → 2 (approaching pits) → 3; `CarIdxOnPitRoad` false; `LapDistPct` moving again                                      |

**Near-misses the rules must not take for these:** a spin or off-track excursion the car recovers from; a normal pit stop; a reset to pits or a trip to the garage; a black-flag drive-through; a session change or replay jump (a position teleport that is not a tow).

**Open questions the recordings answer:**

1. Is the repair time set on track, or only once the car is in its stall? (#54)
2. Does it count down during the stop? Is it fractional, ever negative? Does it jump when more damage happens?
3. How do `PitRepairLeft` and `PitOptRepairLeft` relate, and what does a fast repair do to each?
4. Does light contact raise the incident count? Does a tow always end in the stall?
5. What does the 60 Hz stream do while the car is towed, and while the player is out of the car (`IsOnTrack`, `IsOnTrackCar`, `IsInGarage`)?
6. Does an offline AI session tow and repair as an official one does?

### 2. The recorder

`scripts/record-session-events.mjs` already tails the streams with plain `XREAD`, joins no consumer group and so cannot take entries from the server. It now starts each stream from its last entry at launch rather than from `$`: a `$` passed again after a read that returned nothing for that stream skipped what arrived in between, which lost entries (found in the end-to-end check, below). `--full` adds:

- Every entry of `iracing:telemetry:live` (60 Hz) and `iracing:telemetry:session` (15 Hz), every field, as published (SDK names, the wire encoding of `redis-streams.md`).
- The receive time `t` and the publisher's `_ts` on each line, so a fixture replays with its original timing.
- The session-info events (`iracing:events:session`), which carry the YAML and the driver list, and the connection events.
- Text typed on stdin, as a `note` line with the time. Optional.

Without `--full` the script behaves as today. The default watch-list gains nothing.

`scripts/ibt-extract.mjs`: `DEFAULT_WATCH` gains `PlayerCarTowTime`, `PitRepairLeft`, `PitOptRepairLeft`, `PlayerCarInPitStall`, `PitstopActive` and `PitSvFlags`, and `DEFAULT_VARS` gains the same.

### 3. The report script

`scripts/scenario-report.mjs` (`npm run scenario:report -- <recording.jsonl> [--ibt <extract folder>] [--car N] [--track-m M] [--out DIR] [--fixture-out FILE --around contact|tow|repair|SECONDS --before S --after S]`), the analysis in `scripts/lib/scenario-analysis.mjs`.

1. **State.** From both streams it rebuilds each car's state, one sample per live entry with the latest session-stream fields beside it. Speed is derived from `CarIdxLapDistPct` over a one-second window, because `CarIdx*` carries no speed. The track length that turns lap fraction into m/s is not in the session event, so it is `--track-m`, else estimated from the player's own `Speed` against its lap-distance rate, else 5000 m. A recording made through the simulator at `--speed` above 1 has compressed time, so its estimate is wrong; pass `--track-m`. The player's own fields are added where present.
2. **Anchors.** The events the data itself marks: an incident-count rise; `PlayerCarTowTime` first above 0; a `CarIdxTrackSurface` change; `PitRepairLeft` first above 0; `PlayerCarInPitStall` and `OnPitRoad` edges.
3. **Timeline.** Around each anchor, every change of the watched variables with its time relative to the anchor, in two columns: direct, and inferred (`CarIdx[car]` only).
4. **Classifier.** A candidate rule set (Contact → Stopped → Towed → Repair → Rejoin) is run over the inferred view alone and compared with the direct view. Where they differ is reported.

Per run it writes JSON and a markdown summary:

- the time from contact to each phase in each view, and the lag between them;
- the repair-time behaviour: when it is first non-zero, whether it counts down, its unit and precision, what a fast repair does;
- false positives: phases the inferred rules claimed on the spin and normal-stop runs.

The anchor finder, the derived speed and the classifier have unit tests on a small synthetic recording (`scripts/lib/synthetic-run.mjs`), so CI needs no real session. They run as `npm run test:scripts` (Node's test runner, which needs Node 21 or later for the glob; CI uses 22), which `npm test` now ends with.

The inferred rules are the hypotheses of §1 written as code. They are tuned on the real runs; until then the tests prove only that they run and agree with the direct view on invented data.

### 4. Outputs

- **`Docs/Research/crash-telemetry.md`:** for each of the four scenarios, a table of variable, value and when, for both views; a detection rule for each view; the confidence and caveats. It also answers the open questions of §1 and says which of #54's assumptions held.
- **`Docs/Research/crash-telemetry-runbook.md`:** Part B, kept after the work for anyone repeating the capture.
- **Fixtures:** one trimmed window per scenario variant (30 to 60 s, all cars, original timing), in a fixtures folder beside the e2e utilities, with a `README` naming the run, the session and what each shows.
- **Playback:** `simulate-session.mjs --fixture <file>` publishes a fixture's entries through the real wire format, so a mock or e2e session is recorded data. It plays in real time unless `--speed` is given, re-stamps `_ts` from now with the recorded gaps, and takes `--client-id`, `--sub-session` and `--end`. What is sent and when is `planReplay` in `scripts/lib/fixture-replay.mjs`, which has its own tests. The simulator's invented accident values (`schedule-incident-panel.md` §3.1) are replaced in a later change, once the write-up shows what the real ones are.

### 5. Testing and done

Done is: the eight runs recorded (nine if the optional run is made); the report run on each; `crash-telemetry.md` written with observed values for all four scenarios in both views, or with a stated reason where a view cannot detect one; fixtures committed; the report script's tests passing; `npm run build && npm run typecheck && npm run lint` and `npm test` green.

## Part B: The runbook

The step-by-step instructions for the staged runs (the iRacing setup, then nine run cards) are in `Docs/Research/crash-telemetry-runbook.md`. They name iRacing's menus from memory; run 1 is a dry run and the runbook is corrected from it before the other runs.

## Implemented

2026-12-23. The tooling of Part A, §2 to §4, except the research write-up and the fixtures, which need the staged runs.

- `record-session-events.mjs --full`, with the start-from-last-entry fix; `ibt-extract.mjs` watches the tow, repair and stall variables; `runs/` is gitignored.
- `scripts/scenario-report.mjs` and `scripts/lib/scenario-analysis.mjs`; `npm run scenario:report`.
- `simulate-session.mjs --fixture`, with `scripts/lib/fixture-replay.mjs`.
- `npm run test:scripts`: 30 tests (the wire decode, derived speed across the start line, anchors, the inferred rules against the direct view for a crash with a tow, the same with only the `CarIdx` entries, a spin, a normal stop, a long stop and a car stopped on the grid, the counting variables, trimming, the `.ibt` changes file, and the replay plan).
- Checked end to end on a throwaway Redis (not the dev stack): the simulator's accident (`--accident-lap 1 --tow-s 8 --repair-s 12`) recorded with `--full`, reported (the incident-count rise, tow, repair and rejoin anchors found, and the inferred phases within about a second of the direct ones), a fixture cut around the tow, and that fixture replayed while recorded again. Every live and session entry came back identical apart from `_ts` and `_client`, and the replay's `_ts` gaps were a fifth of the recorded ones at `--speed 5`.
- Not checked: any real iRacing data. The `.ibt` extraction of the new variables has had no file to run on, and the `--ibt` option of the report was only unit tested on a hand-written `changes.csv`.
