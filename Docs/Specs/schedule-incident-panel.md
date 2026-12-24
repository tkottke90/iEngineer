# Design: the Incident panel, as the mockup draws it

**Status:** implemented 2026-12-22, on `feat/schedule-incident-panel`.
**Builds on:** `Docs/Specs/schedule-adjust-view.md` §2.2 (the incident card), `Docs/Specs/schedule-incident-layout.md` (where it sits), `Docs/Specs/schedule-off-plan.md` (the plan state, `lapsLost`, `slackUsedMin`).
**Mockup:** `Docs/Product/endurance-schedule-mockups/schedule-off-plan.html`, the Incident panel.
**Scope:** `apps/frontend` (the card, its view model, its tests, a new e2e suite, the Playwright config), `scripts/simulate-session.mjs`, `.gitignore`, docs. No server, contract or `packages/types` change.

## Intent

The incident card in Race Control's Schedule view is a grey plate with a list of labels and values and a cost bar. The mockup makes the incident unmistakable and readable at a glance: a red plate, the incident's phases as four tiles with the one under way lit, and the facts that matter (laps lost, cost against the threshold, slack, a driver change) in one row. This spec restyles the card to the mockup, adds the two facts the mockup has and the card lacks, and adds an e2e scenario, recordable as video, in which a simulated car crashes, is towed and repaired while Race Control watches.

## Decisions

| Question                           | Decision                                                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How much of the mockup             | All of it: the look, plus "Lap N of the stint", the minutes off track, the laps before and after the slack, and "Driver change due".                                |
| The cost bar                       | Dropped, as in the mockup. "Cost so far 11 min of a 10 min threshold", coloured by where it stands, carries the same.                                               |
| When "Driver change due" shows     | Only when one is due: the forecast's next slot has a different driver from the slot the incident started in.                                                        |
| Where the new facts are worked out | In the browser, in `incidentView`, from the forecast it already has. Nothing else needs them yet; if Discord alerts do, the helper moves to `packages/types` then.  |
| Styling                            | The existing `.ht-plate[data-flag='red']` and Tailwind utilities. `index.css` does not change, so its copy in `packages/shared-styles` does not either.             |
| The card's container               | Its own `<section aria-label="Incident">`, not `Panel`: the visible title carries the driver and stint, and the region's name stays "Incident".                     |
| The scenario's race                | Bathurst 12 Hour (`SCHEDULES.liveOnPlan`), not Sebring: the accident adds a stop, which would end the running stint suite 008 checks on Sebring.                    |
| How the scenario runs              | In every e2e run, on desktop, as a check. With `E2E_RECORD=1` it also saves a video of each view to a gitignored folder.                                            |
| The accident's clock               | Real time, whatever `--speed` is: the server times an incident by the wall clock. Short phases (5 s stopped, 20 s tow, 60 s repair) keep the run under two minutes. |

## 1. What the panel shows

**Plate:** `ht-plate` with `data-flag="red"`: the red edge and the red-tinted fill. The title, "Incident · Mark · stint 2, 5 min in", keeps the plate title's lime bar and is set in a light red (`color-mix` of `danger-500` and the text colour; the theme has no lighter danger shade). With neither a driver nor a stint it is "Incident".

**Tiles:** a small uppercase label, a large value, a caption. A tile shows only when its phase happened. Two columns on a narrow screen; from `md:` up, one column per tile.

| Tile              | Shows        | Value                                           | Caption                                                                                          |
| ----------------- | ------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Incident detected | Always       | The start, `15:00`                              | What was seen (the existing trigger text), then " Lap 3 of the stint." when `stint.lap` is known |
| Tow               | `inc.tow`    | Its duration, `2:00`                            | "Confirmed from game data" in brand green, else "Probable" in muted grey                         |
| Repair            | `inc.repair` | Its duration, `30:00`                           | "21:00 left, from the game's repair time" while time is left, else "From the game's repair time" |
| Back on track     | Always       | `15:32` once ended, `~15:32` expected, else `—` | "32 min off track in total" when an end or an expected end is known, else "Not known yet"        |

