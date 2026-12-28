# Design: earlier sessions' laps in the Lap Overview

**Status:** Implemented 2026-12-28. Added while building: the `pending` answer.
**Extends:** `race-control-lap-history.md`.

## Intent

When the event moves from Practice to Qualifying to Race, the Lap Overview starts empty and the team cannot look back at the laps already run. It should show our car's laps from the event's earlier sessions as full lap tables.

**Goals:** every earlier lap of our car, with time, fuel and note, grouped by session and stint.
**Non-goals:** other cars; comparing sessions; finished events (Race Control stays live only); averages across sessions.
**Must not happen:** another car's laps or fuel shown as ours; earlier laps failing and taking the current session's laps down with them.

## Approaches

| Approach                            | Trade-off                                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| **A new server route (chosen)**     | The server matches the car and checks access. Current-session code is untouched. One more request. |
| Extend the laps route               | One request, but finished sessions are sent again at every new stint and reconnect.                |
| The browser asks session by session | Cannot safely match cars by number; the session list stops at 30.                                  |

## What you see

Below the current session's stints, one collapsed section per earlier session, newest first:

```
▾ Stint 1 · Jerry Ott3 · from lap 0
▸ Qualifying · 8 laps
▸ Practice · 24 laps
```

Opening one shows the same stint tables as today, with its newest stint open. Each stint header keeps its averages. They show even before the current session has a completed lap.

## Server

`GET /api/v1/sessions/:key/laps/earlier?carIdx=N`

- **Access to `:key`:** as the laps route (404 for a session or car the caller cannot see).
- **Earlier sessions:** same base as `:key`, lower `SessionNum`.
- **Our car there:** the `session_cars` row with the same car number as `carIdx` in `:key`. Where both rows have a team name, the names must match too. No number, no match.
- **Access to each:** the caller must have that car in that session (`user_sessions`), else it is left out without saying so.
- **Response:** `{ sessions: [{ sessionKey, sessionNum, sessionType, stints, laps }] }`, newest first. Sessions without laps are left out. `pending` is true while `carIdx` has no car number stored (a session that has only just opened); the web app then asks again. Laps and stints are read as for the laps route, with the same cap.

## Web app

- Fetched when the Laps tab is first shown, when the followed session or car changes, and on reconnect. Not on a new stint.
- A failure shows "Earlier sessions unavailable, retrying" and leaves the current laps alone.
- A session with no stored type reads "Session N" (N = `SessionNum` + 1).

## Limits

- **A teammate who did not drive or connect in an earlier session does not see it**, unless a schedule links them. Laps carry fuel, so the access rule stays.
- Car numbers are assumed to stay the same within an event. This is not verified against iRacing. A changed number hides the session.
- Sessions stored with the wrong type before the `session_num` fix keep that label.

## Testing

Server: the car matching, the access filter and the route's errors, against PostgreSQL. Web app: the model's fetching and failures, and the rendered sections. The end-to-end suites need the Authentik test account.
