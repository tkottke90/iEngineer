# Design: driving time per driver on the server

**Status:** Implemented 2026-12-13 on `feat/driving-time`.
**Origin:** the "Multi-driver read queries" row of `Docs/plans/server-backend-feature-gap.md`.
**Scope:** `apps/server` only, backend only. It is a faithful port of `apps/hub-server/src/cars/queries.ts`, plus a read route.
**Contract:** the server section of `Docs/Specs/contracts/metrics-api.md`.

## Intent

The hub's `drivingTimeByDriver(pool, sessionKey, carIdx, asOf)` returns, for one car in one session, how long each driver has had the car, built from the occupancy timeline. An occupancy that is still open counts up to `asOf`. Each driver row also carries their stint and lap counts, and time when nobody could be identified is a row with a `null` driver. The hub's comment calls it "the basis for minimum-participation tracking".

In the hub it has two users: the overlay-metrics evaluator, which lists a car's teammates for the overlay aliases on the metrics pool, and one case in the persistence integration test. The server's persistence already writes the tables it reads (`car_occupancy`, `stints`, `laps`), and the metrics pool exists. Nothing in the server calls the query yet.

It is ported now, and exposed through a signed-in route so it can be used and checked end to end before overlays arrive.

## The query

**`src/entities/car-queries.ts`** is a faithful port of `apps/hub-server/src/cars/queries.ts`: the `DrivingTime` type and `drivingTimeByDriver(pool, sessionKey, carIdx, asOf = new Date())`, with the SQL unchanged. The file sits beside the server's other ports of the hub's `cars/` modules (`car-tracker.ts`, `occupancy.ts`, `stints.ts`).

```ts
export interface DrivingTime {
  /** null = time when nobody could be identified. */
  driverId: string | null;
  driverName: string | null;
  seconds: number;
  stints: number;
  laps: number;
}
```

Rows come back ordered by `seconds`, most first.

## The service

**`MetricsService.drivingTime(sessionKey, carIdx)`** calls `drivingTimeByDriver(this.pool, sessionKey, carIdx)` through the service's `run` wrapper:

- it runs on the metrics pool (2 connections, 3 s statement timeout), as the hub's overlay evaluator did;
- a database outage becomes `MetricError('unavailable')`;
- `asOf` is the current time.

The overlay-metrics evaluator will call this method once overlays are ported.

## The route

**`GET /api/v1/metrics/sessions/:key/cars/:carIdx/drivers`** goes in `createMetricsRouter`, next to `/sessions/:key/targets`, behind the router's `requireUser`.

| Case                                 | Response                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Valid request                        | `200 { sessionKey, carIdx, drivers }`, where `drivers` is `DrivingTime[]` with the most time first              |
| `carIdx` not an integer of 0 or more | `MetricError('invalid', 'car must be an integer')`: `400 { message, details: { code: 'invalid', errors: {} } }` |
| No user                              | `401 { message: 'Sign in required' }` from `requireUser`                                                        |
| Database unreachable                 | `503`, with the message shown                                                                                   |

- A session or car with no occupancy answers `drivers: []`, not 404, as `/targets` treats an empty session.
- `:key` is URL-decoded by Express. There is no `asOf` parameter; time counts up to now.

## Tests

Developer-testing rules apply, tagged with `TestTypes`.

| Unit                                                 | Type                                         | Scenarios                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `drivingTimeByDriver` (`car-queries.test.ts`)        | external orchestration, stubbed `pool.query` | Sends `[sessionKey, carIdx, asOf]`. Converts `seconds`, `stints` and `laps` to numbers. Keeps a `null`-driver row.                                                                                                                                                         |
| `MetricsService.drivingTime`                         | orchestration                                | Queries its own pool. A refused connection becomes `unavailable`.                                                                                                                                                                                                          |
| The route (`handlers/metrics.test.ts`)               | orchestration, the existing router harness   | 200 with `{ sessionKey, carIdx, drivers }`, the service called with the decoded key and the number. A `carIdx` of `-1` or `x` gives 400. A refusing `requireUser` gives 401 and the service is not called.                                                                 |
| Integration (`test/integration/persistence.test.ts`) | real PostgreSQL                              | The hub's driving-time case, restored. It writes occupancies, stints and laps for one car, including an open occupancy and one with no driver, and checks the per-driver seconds, stints, laps and name. It skips without `DATABASE_TEST_URL`, like the rest of that file. |

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

## Docs

- **`Docs/Specs/contracts/metrics-api.md`**, server section: the new route and its body.
- **`apps/server/AGENTS.md`**, Metrics section: one line on `drivingTime` and the route.
- **`Docs/plans/server-backend-feature-gap.md`:** tick "Multi-driver read queries" with this spec.

## Delivery

Branch `feat/driving-time` from `replace-hono-preact`, with two commits, each passing the gates:

1. The code and tests.
2. The docs.
