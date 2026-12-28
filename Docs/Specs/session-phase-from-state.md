# Design: session phase from `SessionState`

Status: built.

## Problem

The Spotter view's flag chip stayed on `Pre-session` through Practice, Qualify and Race.
The server leaves `PreSession` only when it sees a start or green flag bit (`derivePhase`,
`apps/server/src/entities/session-processor.ts`). iRacing does not hold those bits while cars race:
the recordings in `fixtures/crash-telemetry/` show `SessionState` 4 (racing) with no green bit.
A server that misses the start never leaves `PreSession`.

The simulator hides this: it always sends `SessionState` 4 with the green bit set.

## Goals

- The phase follows what iRacing reports, including when the server joins mid-session.
- `npm run sim` shows the bug before the fix and its absence after it.

Not a goal: any change to the top panel, or to the flag bits it shows (red, checkered, caution, white, yellow).

## Approaches

| Way                                                             | Trade-off                                        |
| --------------------------------------------------------------- | ------------------------------------------------ |
| **Derive the phase from `SessionState` on the server (chosen)** | Fixes the chip, car status and triggers at once. |
| Work around it in the panel                                     | Fixes the label only.                            |
| Guess from moving cars or counted laps                          | Fragile, and `SessionState` already answers it.  |

For the simulation:

| Way                                                       | Trade-off                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| **A `--weekend` mode in `simulate-session.mjs` (chosen)** | One command; the timeline can be unit tested like the accident scenario. |
| A hand-written `--fixture` recording                      | No new code, but thousands of hand-made frames that nobody can edit.     |
| A separate script                                         | Duplicates the publisher.                                                |

## The phase

Evaluated on every frame, so it can also go backwards.

| `SessionState`          | Phase                                                      |
| ----------------------- | ---------------------------------------------------------- |
| 1 get in car, 2 warmup  | `PreSession`                                               |
| 3 parade laps           | `Formation`                                                |
| 4 racing                | `Caution` with `caution` or `cautionWaving`, else `Racing` |
| 5 checkered, 6 cooldown | `PostRace`                                                 |
| 0 or no live frame      | unchanged                                                  |

Practice and qualifying therefore show `Green` while running.

## Car status outside a race

Car status treats `Racing` as a race. Practice and qualifying will now be `Racing`, where slow laps are normal and
leaving the track for the garage is not a tow. `slow` and `towing` are limited to race sessions;
off track and stopped apply everywhere.

## The simulation

```bash
npm run sim -- --weekend
```

One sub-session, `SessionNum` 0, 1 and 2, with a session event on each change:

| Session  | States, in order                                                                            |
| -------- | ------------------------------------------------------------------------------------------- |
| Practice | get in car → racing → checkered                                                             |
| Qualify  | get in car → racing → checkered                                                             |
| Race     | get in car → parade → racing → caution → racing → black flag (our car) → racing → checkered |

- **No frame carries the green or a start bit.** This stands for a server that missed the start, the reported failure.
- Each state lasts `--state-s` real seconds (default 10), and the terminal prints the session, the state and the
  chip to expect.
- The existing sim options and default behaviour do not change.

Expected in the Spotter view:

|                     | Before the fix | After                                        |
| ------------------- | -------------- | -------------------------------------------- |
| Every running state | `Pre-session`  | `Green` (`Caution` under the race's caution) |
| Parade              | `Pre-session`  | `Formation`                                  |
| Checkered           | `Checkered`    | `Checkered`, clock hidden                    |

## Order of work

1. Add `--weekend`; run it against the current server and see the "before" column.
2. Fix the server, test first: a mid-session join with no green bit, and each state in the table.
3. Run the same command and see the "after" column.

## Left to the builder

Function and file layout, and lap and car motion within each state.
