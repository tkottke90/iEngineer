# Design: gap model pairs, rates and battle events

**Status:** Implemented 2026-12-13 on `fix/gap-model-battles`.
**Origin:** bugs #2 (stale battles in `activeBattles`) and #3 (`gap:pulling_away` inverted and repeating) in `Docs/plans/pipeline-flagged-bugs.md`. Also covers two problems found while designing: phantom cars being paired, and the gap model's lap time not being a lap time.
**Scope:** `apps/server` only: `GapModelEngine`, its wiring in `SessionProcessor`, the parity script and docs. No shared types change, and the hub is untouched.
**Changed by:** `Docs/Specs/race-control-battles.md` (2026-12-14): pairs are within a class, and every pair is sent to the browser as `signals.gaps`.

## Intent

`GapModelEngine` (`apps/server/src/entities/gap-model.ts`) pairs cars that are next to each other in position order. It tracks each pair's gap and battle status, emits `gap:*` race events and feeds `signals.activeBattles` in the race state. It has five faults:

1. **Pairs are never removed.** Only adjacent pairs are updated on each frame, and a pair is deleted only by `reset()` at a session change. A pair last marked `battle` or `closing` stays in `activeBattles` after the cars separate. When the cars become neighbours again, the first closing rate is computed from the gap they had back then.
2. **Phantom cars are paired.**
   - `SessionProcessor` adds a placeholder car for every slot in the `CarIdx*` arrays. The SDK's arrays have 64 slots, and the client publishes them as they are.
   - Empty slots, the pace car and cars not yet classified all have position 0, so they sort to the front and get paired.
   - If such slots report an F2 time of 0, every pair among them counts as a battle.
   - This is not confirmed against a real frame: the local stream was empty, and the simulator sends only the cars it simulates.
3. **Rates are per frame.** `closingRate = prevGap − gapSeconds` is the change between two session frames (15 Hz live, 2 Hz in the simulator). It is then compared against thresholds meant in seconds per lap, and it makes `lapsToContact` a number of frames.
4. **The lap time is not a lap time.** `SessionProcessor` passes the hero's `CarIdxEstTime`, iRacing's estimated time to reach the car's current position on track. It is about 0 at the start/finish line, so the lapped check (gap > 0.8 × lap time) marks every pair as lapped near the line.
5. **`gap:pulling_away` is inverted and repeats.** It fires when the gap is shrinking. Once its counter reaches 2 it never resets, so it fires on every frame.

The hub has the same code. Its stream overlays read `activeBattles` (`apps/hub-server/src/overlays/context-builder.ts`), so the hub shows these faults today. The fix still lands in the server only, the decision taken for `Docs/Specs/unknown-is-null.md`.

## Pairing

**Classified cars only.** A car is paired only when `position > 0`, `classPosition > 0` and `lapCompleted >= 0`. That second test is `CarTracker`'s "lap < 0 means not in the world" rule. Cars on pit road are paired: their race position is real.

**Within a class.** Cars are grouped by `carClassId`. On each frame each group is sorted by `classPosition`, with car index breaking ties, and each adjacent couple within a group is a pair. A single-class race pairs as by overall position; in a multi-class race a car of another class between two cars never splits their pair, so `gap:*` events are always about two cars of one class.

**A pair has no order.** The key is the two car indices in ascending order (`"3-7"`), not `"<lead>-<trail>"`. Its `leadCarIdx` and `trailCarIdx` are set from that frame's order. A pass inside a battle keeps the same pair and its history, rather than starting a new pair that fires `gap:battle` again.

**Pruning.** After each update, every pair that was not adjacent on that frame is removed with its samples and state. A pair that forms again later starts fresh. Removing a pair whose status is `battle` or `closing` emits `gap:resolved` with its last lead and trail. Removing an `open` or `resolved` pair emits nothing.

**`activeBattles`** is built from the remaining pairs whose status is `battle` or `closing` (`SessionProcessor`, unchanged). **`gaps`** carries every remaining pair (`GapPair` in `packages/types/src/race-state.ts`), for the Race Control views.

## The closing rate

**Inputs.** The signature is `update(field: Record<number, CarState>, nowMs: number): GapUpdateResult`, where `nowMs` is the session frame's `frame.ts`. The `SessionState` parameter and its `estimatedLapTime` go.

**Gap.** `gapSeconds = |lead.gapToLeader − trail.gapToLeader|`, computed on every frame.

