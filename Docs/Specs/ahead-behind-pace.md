# Design: Ahead / Behind in laps, and 5-lap pace

**Status:** Implemented 2026-12-28. Plan: `Docs/plans/ahead-behind-pace.md`.
**Scope:** `apps/server` (car tracking, race state), `packages/types`, `apps/frontend` (the Spotter view's Ahead / Behind plate).

## Intent

The spotter reads the plate at a glance. A gap of more than a lap is shown in laps, and each neighbour's recent pace is compared with ours, so it is clear whether that car is gaining on us or falling back.

## What it shows

```
BEHIND
▼ #13 Devin Sandoz                      −01 Lap
L05 01:41.2 · 0.4 s/lap faster than us
Steady
```

- **Gap:** once the cars are a whole lap or more apart by track position (`lapCompleted + lapDistPct`, as Standings does): `+01 Lap` / `−02 Laps` (whole laps, rounded down). Otherwise seconds, as today.
- **Pace line:** their average, then the difference from ours: `faster than us` or `slower than us`, `same as us` within 0.05 s. Toned as the live trend is (a threat behind is red, a gain ahead is lime).
- **Live trend line:** same wording and rules, numbers padded (`Catching 0.2 s/lap · ~07 laps`, `<01 lap`).
- **Padding:** every number on this plate has at least two digits before any decimal point: gap (`+01.4s`), laps, lap count, lap time (`01:41.2`), lap counts to contact. The `s/lap` values (pace difference and trend rate) are not padded. Car numbers are identifiers and stay as they are (`#7` and `#07` can be different cars). The Driver view's Gaps plate is not padded.

## Non-goals

- The Driver view's Gaps plate, Standings and Around us.
- Changing the gap model, its closing rate or its events.
- Laps to contact from the 5-lap pace.

## Which laps count

- The last 5 **clean** laps: a lap time above 0, not a pit in-lap or out-lap, and not run under caution (any part of it).
- Fewer than 5: average what there is and label it (`L03`). None: `L05 —`.
- The difference shows only when both cars have at least one clean lap.
- The laps belong to the car, so they carry across a driver swap.
- A new session, or a lap counter going backwards, clears them.

## Approaches

| Approach                          | Trade-off                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Server, in memory (chosen)**    | One source, same method for every car, no database. A server restart empties it until new laps are run. |
| Read saved laps from the database | Survives a restart, but needs a second fetch kept in step with the live feed, and an outage blanks it.  |
| Count laps in the browser         | No server change, but a reload wipes it and it cannot tell which laps were clean.                       |

## Parts

- A small `LapPace` tracker, fed by `CarTracker`, keeps each car's last 5 clean lap times and sets `CarState.paceAvg` (seconds, or null) and `CarState.paceLaps` (0–5). Our car is computed the same way. It does not use `CarLapTracker`'s records, which read the lap time at the line (see below).
- The browser computes the difference. Additive fields on the race state, so a minor version.
- `Docs/Specs/contracts/browser-feed.md` documents the two fields.

## Lap time timing

`CarIdxLastLapTime` may update shortly after the lap counter does, which would record the previous lap's time. The fixtures hold no valid lap times, so this is unverified. `LapPace` therefore reads the time 5 s after the line, which is right either way.

## Left to the builder

Text layout and tests (server: the window and each exclusion; web: the lap and pace text).
