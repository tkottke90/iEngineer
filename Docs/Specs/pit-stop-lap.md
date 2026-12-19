# Design: the lap of the player's pit stop

**Status:** Implemented 2026-12-13 on `fix/pit-stop-lap`.
**Origin:** bug #6 in `Docs/plans/pipeline-flagged-bugs.md` (a pit stop with no lap counter is recorded on lap 0).
**Scope:** `apps/server` only: `StrategyEngine`, tests and docs. No type, schema or hub changes.

## Intent

When the player enters pit road, `StrategyEngine.trackPit` (`apps/server/src/entities/strategy-engine.ts`) opens the stop with `lap: frame.lapCompleted ?? 0`. If the live frame lacks `LapCompleted`, the stop is recorded on lap 0.

`LapCompleted` is a Car-scope variable (`Docs/Specs/contracts/redis-streams.md`), and the client gates it off only after `IsOnTrack` has been false for 1 s. The player is on track when entering pit road, so with the real client a missing counter at pit entry is rare. It can still happen: a frame without the field, an older client, or a replay that cannot supply it.

The cost is more than a wrong lap number:

- **Two writers.** The player's car has two pit-stop writers: `StrategyEngine`, which has fuel and service details, and `CarTracker`, which works from the session stream.
- **The merge keys on the lap.** `AnalysisPipeline` drops `CarTracker`'s copy when `heroStopLaps` already holds that lap.
- **A duplicate row.** A stop on lap 0 does not match `CarTracker`'s real lap, so both copies are written. Their `enteredAt` differs (the live frame's time against the session frame's), so the unique key on `(session_key, car_idx, entered_at)` does not catch the duplicate, and the player gets two rows for one stop.

The lap can usually be recovered from data already at hand, which keeps the record and the merge intact. `PitStopRecord.lap` and `pit_stops.lap` stay non-null.

## The pit-entry lap

On pit entry (`!wasOn && isOn` in `trackPit`), `StrategyEngine` computes `pitEntryLap(frame, receivedAt)`, the first known of:

1. **The live frame's counter.** `frame.lapCompleted`, the source used today.
2. **The session frame's counter for the player.** `this.session.carIdxLapCompleted[frame.playerCarIdx]`, used only when all of these hold:
   - `frame.playerCarIdx` is not null;
   - the value is 0 or more (−1 means not in the world);
   - `this.sessionReceivedAt` is within `LIVE_STALE_MS` (2,000 ms, from `telemetry-store.ts`) of the live frame's `receivedAt`, in either direction.

   `CarTracker` uses this counter, so the two writers agree and the merge deduplicates.

3. **The last counter seen.** `this.lastLapCompleted`, the last `LapCompleted` `StrategyEngine` saw this session.
4. **Otherwise `null`.**

When `pitEntryLap` is `null`, `trackPit` opens no stop: `this.pit` stays `null`, so service tracking and the pit-exit branch skip it, and `onPitStop` never fires for it. `CarTracker`'s record of the stop then passes through the existing 500 ms merge in `AnalysisPipeline`, with its session-frame lap and no fuel details. That is what already happens for a stop during a live-stream gap.

`trackPit` needs the live frame's `receivedAt`. `onLive(frame, receivedAt)` already receives it, and passes it through.

## Outcomes

| Lap source                                            | Rows for the stop                                                | Fuel and service details       |
| ----------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------ |
| The live frame, the session frame or the last counter | One, written by `StrategyEngine`; `CarTracker`'s copy is dropped | Kept                           |
| None                                                  | One, written by `CarTracker`                                     | None, as for a live-stream gap |

Unchanged:

- `PitStopRecord`, `pit_stops` and `CarTracker`;
- the hub;
- the parity script. The simulator always sends `LapCompleted`, so parity is unaffected; this is verified, not assumed.

## Tests

Developer-testing rules apply: one scenario per `it`, tagged with `TestTypes`.

| Unit                                                                         | Scenarios                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `StrategyEngine` (`strategy-engine.test.ts`, unit)                           | Uses the live `LapCompleted` when present. Uses the session frame's player lap when the live frame lacks it. Skips a session frame received more than 2,000 ms from the live frame and uses `lastLapCompleted`. Skips a session value of −1. Records no stop when no source gives a lap: `onPitStop` is not called and `lastStop` stays null. |
| `AnalysisPipeline` (`analysis-pipeline.test.ts`, orchestration, wire format) | A player stop whose live frames lack `LapCompleted` is persisted once, with the session frame's lap and `StrategyEngine`'s fuel fields. A player stop with no lap from any source is persisted once, from `CarTracker`.                                                                                                                       |

Gates:

- in `apps/server`: `npm run typecheck && npm run lint && npm test`;
- `npx tsx scripts/pipeline-parity.mts --redis redis://localhost:6379/15` still reports that all scenarios match.

## Docs

`Docs/plans/pipeline-flagged-bugs.md`:

- tick #6;
- add the duplicate-row effect, which the original entry missed.

## Delivery

Branch `fix/pit-stop-lap` from `replace-hono-preact`, with two commits, each passing the gates:

1. The code and tests.
2. The docs.
