# Design: Ahead / Behind in laps, and 5-lap pace

**Status:** Proposed, awaiting approval.
**Scope:** `apps/server` (car tracking, race state), `packages/types`, `apps/frontend` (the Spotter view's Ahead / Behind plate).

## Intent

The spotter reads the plate at a glance. A gap of more than a lap is shown in laps, and each neighbour's recent pace is compared with ours, so it is clear whether that car is gaining on us or falling back.

## What it shows

```
BEHIND
▼ #13 Devin Sandoz                      −1 Lap
L5 1:41.2 · 0.4 s/lap faster than us
Steady
```

- **Gap:** once the cars are a whole lap or more apart by track position (`lapCompleted + lapDistPct`, as Standings does): `+1 Lap` / `−2 Laps` (whole laps, rounded down). Otherwise seconds, as today.
- **Pace line:** their average, then the difference from ours: `faster than us` or `slower than us`, `same as us` within 0.05 s. Toned as the live trend is (a threat behind is red, a gain ahead is lime).
- **Live trend line:** unchanged.

## Non-goals

- The Driver view's Gaps plate, Standings and Around us.
- Changing the gap model, its closing rate or its events.
- Laps to contact from the 5-lap pace.

## Which laps count

- The last 5 **clean** laps: a lap time above 0, not a pit in-lap or out-lap, and not run under caution (any part of it).
- Fewer than 5: average what there is and label it (`L3`). None: `L5 —`.
- The difference shows only when both cars have at least one clean lap.
- The laps belong to the car, so they carry across a driver swap.
- A new session, or a lap counter going backwards, clears them.

## Approaches

| Approach | Trade-off |
| --- | --- |
| **Server, in memory (chosen)** | One source, same method for every car, no database. A server restart empties it until new laps are run. |
| Read saved laps from the database | Survives a restart, but needs a second fetch kept in step with the live feed, and an outage blanks it. |
| Count laps in the browser | No server change, but a reload wipes it and it cannot tell which laps were clean. |

## Parts

- `CarTracker` keeps each car's last 5 clean lap times from the laps `CarLapTracker` emits, adds the caution exclusion, and sets `CarState.paceAvg` (seconds, or null) and `CarState.paceLaps` (0–5). Our car is computed the same way.
- The browser computes the difference. Additive fields on the race state, so a minor version.
- `Docs/Specs/contracts/browser-feed.md` documents the two fields.
- A lap released late (the lap after a pit exit is held) must not count: it is excluded as an out-lap anyway.

## To verify while building

- `CarIdxLastLapTime` may update shortly after the lap counter does, which would record the previous lap's time. Check against recorded telemetry; if it does, read the time when it changes, not at the line.

## Left to the builder

Text layout, how the caution exclusion reaches the tracker, and tests (server: the window and each exclusion; web: the lap and pace text).
