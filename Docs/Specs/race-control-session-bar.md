# Design: session and flags bar (Spotter view)

**Status:** Implemented 2026-12-14 on `feat/race-control-session-bar`, with the deviations listed at the end.
**Scope:** `apps/frontend` (a session bar across the top of the Spotter view) and `packages/types` (the `SessionFlags` constant's driver-flag bits are corrected).
**Builds on:** `Docs/Specs/race-control-spotter-view.md`, `Docs/Specs/race-control-pit-plan.md`, `Docs/Specs/race-control-battles.md`. Contract: `Docs/Specs/contracts/browser-feed.md` (race state feed, unchanged).

## Intent

The spotter needs the race-level context at a glance: which flag is out, how long is left, what the session is, whether our car is being shown a flag, and the conditions. A caution or a last lap must be impossible to miss.

Everything needed is already in the race state (`session.flags`, phase, laps and time remaining, session type, weather) and in the strategy (`fuel.raceLapsRemaining`, `fuel.raceLapsEstimated`). This is a frontend change plus a fix to a shared constant.

## Non-goals

- The Driver view. The driver sees the flags and the clock in the sim.
- Flags for other cars. iRacing's `SessionFlags` describes the player's car only; there is no per-car flag in the wire format.
- Counting caution laps, track temperature (not in `WeatherState`), and a server-side flag state.
- Changing the flag race events (`session:flag_*`) or the event feed.

## 1. `SessionFlags` correction

`packages/types/src/race-state.ts` gives the driver-flag bits the wrong values and has no `black`. They become, per `irsdk_defines.h` (and the Tauri client's debug panel):

| Name         | Value                      |
| ------------ | -------------------------- |
| `black`      | `0x10000` (new)            |
| `disqualify` | `0x20000` (was `0x10000`)  |
| `servicible` | `0x40000` (was `0x20000`)  |
| `furled`     | `0x80000` (was `0x40000`)  |
| `repair`     | `0x100000` (was `0x80000`) |

Nothing reads these five today apart from a server test fixture that ORs `servicible` into a frame; it keeps passing. Rebuild the types package after the change.

## 2. What the bar shows

### Main flag

One at a time, the first that applies:

| Order | When                         | Label                                                        | `data-flag` | Bar                                                              |
| ----- | ---------------------------- | ------------------------------------------------------------ | ----------- | ---------------------------------------------------------------- |
| 1     | `red`                        | `Red flag`                                                   | `red`       | danger tint                                                      |
| 2     | `checkered`                  | `Checkered`                                                  | `checkered` | chequered chip, neutral bar                                      |
| 3     | `caution` or `cautionWaving` | `Caution`                                                    | `caution`   | warning tint                                                     |
| 4     | `white`                      | `White · last lap`                                           | `white`     | white outline                                                    |
| 5     | `yellow` or `yellowWaving`   | `Yellow · local`                                             | `yellow`    | chip only, no tint (a local yellow is not a full-course caution) |
| 6     | `green`, or phase `Racing`   | `Green`                                                      | `green`     | normal                                                           |
| 7     | none of the above            | the phase: `Pre-session`, `Formation`, `Finished` (PostRace) | `none`      | normal, no chip colour                                           |

`Caution` phase with none of bits 1–5 set (the phase machine lags a frame) shows `Caution`.

### Milestones

Small tags after the flag, in this order, each only while its bit is set: `1 to green` (`oneLapToGreen`), `10 to go` (`tenToGo`), `5 to go` (`fiveToGo`), `Halfway` (`crossed`).

### Clock

- Laps known (`session.lapsRemaining` not null): `18` `laps to go` (`1` `lap to go`). If time is also known: `· 41:10 left`, muted.
- Time only: `28:40` `left`, then `· ~14 laps` when `strategy.fuel.raceLapsRemaining` is known (the `~` because it is estimated).
- Neither: `—`.
- Time is `m:ss` under an hour, `h:mm:ss` from an hour; seconds are floored.
- After the clock: `<session type> · <phase>`, e.g. `Race · Racing` (phase words as in the table above; `Caution` for Caution).

### Our car's flags

Chips, only while the bit is set and only with a player car (`race.hero` not null; spectating, the bits do not describe our car):

| Bit          | Chip                   | Colour                     |
| ------------ | ---------------------- | -------------------------- |
| `blue`       | `Blue flag`            | blue (`chip-ring-blue`)    |
| `black`      | `Black flag`           | black with a light outline |
| `furled`     | `Black flag (warning)` | black with a light outline |
| `repair`     | `Meatball · repair`    | black with an orange disc  |
| `disqualify` | `Disqualified`         | danger                     |

### Weather

On the right: `Air 24°C · 50% · wind 2 m/s · Clear`. Temperature rounded, humidity as a whole percent (`humidity` is 0–1), wind to one decimal under 10 m/s, else whole; a part that is not a finite number (or empty skies) is left out; nothing at all shows nothing.

## 3. Layout

- From `lg`: a slim full-width bar over all three columns, above the track block and the Pit plan. Grid rows become `auto auto auto auto 1fr`; the Pit plan moves to `lg:row-start-2 lg:row-span-4`.
- Below `lg`: the first thing in the view, wrapping onto two lines as needed.
- It is a plate (`.ht-plate`, `section aria-label="Session"`) with `data-flag`; the tint is CSS on `data-flag` using theme tokens.
- Shown whenever there is a session (the view already shows "No session" otherwise). It dims with the rest of the view when the feed is stale or in error, so an old flag never looks current.

## 4. Files

```
packages/types/src/race-state.ts                           SessionFlags driver bits
apps/frontend/src/routes/race-control/session-bar.utils.ts mainFlag, milestones, heroFlags, clock, weatherLine
apps/frontend/src/routes/race-control/session-bar.tsx      SessionBar
apps/frontend/src/routes/race-control/spotter-view.tsx     the bar first; grid rows; Pit plan rows
apps/frontend/src/index.css                                data-flag tints, chequer
Docs/Specs/race-control-spotter-view.md                    later-work line
```

## 5. Testing

Frontend (Vitest):

- `mainFlag`: every row of the order; precedence pairs (caution with white → Caution, red over everything, checkered over caution); `Racing` with no bits → Green; `Caution` phase with no bits → Caution; no bits before the start → the phase.
- `milestones`: each tag; order; none.
- `heroFlags`: each chip; several at once; none.
- `clock`: laps; one lap; laps with time; time with and without the estimate; neither; the hour format.
- `weatherLine`: all parts; missing parts; nothing.
- `SessionBar`: `data-flag`; our flags hidden without a player car.
- `SpotterView`: the Session bar first in order; `lg:col-span-3`; the Pit plan has `lg:row-start-2` and `lg:row-span-4`.

By eye: the Spotter stand-in API cycling green, caution, white and checkered, with a blue flag for us, at 375, 1024 and 1440 px.

Against the real server: `npm run sim -- --race-laps 6 --caution-lap 2 --yellow-lap 4 --blue-lap 5` drives green, a two-lap caution (waving as it comes out, one lap to green on its last lap), green, a local yellow on lap 4, a blue flag for us on lap 5, the white flag on lap 6 and the checkered flag after it.

Gates: the frontend's typecheck, test and build; the types build; the server's typecheck and test (the constant change); the root lint.

## Deviations

- Once the race is over (phase `PostRace`) the clock is hidden: it read `0 laps to go` beside `Checkered` and `Race · Finished`.
- Wind shows one decimal under 10 m/s, so the example reads `wind 2.0 m/s`.
