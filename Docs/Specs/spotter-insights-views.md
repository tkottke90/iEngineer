# Design: Spotter Insights, team, driver and class views

**Status:** Implemented 2026-12-28. Plan: `Docs/plans/spotter-insights-views.md`.
**Replaces:** the chart tabs of `race-control-insights-drawer.md`.
**Scope:** `apps/frontend` (the Insights drawer), `apps/server` (a team report, drive-through settings, two car-state fields), `packages/types`.

## Intent

The drawer's line charts do not answer anything at a glance. A spotter needs the team's performance:

1. **Team:** are we at risk of a drive-through or of missing fair share, and who has contributed what?
2. **Drivers:** how is each driver doing: pace, consistency, best lap, incidents per stint?
3. **Class:** how do we compare with the other teams, and are we catching them or being caught?

## Goals

- The answer is readable without interpreting a chart.
- Unknown is shown as "—", never 0 (`unknown-is-null.md`). An estimate is labelled as one.

## Non-goals

- Charts or saved metrics in the drawer. The Data Explorer keeps its "Live race" examples.
- Sending the session's incident limit from the Windows client.
- Changing the Ahead / Behind plate, the gap model or its events.
- Incidents of other teams.
- Allowing for future pit stops in "catch in N laps".

## Approaches

| Approach                         | Trade-off                                                                                                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Split (chosen)**               | Class from the live feed, Team and Drivers from one server request. Class uses the Spotter view's live data and survives a database outage. Two data routes, and two new live values that must survive a restart. |
| One server report for all three  | One place for the maths. Class lags the page beside it, and everything stops with the database.                                                                                                                   |
| Data Explorer queries (rejected) | Many queries per view, and no way to get fair share or catching.                                                                                                                                                  |

## The drawer

Spotter view only, opened and closed as today, for the car Race Control follows. Three tabs: **Team** (default), **Drivers**, **Class**. With no live session it says so.

Remove the pinned tabs, the + menu, saved metrics, `InsightsModel`'s query running and the "Open in Data Explorer" link. Keep the explore query's `relativeTo` field: removing it would break a contract.

### Team

```
Laps 212 · projected 640          Incidents 14x · drive-through at 17x (3 to go)   [Settings]
Fair share: 40 laps each (4 drivers, estimate)

Driver     Laps  Share  Fair share         Incidents  Share
Ben          96   45%   done                    7x     50%
Thomas       70   33%   done                    4x     29%
Jerry        46   22%   done                    3x     21%
Mark          0    0%   needs 40                0x      0%
```

- **Fair share** = `ceil(projected team laps / driver count × 0.25)`, as in `endurance-schedule-requirements.md`. iRacing does not report a team's registered drivers, so the count is the number of distinct drivers seen in our car, or the linked schedule's roster if larger. The label says it is an estimate.
- **Projected laps:** the race's lap count if it is lap-limited; otherwise laps done + time remaining ÷ average lap (elapsed time ÷ laps, pits included).
- **Laps the server never saw** (it joined late or was down): the car's `lapCompleted` minus the recorded laps is an "Unrecorded" row, and projected laps count from `lapCompleted`. A driver is not warned while the unrecorded laps could cover what they need. _(My call.)_
- **With a linked schedule** (only for a caller who is a member of it; others get the unlinked estimate, so roster names do not leak; if several are linked to the car, the most recently linked — my call), the numbers and the opt-outs must match the schedule's live view (share the code in `schedule-forecast.ts`). Roster members with no laps are listed, and an opted-out driver is not warned.
- **Fair share column:** "done", or "needs N". It is a warning when N is more than the laps the race has left, or when the schedule's forecast already warns for that driver.
- **Incident total:** the game's team counter. If that is higher than the incidents the server can assign to drivers (it joined late, or no client was publishing), the difference is an "Unassigned" row.

### Drivers

```
Driver    Laps  Avg       Spread (σ)  Best      Incidents per stint
Ben         96  1:41.8    0.62        1:40.6    3.5x  (stints: 4 · 3)
Mark        41  1:40.1    0.48        1:39.2    1.0x
```

- Average and standard deviation use pace-valid laps only (`validForPace`), so in-laps, out-laps and cautions do not count. Lap count and best lap: all laps and the best pace-valid lap.
- Fewer than 2 pace-valid laps: σ is "—".
- Incidents per stint: the driver's incidents ÷ their stints, with each stint's count listed, newest last.
- The best average, spread and best lap among our drivers are highlighted.

