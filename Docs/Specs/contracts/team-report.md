# Contract: Team report and incident limits

**Producer:** the server (`apps/server/src/handlers/sessions.ts`, `entities/team-report.ts`).
**Consumer:** Race Control's Insights drawer, Team and Drivers tabs.
**Types and maths:** `packages/types/src/team-report.ts`.
**Design:** `Docs/Specs/spotter-insights-views.md`.

Both routes need a signed-in user who may see the car's data in the session, the same rule as `GET /api/v1/sessions/:key/laps`: another team's car answers 404, like an unknown session. An unreadable or unwritable database answers 503.

| Route                                       | Behaviour                                                                                                                                                                                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/sessions/:key/team?carIdx=N`   | A `TeamReport`. Read from PostgreSQL plus the live car (completed laps, lap total, time remaining, team incident count); never on the live path.                                                                                               |
| `PUT /api/v1/sessions/:key/incident-limits` | Body `IncidentLimitsRequest` `{ carIdx, firstAt, everyN, dqAt }`, whole numbers of 1 or more, `dqAt` above `firstAt`; `firstAt: null` removes them. The limits belong to the session, so everyone watching it sees the same. 200 `{ limits }`. |

`TeamReport` rules:

- Null is unknown, never 0. Outside a Race, `projectedLaps`, `fairShare` and `incidents.limits` are null.
- `fairShare.source` is `schedule` when a schedule linked to the car, that the caller belongs to, supplied the figures (the most recently linked one); else `seen`: the drivers seen in the car, an estimate.
- `unrecordedLaps` are laps the game counts that were never stored. A driver is not warned while they could cover what that driver needs.
- `incidents.total` is the larger of the game's team count and the recorded sum; `unassigned` is what no driver accounts for.
