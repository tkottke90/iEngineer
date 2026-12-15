# Design: Pit plan without in-car fuel data

**Status:** Approved 2026-12-15; to be built on `feat/pit-plan-fuel-estimate`.
**Scope:** `apps/server` (strategy estimate, fuel settings table, cache and route), `packages/types` (snapshot provenance), `apps/frontend` (Pit plan, Driver view), `scripts/simulate-session.mjs` (an out-of-car mode). Contracts: `browser-feed.md`.
**Builds on:** `Docs/Specs/race-control-pit-plan.md`, `Docs/Specs/multi-driver-tracking.md`, `Docs/Specs/unknown-is-null.md`.

## Intent

In a team race the client feeds our car's fuel only while its own driver is in the car. When a teammate without the client drives, the client still publishes a lean stream: the field arrays (laps, lap times, positions, pit road), session time, flags and incidents, but no `FuelLevel`, player `Lap`, `OnPitRoad` or pit menu. The strategy then has no fuel level, no burn rate and no recommendation, and the Pit plan is empty for the whole stint.

The plan should keep working from what is still known: our car's laps and stops from the field, the tank capacity from the session info, fuel per lap measured earlier in the session or entered for the car and track, and an assumption about what a stop puts in the tank.

## What the lean stream carries

Read from a team-race replay (Dallara P217 LMP2, Daytona road, 24 h timed race) with the client's driver out of the car:

| Known | From |
| --- | --- |
| Tank capacity (`fuel_max_ltr` 75, `max_fuel_pct` 0 = no restriction) | session info |
| Our car's laps completed, last and best lap time, on pit road | session frame field arrays at `PlayerCarIdx` |
| Time remaining (laps remaining is 32767 in a timed race) | session frame |
| Player `FuelLevel`, `Lap`, `OnPitRoad`, pit menu (`PitSv*`) | absent |

## Non-goals

- Inferring litres from a stop's length.
- Saving measured fuel per lap as the setting automatically.
- An "estimated" marker in overlays (they get the estimated numbers).
- The pit menu without in-car data (it stays unknown and the Pit plan hides it).

## 1. The estimate (`StrategyEngine`)

With an in-car fuel reading nothing changes. Without one, the engine fills the same snapshot with estimated figures.

- Fuel per lap, the first known:
  1. measured this session: the average of the last 5 fuel-valid laps (as now);
  2. the car + track setting (§2).
- Our laps and stops without in-car data come from the session frame's field arrays at `PlayerCarIdx` (`carIdxLapCompleted`, `carIdxLastLapTime`, `carIdxOnPitRoad`), the source `CarTracker` uses. They give the lap count, a lap-time average from green laps (laps touching pit road and caution laps excluded), and stops, whoever drives.
- Fuel now = anchor litres − (laps completed − anchor lap) × fuel per lap, never below 0. The anchor is the latest of:
  - `reading`: the last in-car fuel reading, at its lap;
  - `stop`: the last stop, at the lap the car left pit road, with the tank filled to full (or to the setting's `stopFill`, capped at the tank); a stop the client saw with real fuel values anchors on its `fuelAfter` as a reading;
  - `start`: a full tank at lap 0 when nothing else is known.
- Laps remaining, the recommendation and the tank cap are worked out as now, from the estimated level. In a timed race, laps remaining = time remaining ÷ our average lap time (in-car laps, else field laps).
- With no fuel per lap (none measured, none set) or no tank capacity for a full-tank anchor, the estimate is not made: `source` is `none`, and the recommendation's `missing` says which.
- When an in-car reading arrives again it is used as is (`source: live`), and it becomes the anchor for any later gap.

### Snapshot additions (`packages/types`, `FuelAnalysis`)

| Field | Values |
| --- | --- |
| `source` | `live` (an in-car reading now), `estimated`, `none` |
| `perLapSource` | `measured`, `configured`, `null` |
| `anchor` | `{ kind: 'reading' \| 'stop' \| 'start', lap: number, litres: number } \| null` |

`level`, `lapsOfFuel`, `perLapAverage` and the recommendation carry the estimated values when `source` is `estimated`. The recommendation's `assumptions` spell the estimate out, e.g. `Fuel estimated: full tank (75 L) at the stop on lap 172, 9 laps × 2.40 L/lap (set)`.

## 2. The car + track setting

- Table `fuel_settings`: `car_name text`, `track_name text` (primary key together; the session info has no car id, and `track_name` already names the layout), `fuel_per_lap float8 null`, `stop_fill float8 null` (null = full tank), `updated_at timestamptz`, `updated_by text`.
- PostgreSQL stays off the live path: on a session start the row for its car and track is read into memory and the strategy uses that copy. A write goes to PostgreSQL first, then the cache. With the database down the estimate runs with the cached setting (or none) and a save reports the error.
- Routes, signed-in users only:
  - `GET /api/v1/fuel-settings/current` → `{ carName, trackName, fuelPerLap, stopFill }` for the current session (values null when unset).
  - `PUT /api/v1/fuel-settings/current` with `{ fuelPerLap: number | null, stopFill: number | null }`. 400 when a value is not a number above 0 and at most the tank capacity; 409 with no session; 200 with the saved setting.
- `Docs/Specs/contracts/browser-feed.md` gains the snapshot fields and the routes.

## 3. Frontend

- Pit plan:
  - With `fuel.source` `estimated`: Pit in and Add carry an `est.` tag, and a line under them gives the basis (from `anchor` and `perLapSource`), e.g. `Estimated: full tank at the stop on lap 172 · 9 laps × 2.40 L/lap (set)`.
  - With `none` and no in-car data: `Set fuel per lap to plan without in-car data`, with the settings open.
  - The menu line is hidden when the pit menu is unknown.
  - A Fuel settings section like the pit loss one: fuel per lap (litres) with `Use measured (2.41)` when a measured figure exists; what a stop leaves, `Full tank` or litres; Save and Clear. Read and written through `fuel-settings.service.ts`; loaded when the plan mounts and when the session's car or track changes.
- Driver view: Fuel and Pit in show `est.` when estimated.

## 4. Testing

Server (Mocha + Chai + Sinon, `TestTypes` tags):

- Fuel per lap order: measured, then configured, then none.
- Anchor: reading; stop to full; stop to the setting (capped at the tank); a stop with real fuel values; race start.
- Laps, lap times and stops from the field arrays when the live frame has no player data.
- The estimate floors at 0; a new in-car reading takes over.
- Recommendation and assumptions from an estimated level; `missing` without fuel per lap or tank capacity.
- Fuel settings DAO with a stubbed client; integration against `iracing_engineer_test`.
- Settings cache: loaded on session start; a write updates it; a database failure keeps the cache.
- Route: 401, 400 on bad values, 409 with no session, 200.

Frontend (Vitest): the `est.` tags and basis line; the settings save, clear and Use measured; the Driver view tags.

Out-of-car check: `simulate-session.mjs --out-of-car-from-lap N` stops sending fuel, player lap and pit road from that lap. Against a throwaway Redis the Pit plan fills in from the estimate; confirmed by eye on a team-race replay.

Gates: build, typecheck and lint; workspace tests; the server integration tests.

## 5. Rollout

One commit per step, each green:

1. Types and the strategy estimate.
2. `fuel_settings`: migration, DAO, cache, route.
3. Frontend: service, Pit plan, Driver view.
4. Simulator out-of-car mode; contracts; this spec's status.
