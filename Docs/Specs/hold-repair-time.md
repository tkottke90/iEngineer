# Design: hold the repair time when the game stops reporting it

**Status:** Implemented (2026-12-23). The e2e suites (010, 011) and the changed Incident panel caption were not run: the sandbox has no Docker or sign-in.
**Issue:** #54, "Verify and hold repair time from iRacing telemetry". The verification is done (`Docs/Research/crash-telemetry.md`), and the simulator and fixtures follow it (`Docs/Specs/crash-fixtures-and-simulator.md`). This is the rest of the issue: hold the last known repair time, clear it on evidence, let a spotter clear it by hand, and have the Pit plan and the schedule follow.
**Touches:** `packages/types` (a pure helper, additive fields), `apps/server` (the engine, the actuals service, a route, a race event), `apps/frontend` (the Pit plan, the Events feed, the Incident panel's caption, a service), one e2e suite, docs. No client change. No change to what an existing field means, so no major version.
**Builds on:** `Docs/Specs/race-control-pit-plan-workings.md`, `Docs/Specs/schedule-actuals.md`, `Docs/Specs/schedule-repair-stop-live.md`, `Docs/Specs/unknown-is-null.md`, `Docs/Specs/contracts/browser-feed.md`, `Docs/Specs/session-bindings.md`.

## Intent

`PitRepairLeft` and `PitOptRepairLeft` come only from the client whose driver is in the car (Car scope). When that driver leaves the car, for a teammate without the app or for a moment, the engine's service state goes null at once: the Pit plan reads "Repairs: none", the Incident panel's "Back on track" falls to "—", and the forecast stops waiting for the repair. The car still has the repair. The staged runs show the game keeps counting it down at 1.0 per second while nobody is sending it (73.2 s before a 5 s exit, 68.6 s after).

So the server keeps the last repair time it saw, estimates what is left, marks it as an estimate with when it was last seen, and clears it on evidence that the repair happened.

## Decisions

| Question                              | Decision                                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is shown while the driver is out | An estimate that counts down from the last value seen: the required repair first, then the optional one, marked "estimated, last seen 2:10 ago". Not a frozen number.                       |
| Where it lives                        | In the car's `StrategyEngine`, in memory. A server restart loses it until a client sees the car in the car again. Not in the car checkpoint (the engine's state is not checkpointed today). |
| The contract                          | New optional fields only. `pit.service.repairLeft` stays the live reading, null when the game is not sending it.                                                                            |
| The estimate's rule                   | One pure helper in `packages/types`, used by the engine's snapshot and by the actuals service.                                                                                              |
| Clearing                              | By evidence (below), or by hand. The estimate reaching 0 does not clear it.                                                                                                                 |
| One spec                              | The manual clear shares the held state's rules (it returns on the next non-zero reading), so hold and clear are one spec, built in stages.                                                  |

## Design

### 1. The held state

`StrategyEngine` keeps `held = { leftS, optLeftS, seenAt }` beside its live service state, per car (`CarAnalysis` owns one engine, and all drivers of a car share it, so it stays with the car across a driver swap).

- **Set or refreshed** by any session frame with `PitRepairLeft` or `PitOptRepairLeft` above 0: the frozen values and the time seen. The repair time only appears once the car is in its stall (the tow wait reads 0), so there is nothing to hold before that. A driver who leaves during a tow wait never gives a number; the Pit plan says "not known", not "none".
- **Estimated** by `heldRepairAt(held, now)`: the required repair counts down at 1.0 per second, then the optional one (the optional value is held while the required repair runs, as in the recorded runs), each floored at 0. At 0 the state is "should be done". It is not cleared by the clock, because the estimate can be wrong.
- **Cleared** by evidence:
  - the game reports both at 0 while the client can see the car (a frame with the Car-scope fields);
  - the car leaves pit road, read from `CarIdxOnPitRoad` (always sent), not the player's own `OnPitRoad`, which the lean stream drops. This covers a serviced stop and a fast repair, since both end in a pit-road exit;
  - a new session;
  - a manual clear (section 3).
- **Returns** on the next frame with a non-zero repair time, including right after a manual clear. Nothing waits for a new incident.
- A missing field is never read as 0 (`Docs/Specs/unknown-is-null.md`).

To verify first: a lean frame has no `OnPitRoad`, so `trackPit` (`strategy-engine.ts`) may read it as the car leaving pit road and close the stop while the driver is only out of the car. If it does, pit tracking falls back to `CarIdxOnPitRoad[carIdx]` when the player's field is absent. The held state's clearing rule depends on that.

### 2. The feed and its consumers