A tow where the game reported no repair time has a Tow tile and no Repair tile: its stay in the stall is a tow stop, not a repair (`Docs/Specs/tow-stop-kind.md`).

"Off track in total" runs from the start to the end, else to the expected end, rounded to whole minutes.

**The active tile:** while the incident runs, the last tile of Detected, Tow and Repair that shows is lit: red border, red stripes (`repeating-linear-gradient` at 135°, `danger-500` at 22% and 8%), label and caption in the light red. It carries `aria-current="step"`. Once the incident has ended, none is lit.

**Facts:** a row that wraps, each a bold lead and muted text after it.

1. **~17 laps** of running lost. The cost so far (`costS`) over the forecast's working lap time (`lapTime.workingMs`), rounded. Left out without a working lap time, and under one lap. One lap is "~1 lap" (likewise "about 1 lap" in 3).
2. **Cost so far 11 min** of a 10 min threshold. While off plan it goes on: "Off plan since 15:03, when the forecast passed it." The lead is red at or past the threshold and amber below it. Once the incident has ended the lead is "Cost 11 min".
3. **10 min** of end-of-race slack used up first, so the cost is about 11 laps. Only when the plan state's entry for the incident has `slackUsedMin > 0`; the laps are that entry's `lapsLost`, already counted after the slack.
4. **Driver change due** after this slot (Mark's 2nd in a row). Only when one is due (§2, `driverChangeOf`). The part in brackets only from the 2nd slot in a row.

The threshold's ratio for colouring is the plan state's `running.ofThreshold` while the incident runs, else `costS` over the threshold, as today.

## 2. Components and data flow

**`schedule-view.utils.ts`:**

- `incidentView(inc, actuals, forecast, d)` takes the forecast's `plan`, `lapTime` and `slots`, and `d.members`, and returns:

  ```ts
  interface IncidentView {
    /** "Mark · stint 2, 5 min in"; null when neither is known. */
    title: string | null;
    tiles: {
      label: string;
      value: string;
      caption: string;
      tone: 'muted' | 'good';
      active: boolean;
    }[];
    facts: { lead: string; rest: string; tone: 'plain' | 'warn' | 'alert' }[];
  }
  ```

  `rows`, `cost`, `ratio`, `offSince`, `lapsLost` and `slack` go: nothing else reads them.

- `driverChangeOf(startedAt, slots, d)` returns `{ name, nth } | null`. The incident's slot is the forecast slot, not dropped, with `start ≤ startedAt < end`. A change is due when the next slot that is not dropped has a different `driverId`. `nth` is the slot's place in its run of consecutive slots with one driver, from `turnsOf` (`packages/types/src/schedule-check.ts`). Null when the incident's slot has no driver, when there is no next slot, or when the next has the same driver.
- `ordinal(n)`: `1st`, `2nd`, `3rd`, `4th`, `11th`, `21st`.

**`incident-card.tsx`:** renders the view and nothing else. `<section aria-label="Incident" data-flag="red" class="ht-plate flex flex-col gap-3 p-4">`, an `h2.ht-plate-title` with the title, the tiles as a `<ul>` of `<li>`, the facts as a `<p>` each in a wrapping flex row. It takes `d` as well; `schedule-view.tsx` passes it.

**Unchanged:** `index.css`, `packages/shared-styles`, `packages/types`, the server, which incident shows (`shownIncident`) and where (`schedule-incident-layout.md`).

## 3. The accident scenario

### 3.1 The simulator

`scripts/simulate-session.mjs` gains `--accident-lap N` and `--accident-pct P` [0.5]: `P` of the way through lap N driven, the player's car plays out an accident, at real time whatever `--speed` is, while the other cars race on. The sequence is what iRacing sent in the staged runs (`Docs/Research/crash-telemetry.md`, checked against `fixtures/crash-telemetry/` by `scripts/accident-scenario.test.mjs`); it lives in `scripts/lib/accident-scenario.mjs`, which `Docs/Specs/crash-fixtures-and-simulator.md` describes. The default kind, `tow`:

| Phase    | Lasts                 | Published                                                                                                                                           |
| -------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accident | An instant            | `PlayerCarMyIncidentCount`, `PlayerCarTeamIncidentCount` and `PlayerCarDriverIncidentCount` rise by 4                                               |
| Stopped  | `--stopped-s` [5]     | `Speed` 0, the car's `LapDistPct` held, its `TrackSurface` 0 (off track)                                                                            |
| Tow      | `--tow-s` [20]        | In its pit stall at once (`TrackSurface` -1 for 0.2 s, then 1; on pit road, `PlayerCarInPitStall`), `PlayerCarTowTime` counting down from `--tow-s` |
| Repair   | `--repair-s` [40]     | `PitstopActive` on, `PitRepairLeft` counting down from `--repair-s` to 0, `PitOptRepairLeft` held at `--opt-repair-s`                               |
| Optional | `--opt-repair-s` [0]  | `PitOptRepairLeft` counting down to 0                                                                                                               |
| Leaving  | 0.8 s, then 15 s      | The stall flag goes off, then `TrackSurface` 2 on pit road                                                                                          |
| Rejoin   | The rest of the drive | `TrackSurface` 3, driving on at its lap time                                                                                                        |

`--accident-kind tow-no-repair` leaves out the repair; `drive-in` has the car drive to the pits (surface 2, then 1) with the repair starting in the stall. `--leave-car-at S --leave-car-s D` has the driver out of the car for `D` seconds: `IsOnTrack` goes false and a second later the Car-scope fields stop, the counters running on unseen.

The stop at the contact (stopped within 10 s of the rise) is what makes it a contact incident; the tow and the repair stop join it (`Docs/Specs/schedule-off-plan.md` §1). Because the car is on pit road for the tow wait, the pit stop now begins at the tow. The Spotter marks the car TOW from its arrival in the stall until it leaves it, the repair included (`Docs/Specs/inferred-tow-detection.md`), then PIT down pit road. The header comment lists the options. `e2e/Utilities/simulator.ts`'s `Drive` has `accidentLap`, `accidentKind`, `accidentPct`, `stoppedS`, `towS`, `repairS`, `optRepairS`, `leaveCarAt` and `leaveCarS`.

### 3.2 The suite

`e2e/UserWorkflow/010-SpotterSeesAnAccident.ts`, suite 10, "Spotter Sees An Accident", tagged `UserWorkflow` and `@live-race`. Purpose: a team member watching Race Control sees a crash, the tow and the repair as they happen.

- It opens its own browser context, signed in as the main test user (`MAIN_USER.storageState`), with two pages: Race Control's Schedule view and its Spotter view, both on Bathurst 12 Hour.
- Before the drive it sets Bathurst's repair threshold to 50 s through the schedule's settings API, and the drive's repair lasts 60 s, so the repair stop counts as one while Bathurst's routine stops (40 to 48 s) stay routine. A lower threshold turns those into repairs and puts the race off plan. Each run re-seeds, so nothing is left behind.
- It starts a drive as suite 004 does (its own client id `e2e-racing-pc-bathurst`, from the race's next lap, the race's time left) at real speed, so the laps add no drift from the plan, with `accidentLap: 1`, `accidentPct: 0.1` and `repairS: 60`. The crash comes about 12 s in; the whole run is under two minutes, and the suite stops the drive once the car is back.

Steps:

1. **The car crashes.** The Incident panel takes Now and Next's place; its title names Jordan Hayes; the Detected tile shows, its caption saying the incident count rose. The Spotter's Around us shows our car as OFF or STP.
2. **It is towed.** The Tow tile shows and is active (`aria-current="step"`). The Spotter shows car 7 as TOW.
3. **It is repaired in the pits.** The Repair tile shows and is active, with time left; Back on track shows an expected time. The Spotter still shows car 7 as TOW: it is in its stall until the repair is done.
4. **It rejoins.** Once the car is back at race pace the incident has ended. Its cost (a little over a minute) is under the 10 min threshold and the schedule is on plan, so the card gives way to Now and Next (`shownIncident`).

The ended card (no tile lit, "Cost" without "so far") is covered by the developer tests: on plan, an ended incident does not show.

### 3.3 Running it, and the video

- **Projects:** a new `live-race` project (desktop, signed in, `workers: 1`, `grep: @live-race`); `desktop` and `phone` leave `@live-race` out. Suite 002, which drives Sebring, is tagged `@live-race` as well, so the two suites that drive a race never run at once, and suite 010 never runs on the phone project.
- **Video:** with `E2E_RECORD=1` the suite's context gets `recordVideo` at 1440 × 900. At the end each page's video is saved (`page.video().saveAs`) as `apps/frontend/e2e-recordings/accident-schedule-view.webm` and `accident-spotter-view.webm`. Without it there is no video. The suite's own context means video never turns on the runner's 3 s pause before every step.
- **`.gitignore`:** `apps/frontend/e2e-recordings/`.
- **`apps/frontend/package.json`:** `e2e:record` runs `E2E_RECORD=1 playwright test --project live-race --grep "Spotter Sees An Accident"`.

## 4. Testing

**Vitest, `schedule-view.utils.test.ts`** (the `incidentView` block is rewritten):

- Tiles: a contact incident has Detected and Back on track; one with a tow and a repair has all four.
- Captions: "Lap N of the stint" with and without a lap; a confirmed and a probable tow; a repair with time left and without; Back on track ended, expected and unknown, with the minutes off track.
- The lit tile: while running, Repair, else Tow, else Detected; none once ended.
- Facts: laps of running with and without a working lap time; the cost's tone at, past and under the threshold; "Cost so far" running and "Cost" ended; "Off plan since" only off plan; the slack fact only with slack used, carrying `lapsLost`.
- `driverChangeOf`: due on the 2nd in a row; due on the 1st, with no count; not due with the same driver next; null on the last slot; null when the slot has no driver.
- `ordinal`: 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st.

**Vitest, `schedule-view.test.tsx`** (the incident card block):

- The title reads "Incident · Ben · stint 2, 20 min in" (it replaces the check that it did not).
- No meter; the region has `data-flag="red"`.
- A running incident's last tile has `aria-current="step"`.
- The order and visibility tests stand.

**E2E:** suite 010 (§3.2). Suite 002 gains the `@live-race` tag.

**Screenshots:** suite 004's two Race Control shots are retaken; `race-control-schedule-desktop.png` shows the new card.

## 5. Docs

- `schedule-adjust-view.md` §2.2: the card's tiles and facts; a Deviations entry linking this spec for the dropped cost bar and the title, which now names the driver and stint after "Incident".
- `apps/frontend/e2e/AGENTS.md`: suite 010 in the tree, the `live-race` project, `npm run e2e:record` and `e2e-recordings/`.
- `Docs/screenshots/README.md`: the off-plan caption, if it describes the card.

## 6. The incident on Plan vs forecast

The first recording showed no incident on the bars: the mark was a 30% red tint across both rows, from the start to now, and a 90 s incident on a 12 h axis is under 3 units wide. The mockup draws it as a solid red hatch on the forecast row.

- **Where:** the forecast row only, as in the mockup; the plan row stays clean. It sits in the row's sequence, not over a slot (§8).
- **Span (`barsOf`):** from the incident's start to its end; while it runs, to when the car is expected back (`expectedBackAt`, as the mockup draws 15:00 to 15:32 at 15:11), else to now; clipped to the axis. The record keeps no tow start, so the mark starts at the crash, seconds before the tow.
- **Look (`plan-bars.tsx`):** a hatch of the danger colour and a darker stripe toward black, outlined in the danger colour, exactly as wide as the time it covers (§8). Its title names what it held and its span: "Tow and repair, 18:42 to ~18:44" (`Tow`, `Repair` or `Incident` otherwise; "to now" with no expected return).
- **Legend:** "Shaded: incident" becomes a hatched swatch with "Off track, tow and repair".
- **Tests:** `barsOf` spans (ended, expected, now, a past expected return) and what each held; the repair block lies on the forecast row with the hatch; suite 010 checks it from the tow and after the car is back.

## 7. The cursor and its time

The second recording showed the cursor at the back of the incident's mark, as though the incident lay ahead: a minimum width grew a short mark forwards from the crash. That width is gone (§8): the repair block is drawn to scale, so while the car is out its span runs from the crash to the expected return (or to now), and the cursor is in it, or on its leading edge when the return is not known. The mockup also labels the cursor "Now 15:11"; the chart did not.

| Question            | Decision                                                                                                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where the time goes | A lime "Now 15:11" flag on the cursor in the top strip, in the viewer's local time (`clock`), kept inside the chart at its edges.                                                                               |
| The time ticks      | Under the forecast row, as the mockup puts its time ticks; their lines still cross both rows. One every 2 h from the race start, the start included, at its time of day (`clock`, as the pill), not race hours. |

- **`ClockTime` (`plan-bars.tsx`):** the cursor as one component: a pole down through the rows with a flag hanging from its top that reads "Now 09:37". The flag trails behind the pole, to its left, with a notch cut in its free end; where there is no room for it between the plot's left edge and the pole (the race's start) it flies ahead of the pole instead (`data-side`). Only hours and minutes show, so the colon is its own span (`data-colon`) that blinks, on for half a second and off for half (`animate-blink`, from `--animate-blink` in `index.css`); with reduced motion it stays on. A screenshot freezes it at its first state, on.
- **`plan-bars.tsx`:** the top strip holds the pill (`data-now-label`), and the cursor runs from it through both rows; a bottom strip holds the tick times. The pill and the cursor show only while now is within the race. The chart's summary ends "now 15:11".
- **Tests:** the view draws the pill with the time over the cursor and the tick times below the rows, and a running incident's repair block holds the cursor. `ClockTime`: the colon is a blinking span of its own and the rest reads "Now 09:37"; the flag's edge is on the pole and its body trails behind it, flipping ahead at the race's start and staying inside the chart at both ends; it is left off before and after the race. Suite 010 checks during the tow that the cursor lies in the repair block, or on its leading edge.

