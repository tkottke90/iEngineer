# Design: the next stop from stint length and fuel

**Status:** Approved 2026-12-28; implemented. Not yet checked against a real team replay.
**Scope:** `apps/server`, `apps/frontend`, `packages/types`, one additive migration, `contracts/browser-feed.md`.
**Builds on:** `race-control-pit-plan.md`, `pit-plan-fuel-estimate.md`, `per-car-analysis.md`, `multi-driver-tracking.md`.

## Intent

The spotter has to discuss pit strategy with the driver and team. That needs the next stop (and the ones after) even when whoever is driving does not run the client, and even when the server joined mid-race.

Today the Pit plan reads "No pit plan: no telemetry from this car" in that case. The web page tests the hero's live fuel, throttle and brake before it looks at the strategy, so the server's fuel estimate is never shown (found by reading the code; reproduce it first).

## Goals

- A next-stop prediction from our own car's data for this session, with no driver client and no setup once a stint has been seen.
- A head start from figures entered before the race.
- Each number says where it came from.

## Non-goals

Time lost and rejoin changes, planning a stop's contents (fuel, tyres, driver, repairs), pit menu commands (#73), driver adjustment profiles (#74), using rivals' data. (Added after approval: the Driver view's Pit in shows the same next stop as the pit plan.)

## Anti-goals

- A confident number built from a splash, repair or drive-through stop.
- Entry fields taking up the panel during the race.

## Approaches

| Approach                                        | Trade-off                                                       |            |
| ----------------------------------------------- | --------------------------------------------------------------- | ---------- |
| A. Only fix the hidden panel                    | Small, but blank until fuel per lap is known and a stop is seen | rejected   |
| B. Stint length first, fuel on top (includes A) | Works from field data; needs rules for short stops              | **picked** |
| C. Infer from the whole field                   | More data, but other cars' driving is not ours                  | rejected   |

## Prediction

**Full stint:** one of our car's stints in this session that started at the race start or a pit exit, ended at a pit entry, was seen from start to end (not closed by a disconnect or recovery), and is not short. Short means under 75% of tank ÷ fuel per lap; with no fuel per lap, under 75% of the longest stint seen.

**Stint length**, in this order:

1. The median of the last 6 full stints, once there are 3 (or 1, when nothing better below exists).
2. Tank ÷ fuel per lap, whole laps (measured fuel per lap, else the entered one). The tank is `fuel_max_ltr × max_fuel_pct` from the session info.
3. Nothing: the panel asks for figures.

**Next stop:** the lap of the last stop plus the stint length. Past that lap it reads "due now". With an in-car fuel reading from the current stint (live, or counted down from the last one after a hand-over), the laps of fuel left decide instead, so Pit in agrees with Add and Finish (builder's-check call).

**Fuel and lap time:** measured values replace entered ones (lap time after 5 clean laps). The finish rules and laps remaining stay as they are today, using the entered lap time until measured.

**Stops ahead:** the next three at one stint apart, each with its lap, time from now and race time, then the count to the finish. None past the finish; "No more stops" when there are none.

**Stops that took no fuel:** from another PC we cannot see fuel going in, so a stop is assumed to fill (to the entered stop fill, else full). Exceptions, which neither end a stint nor reset the fuel estimate:

- a stop marked **took no fuel** by any signed-in user of the session (it can be undone, is stored, and everyone sees it);
- automatically, once 3 other stops are seen, one whose time on pit road is under half their median. The same control reverses it.

A live fuel reading beats both.

**Splash stops:** any signed-in user of the session can mark a stop **splash** and enter roughly the litres added. The stop ends no full stint; the fuel estimate and countdown start from what was in the tank on arrival (estimated) plus those litres, capped at the tank. Like **took no fuel**, it can be undone, is stored and is seen by everyone. A stop holds one mark: splash, no fuel, or neither (a fill).

**Joining mid-race:** until a stop is seen, when the laps already done exceed one stint, the panel shows the stint length, reads "Next stop unknown", hides Stops ahead and offers **Last stop was on lap**. The value is stored for the session and car, shared, editable, and replaced by the first stop actually seen. Before that point of the race, the countdown runs from the start as usual.

## Data

- **Which sessions count (my call):** stints come from the current session only, so practice runs cannot distort the race. Fuel per lap and lap time measured earlier under the same iRacing session ID (practice, qualifying) are used until this one has its own.
- **Entering figures (my call):** the existing route needs a live session, which is enough because the client is connected before the start. Entering them days ahead is out of scope.
- **Joining mid-race:** estimates start with the first data for the session. Laps and stops from before the server saw any are unknown, and are never invented.
- **Server restart:** our car's recorded stints and stops for the session are read back from PostgreSQL, off the live path. With the database down, the estimate uses what is in memory.
- **Figures:** fuel per lap and stop fill already exist per car and track (`fuel_settings`, `/api/v1/fuel-settings/current`, shared by everyone on the server). Add `lap_time`. Tank is shown, not edited.
- **Stored marks:** the stop mark (with litres) and the entered last-stop lap are new, additive storage; with the database down they cannot be saved and the control says so.
- **Feed:** additive fields on `StrategySnapshot`: stint length and its source, stints counted, stops ahead, and entered beside measured values.

## Panel (Plan tab)

```
PIT PLAN                                   Plan  Laps
PIT IN
7 laps          lap ~612 · about 11:50
[█████████████████░░░░░░░]  stopped lap 588 · 17 of 24
From our last 6 stints

STOPS AHEAD
           Lap      In     Race time
Next      ~612    0:12      18:26
+1        ~636    0:52      19:06
+2        ~660    1:33      19:47
About 6 more to the finish
Last stop: lap 588 · 48 s     [splash] [took no fuel]

FIGURES                                        [Edit ▸]
              Yours    Seen
Fuel / lap    2.90      —
Lap time      1:41.0    1:41.4
Stint         25        24
Bold is in use.

(existing: add litres and finish, pit menu, repairs,
 workings, Pit now, as today)
```

- **Edit** opens the existing right-hand `Drawer`, with fuel per lap, lap time and stop fill filled with the saved values, the tank read-only, and Save and Cancel. It replaces the inline Fuel section.
- "Yours" is what was entered (stint: tank ÷ entered fuel per lap). "Seen" is measured. The one in use is bold. When they differ by over 10%, the row is flagged.
- Before any stop, the countdown shows the whole stint "from your figures". With nothing to go on, it says so and offers **Enter figures**.
- A car with no strategy at all (not our car) keeps today's message.
