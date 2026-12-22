# Design: the Schedule view's layout during an incident

**Status:** implemented 2026-12-22 on `feat/schedule-incident-layout`.
**Builds on:** `Docs/Specs/schedule-live-view.md` (the Schedule view, 6a), `Docs/Specs/schedule-adjust-view.md` (the incident card, Ways to adjust and Preview, 6b).
**Scope:** `apps/frontend` (the view, its tests and screenshot suite 004), `Docs/screenshots/`.

## Intent

Plan vs forecast is the view's live picture of the race, and it matters most when something goes wrong. Today the Incident and Ways to adjust panels sit full width above the grid and push it below the first screen. During an incident, the incident takes Now and Next's place above the bars, and Ways to adjust takes the Slots list's place below them, so the bars stay where they are.

## Decisions

| Question                                   | Decision                                                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Now and Next while the incident card shows | Hidden. The incident's title names the driver, and Ways to adjust's "Next" row gives the next slot's start.                         |
| The Slots list while Ways to adjust shows  | Below Ways to adjust. Preview still shows the suggestion's slots there.                                                             |
| Who decides that the incident card shows   | `ScheduleView`, once per render with `shownIncident`. The same value picks the card or Now and Next, so the two can never disagree. |
| The right-hand column                      | Unchanged: You, Team totals, Changes and Race.                                                                                      |

## 1. Layout

The left-hand column (`lg:` 2fr), top to bottom:

| State                              | Top          | Middle           | Below                      |
| ---------------------------------- | ------------ | ---------------- | -------------------------- |
| On plan, no incident               | Now and Next | Plan vs forecast | Slots                      |
| An incident running, on plan       | Incident     | Plan vs forecast | Slots                      |
| Off plan (incident running or not) | Incident     | Plan vs forecast | Ways to adjust, then Slots |

- The incident card shows by the existing rule (`schedule-adjust-view.md` §2.2): while an incident runs, whatever its cost, and afterwards for as long as the schedule is off plan. Ways to adjust shows only while there are suggestions, as now.
- The applied notice stays full width under the race strip.
- The full-width Incident and Ways to adjust panels above the grid are removed.
- On a narrow screen the grid is one column and follows the same order, then the right-hand column's panels.
- With no forecast, the incident card cannot show (it needs the forecast), so Now and Next stay with "No forecast yet", and Plan vs forecast says the same.
- Panels are placed in DOM order, not with CSS `order`, so reading and tab order match the screen.

## 2. Components

- **`schedule-view.tsx`:** works out `incident = forecast ? shownIncident(actuals, forecast) : null` and renders `IncidentCard` in Now and Next's place when it is set, else `NowNext`. `WaysToAdjustPanel` moves between `PlanBars` and `SlotList`, inside the forecast branch.
- **`incident-card.tsx`:** takes the chosen incident (`inc`) with `actuals` and `forecast`, instead of calling `shownIncident` itself. It renders nothing when `inc` is null.
- **`ways-to-adjust.tsx`:** the card grid stops at two columns (`md:grid-cols-2`; `xl:grid-cols-3` is dropped). In the 2fr column three cards are too narrow for rows like "~309 · fair share 20 (unchanged)".
- Preview is unchanged: the bars' Plan row, the Slots list, Team totals and You show the previewed suggestion.

## 3. Testing

**Vitest (`schedule-view.test.tsx`):**

- With an incident shown: no Now or Next region, and the Incident region comes before Plan vs forecast in document order.
- Off plan: Ways to adjust comes after Plan vs forecast and before Slots.
- On plan with no incident: Now and Next show, the incident card does not.
- An incident running while on plan: the incident card shows, Ways to adjust does not, Slots follows the bars.
- The existing incident-card tests pass the incident in.

**Screenshots (suite 004, `e2e/Screenshots/004-RaceControlScheduleScreenshots.ts`):**

- The off-plan step also checks that the Now region is absent and the Plan vs forecast region is visible, and its expected outcome names the incident, the bars and the ways to adjust.
- Both shots are taken again: `race-control-schedule-desktop.png` changes (the capture is the viewport, so it now shows the strip, the incident and the bars together); `race-control-schedule-on-plan-desktop.png` is retaken in the same run so the pair match.
- `Docs/screenshots/README.md`: the off-plan caption names the plan against the forecast.

## 4. Docs

- `schedule-adjust-view.md`: §2 says where the incident card and Ways to adjust now appear; a Deviations entry links this spec.
- `schedule-live-view.md` §2: Now and Next are hidden while the incident card shows.

## Results

- `ScheduleView` picks the incident with `shownIncident` and shows `IncidentCard` or `NowNext` in the left column's first place; `WaysToAdjustPanel` sits between `PlanBars` and `SlotList`. `IncidentCard` takes the incident as a prop.
- The Ways to adjust grid stops at two columns.
- Vitest: the panels' order with an incident on plan and off plan, and Now and Next back once on plan.
- Suite 004 checks Plan vs forecast shows and Now does not; both Race Control shots retaken.