**Samples.** Each pair keeps `(nowMs, gapSeconds)` samples for the last 10,000 ms. On each update the new sample is added and older ones are dropped.

**Reference lap time.** For each pair, the reference is the trailing car's `lastLapTime` if it is above 0, else its `bestLapTime` if that is above 0, else `null`.

**`closingRate` (s/lap; positive means the gap is shrinking).**

- `slope` is the least-squares slope of `gapSeconds` against time over the samples, in seconds of gap per second.
- `closingRate = −slope × referenceLapTime`.
- It is `null` when the samples span less than 5,000 ms, when there are fewer than 3 samples, or when the reference lap time is `null`.

**`lapsToContact`** is `gapSeconds / closingRate` when `closingRate > 0`, otherwise `null`. It is computed whatever the status, so the `gap:closing` payload carries it.

**Lapped.** A pair is lapped when `trail.gapToLeader < 0`, or when the reference lap time is known and `gapSeconds > 0.8 × referenceLapTime`. When the reference lap time is unknown, the pair is not lapped.

**`GapEntry`** keeps `leadCarIdx`, `trailCarIdx`, `gapSeconds`, `lapsToContact` and `battleStatus`. `closingRate` becomes `number | null`, and `gapTrend` is removed: it duplicated `closingRate` with the opposite sign, and nothing reads it. The shared `GapModel` type in `packages/types` and the unused `GapTable` component are not touched.

## Statuses

The constants are:

| Constant             | Value     |
| -------------------- | --------- |
| `BATTLE_GAP`         | 1.0 s     |
| `RESOLVE_GAP`        | 1.5 s     |
| `RESOLVE_AFTER_MS`   | 2,000     |
| `CLOSING_ENTER_RATE` | 0.1 s/lap |
| `PULLING_AWAY_RATE`  | 0.3 s/lap |
| `RATE_WINDOW_MS`     | 10,000    |
| `MIN_RATE_SPAN_MS`   | 5,000     |
| `MIN_RATE_SAMPLES`   | 3         |
| `LAPPED_FRACTION`    | 0.8       |

A lapped pair is `open`. For a pair that is not lapped, the rules are checked in this order:

| From                 | To         | When                                                                                                                                                                                                      |
| -------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| any                  | `battle`   | `gapSeconds ≤ BATTLE_GAP`                                                                                                                                                                                 |
| `battle`             | `resolved` | `gapSeconds > RESOLVE_GAP` continuously for at least `RESOLVE_AFTER_MS`, measured from the first frame above it. A frame at or below `RESOLVE_GAP` restarts the count. Otherwise the pair stays `battle`. |
| `open` or `resolved` | `closing`  | `closingRate > CLOSING_ENTER_RATE` (the gap is above `BATTLE_GAP` by this point)                                                                                                                          |
| `closing`            | `open`     | `closingRate` is `null` or at most 0                                                                                                                                                                      |
| otherwise            | unchanged  |                                                                                                                                                                                                           |

A new pair starts `open`, and its first update applies these rules.

## Events

All gap events keep their payload shapes and the envelope `lapNumber: null`, `lapDistPct: null`.

| Event              | Fires                                                                                                                                               | Payload                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `gap:battle`       | On a transition into `battle`                                                                                                                       | `{ leadCarIdx, trailCarIdx, gapSeconds }`                                                  |
| `gap:closing`      | On a transition into `closing`                                                                                                                      | `{ leadCarIdx, trailCarIdx, gapSeconds, lapsToContact }`                                   |
| `gap:resolved`     | When a pair leaves the active statuses (`battle`, `closing`) for any reason: `battle` → `resolved`, `closing` → `open`, becoming lapped, or removal | `{ leadCarIdx, trailCarIdx }`                                                              |
| `gap:pulling_away` | Once per episode, while the pair is `battle` or `closing` and `closingRate < −PULLING_AWAY_RATE`                                                    | `{ leadCarIdx, trailCarIdx, gapDelta }`, where `gapDelta = −closingRate` (positive, s/lap) |

**`gap:pulling_away` episodes.** The event re-arms when `closingRate` is `null` or at least `−PULLING_AWAY_RATE`, or when the pair leaves the active statuses. The 5-second minimum span of the rate window replaces the old "2 ticks" counter.

The condition is checked against the status after this frame's transition. A `closing` pair whose rate drops to 0 or below becomes `open` on that same frame, so in practice `gap:pulling_away` fires only from `battle`, which keeps the rule simple.

