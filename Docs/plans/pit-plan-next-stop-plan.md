# Plan: the next stop from stint length and fuel

**Spec:** `Docs/Specs/pit-plan-next-stop.md`
**Status:** Not started.
**Branch:** `claude/dazzling-hopper-rzg1h9`

Seven slices, one commit each, each ending green on `npm run build && npm run typecheck && npm run lint && npm test`. Tests first. A slice that touches SQL is not done until its integration tests have run against a real PostgreSQL (`DATABASE_TEST_URL`). Read `apps/server/AGENTS.md` and `apps/frontend/AGENTS.md` first. Migrations are additive only (a minor release).

## 1. Show the estimate that already exists

- Reproduce: `npm run sim -- --out-of-car-from-lap 3` against the real server; the Pit plan should read "no telemetry". If it does not, stop and find the real cause.
- `routes/race-control/pit-plan.tsx`: "no telemetry" only when there is no strategy, not when the hero's fuel, throttle and brake are null. The held repair line and its clear button stay.
- Test with the hero the server really sends (car data all null, strategy estimated). The current tests use a hero with fuel, which hid the bug.
- `driver-view.tsx` uses the same check. Out of scope; report whether it hides anything.

## 2. Entered lap time

- Migration: `fuel_settings.lap_time float8 null`. Extend `FuelSettings` (`packages/types`), DAO, store and `/api/v1/fuel-settings/current` (above 0; the tank limit does not apply).
- `StrategyEngine`: entered lap time stands in for pace until 5 clean laps are seen.

## 3. Prediction

- New pure module `apps/server/src/entities/next-stop.ts`: full and short stints, median of the last 6, the fallback order, in-car reading precedence, "due now", stops ahead, finish count, automatic no-fuel stops, splash. Table-driven tests for each rule in the spec.
- `StrategyEngine` keeps the stint list and calls it; `StrategySnapshot.pit.nextStop` carries the result, with entered and measured values side by side.
- A no-fuel stop must not re-anchor the fuel estimate; a splash anchors on arrival fuel plus litres.
- Contract: `contracts/browser-feed.md`.

## 4. History from PostgreSQL

- Read our car's stints, stops and measured fuel per lap and lap time (earlier sessions of the same iRacing session ID) when an analysis starts or the server restores. Never awaited on the live path; a failure leaves memory only.
- Exclude stints closed by disconnect or recovery. Do not count a stint twice when memory and the database both hold it.
- Integration tests: restart mid-race; database down.

## 5. Stop marks and last-stop lap

- Migration: `stop_marks (session_key, car_idx, lap, mark, litres, updated_by, updated_at)`, key `(session_key, car_idx, lap)`; `mark` is `splash`, `none`, `fill` (reverses an automatic no-fuel) or `entered` (the last-stop lap).
- Routes: set and clear, signed-in users bound to the session only, on the caller's viewed car. Validate lap (0 to current) and litres (above 0, at most the tank).
- Cached like fuel settings; a save updates the running analysis at once. An observed stop supersedes `entered`.

## 6. Panel

- Plan tab order: countdown and progress bar, Stops ahead with the last stop's **splash** and **took no fuel**, Figures, then the existing sections unchanged.
- Figures: Yours and Seen, the one in use bold, a flag over 10% apart, **Edit** opening `components/drawer.tsx` with saved values (tank read-only). Remove the inline Fuel section.
- States: unknown last stop (lap entry), due now, no more stops, nothing to go on (**Enter figures**), save failed.
- Check phone width.

## 7. Verify and document

- Simulator run: in the car, then out, with a repair-length stop, a drive-through, a splash and a server restart.
- e2e `008-RaceControlSpotter` and the spotter screenshots.
- `apps/server/AGENTS.md`, `apps/frontend/AGENTS.md`, and the spec's status.
- Still needs the user: a real team replay, which the simulator cannot stand in for.