## 8. The forecast row as one sequence

§6 drew the incident over the slot it fell in, so the row held overlapping bars and the time the incident cost was hidden under them. The forecast row is now one sequence, left to right, and the incident is a block in it.

```
Plan      [ TK ] [ TK ] [ BM ] [ BM ] [ TK ] [ TK ] [ BM ] [ BM ]
Forecast  [ TK ] [ TK ] [ BM ] [ BM ] [ TK ] [INC] [ TK ] [ BM ] [ BM ]
```

The gaps between race blocks stand for the normal pit stop. The repair block fills the time from the incident until the car is back on track (the tow, the slow drive back, the stop in the pits past the repair threshold), and every later block sits after it.

| Question                            | Decision                                                                                                                                                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why later slots already move        | `forecastOf` chains each slot from the end of the one before, and the slot under way ends at now + the laps still to drive + the repair time left, so the time lost is already in its end. Nothing changes in the forecast. |
| How the incident joins the sequence | `barsOf` subtracts each incident span from the forecast slots it overlaps. The slot holding it becomes pieces around it (`TK`, `INC`, `TK`). A slot it does not touch is unchanged; one it crosses into is cut at its edge. |
| Width                               | A repair block is exactly the time it covers on the scale. There is no minimum width (the cursor widening of §7 is dropped).                                                                                                |
| Gaps                                | Race blocks keep a one-unit inset at a slot's real start and end, the pit stop. Where a slot is cut by an incident the edge is flush against the repair block: that edge is not a pit stop. A repair block has no inset.    |
| What a piece keeps                  | Its slot number, driver, state (so a driven slot's pieces are all striped) and conflict mark, and its own label once wide enough.                                                                                           |
| The plan row, and a previewed way   | Unchanged: the plan row never shows an incident, and a preview still replaces it. Ways to adjust will draw their own rows with these same blocks, one at a time, in a later step.                                           |

- **`barsOf` (`schedule-view.utils.ts`):** `Bars.forecast` is one ordered list of slot pieces (`kind: 'slot'`, with `cutStart` and `cutEnd` set where an incident cut it) and repair blocks (`kind: 'repair'`: the former `IncidentSpan`). `Bars.incidents` and `widenAround` go.
- **`plan-bars.tsx`:** `Block` takes `padStart` and `padEnd`; `RaceSlot` passes them from the piece's cut flags, `RepairSlot` turns both off and draws no label. The chart's summary counts the repair blocks as incidents.
- **Tests:** `barsOf`: an incident inside one slot, across a slot boundary, two in one slot, one in a pit gap, a running one with an expected return and one without; in each, a carved slot's pieces and its repair add up to its time and later slots do not move. `plan-bars`: a repair block's width is to scale; cut edges are flush and real slot edges are inset; no two blocks on the forecast row overlap. Suite 010 asserts the same no-overlap rule on the recorded run.

## 9. A long repair, shown without waiting for it

Suite 010 runs a 60 s repair: a longer one is real time, and 20 minutes does not belong in every e2e run. What a long repair does to the schedule is shown by a screenshot instead, in suite 004 (the screenshot suites run only on `npm run e2e:screenshots`): Bathurst with a 30 min repair, 17:17 done and 12:43 left.

- **The skip:** the simulator drives the crash, the 5 s stop, the tow and the first 20 s in the stall for real, then skips ahead (`--skip-after-s 20 --skip-left-s 763`): its own repair time jumps to 12:43 left, and it tells the server's clock to move by the same 16:57 (`POST /skip`). The browser's clock is moved by the suite (`page.clock.fastForward`).
- **Why the server's clock, and only it:** the server stamps its race events (the tow, the pit entry) and works out "now" from its own `Date`, while the open stop's length is that "now" less the entry time. Moving only the simulator's frame times would leave a stop 19 minutes old next to a tow stamped now; and a jump in the frame times reads as a gap in the telemetry, which resets the stop under way. So the frame times stay continuous.
- **The shim** (`e2e/Environment/clock.mjs`): loaded into the API server only, in the e2e config's command. It wraps `Date`; timers still run in real time. The suite puts the clock back after it (`afterAll`), since the skew would carry into the suites that follow. Bathurst's own records keep the skewed times, so the step is the last one that uses it.
- **Checked:** the repair tile is lit with 12 minutes left, the race is off plan with Ways to adjust showing its default, and the cursor stands about half way along the repair block. `Docs/screenshots/race-control-schedule-repair-desktop.png` is the result.

## 10. Ways to adjust as a radio group

A previewed way was only a thin green edge on its card, and nothing was selected until one was tapped, so the page gave no sign of which way the forecast shown belonged to.

| Question                   | Decision                                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is selected           | One way, always: the default's until another is chosen. Choosing the selected one changes nothing (there is no tapping it off). When the selected way is no longer offered, or one is applied, the default is selected again. |
| What is previewed          | A way other than the default, laid over the page as before. The default is the forecast the page already shows, so selecting it lays nothing over the page.                                                                   |
| How the selected way shows | Its card has a 2 px green border and a faint green fill (both cards keep a 2 px border, so nothing moves), and its Preview key is the green, lit one. `aria-checked`, `data-selected` and the `ht-navkey` styles carry it.    |
| Semantics                  | `role="radiogroup"` ("Way to adjust"); each Preview key is a `radio` with `aria-checked`. Only the selected one is in the tab order, and the arrow keys move the selection, wrapping round.                                   |

- **The previewed way on the bars:** its forecast is the forecast row. `previewRowsOf` turns its slots into forecast rows (the same ones the slot list shows), and `barsOf({ preview })` draws them as the forecast row, cut around the incident as the default forecast is, with the way's own availability conflicts; the row is labelled Preview. The plan row stays the real plan, so the team sees the plan, and how the way moves the schedule against it. For \"Use the repair for the driver change\" the running driver's slot ends where the incident ends and the next driver's block follows at once. (Before this the preview replaced the plan row and the forecast row was the default's in every preview.)
- **A piece under a minute** of a cut slot is not drawn: a previewed way ends the running slot at the return as the browser reckons it, the incident ends at the return as the server does, and the seconds between are not a stint.
- **`WaysToAdjust` (`ways-to-adjust.model.ts`):** `selected` (a kind, null while nothing is offered); `previewing` is the selected suggestion unless it is the default; `preview(kind)` selects it and no longer toggles off.
- **Tests:** the model (the default selected at first, a non-default previewed, choosing the selected one, the fall back, apply resetting it); the panel (one checked, the card marked, the selection moving by tap and by arrow keys with the tab order); suite 004 chooses the alternative on the 30 min repair, checks that the incident is followed at once by the next driver's block and not by the running driver's, and takes `race-control-schedule-preview-desktop.png` (the bars and the cards). `barsOf`: the preview's slots as the forecast row with the plan row unchanged, its conflicts on its own row, and the sub-minute piece.

