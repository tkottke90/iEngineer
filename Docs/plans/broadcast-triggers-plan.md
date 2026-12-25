# Plan: Broadcast triggers and scene delay

Design: `Docs/Specs/broadcast-triggers.md`.

Each task is one commit with its tests. Write the test first. Tasks run in order. Additive only: minor release. Tasks 2 and 3 need a new Windows client.

## 1. Contract and types

- `packages/types/src/triggers.ts`: `Condition` (the table in the design; `repairs` carries its threshold), `TriggerRule { id, name, condition, shotId, mode, enabled }` in priority order, `TriggersView { armed, rules, last, delayMs }` with each rule's problem (`shot_deleted`, `no_data`), and the parsers for stored and received rules.
- `Docs/Specs/contracts/triggers.md`: the `triggers:*` socket events, limits (30 rules, names of 1 to 40 characters, delay 0 to 2000 ms).
- `shots.md`: `linedUp { ruleName, content, at } | null` in `ShotsView`.

## 2. Client: camera targets and weather

- A camera command that follows `exciting` or `incident`: `CamSwitchNum` with `irsdk_csFocusAtExiting` or `irsdk_csFocusAtIncident` as the car. Presence says the client supports it.
- `Precipitation`, `TrackWetness` and `WeatherDeclaredWet` become field data.
- Contracts `camera.md` and `redis-streams.md`; generated types; the fake camera client.
- Tests: the packing of both targets; an older command still parses; the publish scope.

## 3. Camera targets in server and web

- `exciting` and `incident` as shot car roles and as camera buttons, unavailable for a client without support.
- History stores the target, so Back selects it again.

## 4. Scene delay

- A per-account setting, cached in memory, default 0.
- `ShotService.take` sends the camera first and the scene after the delay when both sides are set. Back included.
- Tests: the order and timing with fake timers; one side only is not delayed.

## 5. Storage

- Prisma: `trigger_rules` (user, name, condition as JSON, shot id, mode, enabled, position) and the delay setting. Migration, DAOs, contract emit.
- Deleting a shot leaves its rules, marked.

## 6. Server: detecting conditions

- A pure detector: successive snapshots of one car and its session in, events out, with the hold times from the design.
- Nothing from the first snapshot, from a car appearing or vanishing, or from missing data. Pit entry not by tow; repairs once per stop.
- Decode the weather fields.
- Tests: recorded crash and tow runs in `fixtures/crash-telemetry/`, plus a case for each condition's edge.

## 7. Server: the trigger engine

- `entities/trigger-service.ts`: follows the camera computer's car with no browser, and builds the take context with the same access check as a page.
- Armed or not (in memory; off after restart or a different subsession).
- Switch or line up; the 10 s rule after a manual action; priority among simultaneous rules; camera skipped while driving; a tow or repairs camera move waiting for the driver to get out.
- Tests: each of these, the rules held in memory with the database down, and no firing when a rule or the switch is turned on.

## 8. Socket events

- `events/triggers.ts`: subscribe, unsubscribe, arm, enable a rule, save, delete, reorder, delay. `triggers:changed` to the user's room. All need a user.
- `setupTriggers(app)` in `app.ts`, after shots.

## 9. Web: the Broadcast tab

- `/stream-control/broadcast`, beside Overview, Overlays and Styles: master switch, delay, the rule list with add, edit, delete and reorder.

## 10. Web: Overview

- The strip above the shots panel, the rules drawer, and a lined-up shot filling **Next** with the rule's name.
- Screenshots at desktop and phone width.

## 11. Wrap up

- `AGENTS.md`: the `triggers.md` contract. Design status and deviations.
- Gates: build, typecheck, lint, prettier, `npm test` with `DATABASE_TEST_URL`, `cargo test --lib`, `cargo check` for Windows.
- End to end with the simulator (`--pit-lap`, `--caution-lap`, `--accident-kind tow`) and the fake clients. The simulator gains rain if it needs it.
- **By hand, by you:** the camera targets, weather values, stepping out during a repair, and a real race.