- **The feed.** `StrategySnapshot.pit` gains `heldRepair`, null while the game is reporting live and when nothing is held, otherwise `{ leftS, optLeftS, seenLeftS, seenOptLeftS, seenAt }`. `leftS` and `optLeftS` are the estimate at that push, the `seen*` values are what was frozen. Documented in `browser-feed.md`.
- **The Pit plan line** (`pit-plan.utils.ts`, `repairLine`). Live is unchanged: "Repairs: 10:00 · +5:00 optional". Held: "Repairs: ~8:10 · +0:18 optional (estimated, last seen 2:10 ago)"; at 0, "Repairs: should be done (last seen 6:00 ago)". When the game is not reporting and nothing is held, "Repairs: not known". "None" stays for a reported 0.
- **The schedule.** In `live()` (`actuals-service.ts`), `inPit.repairLeftS` is the live reading, else the held required estimate. The estimate is computed at each call, so "Back on track" stays a fixed time instead of sliding with the clock, and the forecast (RT7) and suggestions use it without change. `repairPeakS` (the stop's most repair time seen) is untouched, so the "confirmed repair" rule is as it was: the game reported a repair time at some point during the stop. A new additive `repair.estimated` flag lets the Incident panel's Repair tile say "left, estimated from the game's last repair time".

### 3. The manual clear

- **Route.** `POST /api/v1/strategy/repair/clear` with `{ sessionKey, carIdx }`, the session and car the page shows (`live:scope`): `requireUser`, then `requireSession` and the laps route's check: the car must be among the caller's bound cars, or the caller an admin; another team's car, a closed session or a car with no analysis answers 404, a body that names neither 400. The page names the car because the server's REST view of the caller is their default live race, which is not the one the socket shows when they follow another of their live schedules. 409 `repair_reported` while the game is reporting it (the next frame would undo the clear), 409 `nothing_held` when nothing is held, otherwise `{ cleared: { leftS, optLeftS } }`.
- **Event.** `hero:repair_cleared` for the car, payload `{ userId, name, clearedS, optClearedS, seenAt }`: the estimate at the clear and when the game last reported it, with the user's display name. Published through `RaceEventPublisher.publish`, so it is stored in `race_events`, paged by `GET /api/v1/sessions/:key/events` and pushed to the page. Added to the `EventType` union and `VALID_EVENT_TYPES`.
- **Browser.** A "Clear" button beside the held repairs line, shown only when `heldRepair` is not null and a user is signed in, with an inline "Clear about 8:10 of repairs?" confirm. The server decides permission: the page shows the 404 or 409 message. A service in the style of `fuel-settings.service.ts` (an injectable fetcher, error mapping). The Events feed puts `hero:repair_cleared` under the "Trouble & flags" chip, which is on by default ("Our car" is off, and a clear is a team record), with the text "Jordan cleared the repair time (about 8:10 left)".

### 4. Tests

- **`packages/types`:** `heldRepairAt` (required then optional, the optional held meanwhile, floors at 0, null when nothing is held).
- **Engine (Mocha):** set on a non-zero frame; a lean frame keeps it and the estimate counts down; both at 0 clears; a pit-road exit clears; a new session resets; a non-zero reading after a clear sets it again; a missing field never becomes 0; `heldRepair` is null while live.
- **The fixtures from sub-project 1:** replay `repair-leave-car` through the real decoder and engine: the estimate when the driver returns is within about 0.5 s of the game's own reading. `tow-repair-leave-car` covers a tow-wait exit and `lobby-gap` a gap.
- **Server:** `live()` falls back to the held estimate; the route as the laps route is tested (404 for another car, admin allowed, both 409s, one event published).
- **Frontend:** `repairLine` variants, the button and its confirm, the Events feed text.
- **E2E:** a new suite, "Spotter Holds A Repair Time", on the simulator's `--leave-car-at`: the Pit plan shows the estimate, the spotter clears it, the event shows, and it returns when the simulated client reports again.
- **Docs:** `browser-feed.md`, `schedule-actuals.md`, `race-control-pit-plan-workings.md` (the new wording; its text still shows `+0:35 optional` where the shipped line says `+35 s optional`), and a summary comment on #54.

## Out of scope

- Persisting the held state across a restart, and any client or contract-breaking change.
- Reading a fast repair's own flag: no run recorded one, so it clears by the pit-road exit.
- The inferred tow rule and the tow-against-repair classification (sub-projects 3 and 4), and the Events feed's missing `hero:tow` text.
- A clear from anywhere but the Pit plan, and clearing another driver's car.

## Risks

- **The estimate can be wrong.** In run 2 the optional repair sat held for about 42 s for a reason I don't know, and no fast repair was recorded. The wording says "estimated" and keeps the last-seen time visible.
- **Lean frames and the stop** (section 1). Verify first; fix pit tracking if needed.
- **One car, one track.** The rule is checked against these runs only.
- **A restart loses the held value** (decided).
- **A tow wait out of the car** gives no number to hold; it reads "not known".

## Done when

- The engine holds, estimates and clears as above, with `heldRepair` in the feed and `hero:repair_cleared` as an event.
- The Pit plan, the Incident panel's caption, the forecast and "Back on track" follow the held estimate.
- The route, the button and the Events feed work, and the replayed fixture's estimate matches the game's reading.
- `npm run build && npm run typecheck && npm run lint && npm test` pass, and the e2e suites (010, the new one) pass on a machine with Docker and the sign-in.