## 11. The panel's red

The theme's danger shade (`#e0573c`) mixed into the plate's fill reads brown-orange. The mockup's panel is a truer red on a near-black warm fill, so the panel takes the mockup's own colours: edge, stripes and active border `#e8452c`; fill `#1c1210`; tile borders `#3a2a22`; title and highlighted text `#ffb4a8`. They are set on `.ht-plate[data-tone='incident']` in `index.css` (`--color-danger-500`, `--incident-soft`, `--incident-line`, and the fill after the red plate's own), so only this panel changes: the rest of the app, and the hatched repair block on Plan vs forecast, keep the theme's danger colour for now.

## Results

- `incidentView` returns tiles and facts; `driverChangeOf` and `ordinal` are new. `IncidentCard` renders its own red plate. 63 Vitest tests in the view pass.
- The simulator's `--accident-lap`, `--accident-pct`, `--stopped-s`, `--tow-s` and `--repair-s` play out the crash at real time; the field drives on.
- Suite 010 passes in the `live-race` project with suite 002. `npm run e2e:record` writes both videos to `apps/frontend/e2e-recordings/` (about 105 s each).

### Seen in the recording, outside this spec's scope

The first four are fixed by `Docs/Specs/schedule-repair-stop-live.md`. The last is fixed by `repairThresholdText` (`apps/frontend/src/routes/schedule/schedule.utils.ts`): history and the setup summary write the threshold in minutes when it is a whole or half minute, as the editor sets it, else in minutes and seconds ("50 s").

- **The forecast treats the open repair stop as the end of the slot.** While the car is in its stall, mid-slot, the race reads "Off plan · Ahead of plan −44 min", the driver's projected laps drop, and history records "The schedule went off plan". It goes back on plan once the car rejoins.
- **The Repair tile comes and goes during the stop.** While the car is in its stall, the stop counts as a repair if it has lasted longer than the threshold or its repair time left (read now, as it counts down) is above it (`packages/types/src/schedule-actuals.ts`, `apps/server/src/entities/schedules/actuals-service.ts`). A 60 s repair under a 50 s threshold passes for its first 10 s, fails until the stop is 50 s long, then passes again. In the gap the incident ends at the tow's end, and the panel shows that ended incident (Cost 0 min) because the race is off plan. Any repair shorter than twice the threshold has this gap.
- **At the pit exit the stop is missing for one fetch.** The open stop leaves the live view before the written stop arrives, so the incident briefly ends without its repair.
- **The page fetches actuals, then the forecast** (`ScheduleSetup.#loadRace`), so new actuals render for a moment with the previous plan state: the ended incident flashed back, with its Repair tile, before the forecast said on plan.
- **History writes the repair threshold unrounded:** "set the repair threshold to 0.8333333333333334 min" for 50 s.
- Plan vs forecast marks each incident on the forecast row, hatched red until the car is back on track (§6). The recording shows the mark on Jordan's slot from the crash; the Sebring screenshot shows all four seeded incidents, the two contacts among them, which the old tint left too thin to see.
- The cursor stands inside the incident's mark: a short mark is widened around its span (§7). A "Now" pill with the time sits over the cursor and the time ticks moved under the rows, one every 2 h from the start at its time of day; the recording shows the cursor through the middle of the hatched mark during the tow and the repair.