### Class

```
Pos  Car  Team          Drivers  Best    L5 avg   +/−  Distance   Trend
P6   #13  Nguyen            3    1:40.2  1:41.0   +2   +16.2s     Catching 0.4 s/lap · ~41 laps
P7   us                     4    1:40.0  1:40.6   +5   —          —
P8   #97  Perreault         1    1:41.1  1:41.9   −1   −02 Laps   Pulling away 1.3 s/lap
```

- Each car's trend sits under its name, not in a column of its own, so it is never cut off; "Drivers seen" is headed "Seen".
- The followed car's class, by class position, our row highlighted and scrolled into view. Phone width scrolls the table sideways.
- **Drivers:** distinct drivers seen in that car, headed "Drivers seen". A 1 cannot be told apart from a team that has not swapped yet.
- **Best** and **L5 avg** are the car's `bestLapTime` and `paceAvg`.
- **Trend** uses the 5-lap averages, as the plate's pace line does. It can disagree with the plate's live trend line, which measures the gap itself, so the column is headed "Trend (last 5)". _(My call.)_
- **+/−:** starting class position minus current. Positive is places gained.
- **Distance:** race distance (`lapCompleted + lapDistPct`), not on-track offset. Under a lap, seconds; otherwise whole laps, formatted as the Ahead / Behind plate does.
- **Trend:** from the difference of the two L5 averages. Distance in seconds (laps × reference lap time) ÷ difference = laps to contact.
  - Car ahead and we are faster: "Catching X s/lap · ~N laps".
  - Car behind and they are faster: "They catch us · ~N laps".
  - Otherwise the gap is growing: "Dropping back X s/lap" (car ahead) or "Pulling away X s/lap" (car behind).
  - Within 0.05 s: "Same pace". Either average missing: "—".
  - N more than the laps left: "Not before the finish".

## Outside a race

In practice and qualifying, hide fair share, projected laps, the drive-through settings, +/−, and "Not before the finish". Laps, incidents, driver statistics, lap times, distance and trend still show. _(My call.)_

## Starting position

A car's class position when it completes the first race lap the server sees, read about 5 s after the line (as `LapPace` reads lap times). Pace and parade laps do not count. If that was not lap 1, the cell reads e.g. "+2 since L14".

## Drive-through settings

Per race session, so they can be entered once that session is running, opened from the Team tab:

- first drive-through at **N** incidents;
- then every **M** (optional);
- disqualification at **K** (optional).

Any user who can see the followed car's data in that session may change them; everyone watching it gets the same values. Unset: the count only, no warning. Set: the next threshold and how far off it is, as a warning when 4x or fewer remain (one heavy contact). Passing K is shown as such. The thresholds apply to the team total.

## Parts

**Car state (live).** `CarState` gains `driversSeen` and `startPosition` (with the lap it was taken on), nullable. Both must survive a server restart and an idle close: store them durably and seed them as stint numbers are seeded (`CarTracker.seed`), with drivers seen from `car_occupancy`. Additive; document in `browser-feed.md`.

**Team report.** A signed-in request for one session and car, with the same access rule as `GET /api/v1/sessions/:key/laps` (another team's car answers as missing). It returns what Team and Drivers show, with the maths done on the server. Database unavailable: 503, the drawer keeps the last result and says it is stale, and Class still works. The open drawer refetches every 10 s while the tab is visible, and at once after a settings save. Write it up in a contract.

**Settings.** A table keyed by session (a migration) and a write route with the same access rule, validated at the boundary (positive whole numbers; K greater than N).

**Versioning.** All additive: a minor release.

## Testing

- Unit: fair share (with and without a schedule, opt-outs, lap- and time-limited), incident thresholds and the unassigned remainder, per-stint attribution, driver statistics, starting position (joined late, pace laps), every Trend case.
- Integration: the report and the settings routes, including access refusal and the restart seeding.
- Drawer: the three tabs, unknowns, the stale state, settings save.

## Left to the builder

Route names, component layout, colours, column order on narrow screens.

## Assumptions to confirm

- iRacing applies the drive-through limit to the team's combined incidents.
- `PlayerCarTeamIncidentCount` keeps updating while the client's user is out of the car. Unverified (see the note in `publisher_task.rs`). If it freezes, the total can lag until a teammate's client publishes.