**`closing` → `open`** emits `gap:resolved`, so every `gap:battle` and `gap:closing` gets exactly one end. The event means the pair is no longer active, not that the cars finished a battle.

`GapUpdateResult.changed` still lists the entries whose status changed on this update. A removed pair is not listed in it.

## Wiring

In `SessionProcessor.process`, the gap model call becomes `this.gapModel.update(current.field, frame.ts)`. The `heroEst` lookup, the 90 s fallback and the `as never` cast are deleted. Gap events still go through `emit(evt.type, null, null, evt.payload)`, and `activeBattles` is still built from `getEntries()`.

## Parity script

`blankKnownDivergences` in `scripts/pipeline-parity.mts` gains two rules, and its comment points here:

- Every race event whose `type` starts with `gap:` is removed: from published messages, from `lpush` writes, and from the event-ring lists in the final Redis state.
- `signals.activeBattles` is blanked in every race-state snapshot.

All other events must still match exactly, in order. The comment notes one limit: the ring is trimmed to 100 entries, so the filtered rings match only while a scenario publishes fewer than 100 events. The built-in scenarios publish about 20.

## Tests

`apps/server/src/entities/gap-model.test.ts` is rewritten, following the developer-testing rules: unit tests, tagged with `TestTypes`, one scenario per `it`.

| Area      | Scenarios                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pairing   | A car at position 0 is left out; a car at lap −1 is left out; a car at class position 0 is left out; pairs follow class position order, not car index; two classes interleaved overall pair within their class, each pair's gap between its own cars; a class of one gives no pair; a single classified car gives no pairs; a pass within a battle keeps one pair and emits no second `gap:battle`; passing a car of another class keeps a car's class pair |
| Pruning   | A pair that is no longer adjacent is removed from `getEntries()`; removing a `battle` pair emits `gap:resolved`; removing a `closing` pair emits `gap:resolved`; removing an `open` pair emits nothing; a pair that forms again reports a `null` rate on its first update                                                                                                                                                                                   |
| Rate      | `null` with a 4,999 ms span; `null` with 2 samples; `null` without a lap time; the correct s/lap for a constant slope; samples older than 10,000 ms do not affect the slope; `lastLapTime` is preferred over `bestLapTime`; `bestLapTime` is used when `lastLapTime` is 0                                                                                                                                                                                   |
| Lapped    | `trail.gapToLeader < 0` makes the pair `open`; a gap above 0.8 × lap time makes it `open`; with no lap time a large gap is not lapped                                                                                                                                                                                                                                                                                                                       |
| Statuses  | `battle` at exactly 1.0 s; still `battle` at 1.4 s; `resolved` after 2,000 ms above 1.5 s but not after 1,999 ms; a dip to 1.5 s restarts the count; `closing` above 0.1 s/lap but not at 0.1; `closing` → `open` at a rate of 0; `resolved` → `closing`                                                                                                                                                                                                    |
| Events    | `gap:battle` and `gap:closing` fire once each on entry; `gap:resolved` on each exit path (resolve, stop closing, lapped, removal); `gap:pulling_away` fires once per episode, fires again after re-arming, and does not fire while the gap is shrinking; `gapDelta` is positive; `lapsToContact` is `gapSeconds / closingRate`                                                                                                                              |
| `reset()` | Clears pairs and samples                                                                                                                                                                                                                                                                                                                                                                                                                                    |

`apps/server/src/entities/session-processor.test.ts` gains two cases:

- (orchestration) The gap model receives the session frame's `ts`.
- `activeBattles` drops a battle once the pair is no longer adjacent.

Gates:

- `npm run typecheck && npm run lint && npm test` in `apps/server`;
- the root `npm run typecheck`;
- `npx tsx scripts/pipeline-parity.mts --redis redis://localhost:6379/15` reporting that all scenarios match.

## Docs

- `Docs/plans/pipeline-flagged-bugs.md`:
  - tick #2 and #3;
  - mark "A lap-time estimate of 0 makes every pair count as lapped" as fixed.
- `apps/server/AGENTS.md`: the deliberate-difference bullet in "Analysis pipeline" names the gap model and points here.

## Delivery

Branch `fix/gap-model-battles`, cut from `fix/unknown-is-null`, which supplies the parity normalizer. It has two commits, each passing the gates:

1. `GapModelEngine`, the `SessionProcessor` wiring and both test files.
2. The parity rules and the docs.
