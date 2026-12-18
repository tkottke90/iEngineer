# Design: gaining and losing on us (battles in class)

**Status:** Implemented 2026-12-14 on `feat/race-control-battles`, with the deviations listed at the end.
**Scope:** `apps/server` (the gap model pairs within a class; the race state carries the pairs) and `apps/frontend` (an Ahead / Behind plate on the Spotter view, trend lines in the Driver view's Gaps plate).
**Builds on:** `Docs/Specs/gap-model-battles.md` (changed here), `Docs/Specs/race-control-spotter-view.md`, `Docs/Specs/race-control-pit-plan.md`. Contract: `Docs/Specs/contracts/browser-feed.md`.

## Intent

The spotter and the driver need to know, for the car directly ahead and directly behind in our class: how big the gap is, whether it is shrinking or growing and how fast, and how many laps until contact. "#88 is 0.3 a lap faster, on you in 2 laps."

The gap model already measures this for adjacent pairs, but pairs cars by overall position and keeps the numbers on the server. This change pairs cars within each class, which is what a spotter means by a battle, and sends the pairs to the browser.

## Non-goals

- A list of every battle in the field.
- Marking battles in Standings or Around us.
- Changing the closing-rate, status or event rules of the gap model (only its pairing changes).

## 1. Server

### Pairing within a class

`GapModelEngine.update` (`apps/server/src/entities/gap-model.ts`):

- A car is paired when `position > 0`, `classPosition > 0` and `lapCompleted >= 0`.
- Cars are grouped by `carClassId`; each group is sorted by `classPosition` (car index breaks ties); each adjacent couple within a group is a pair.
- Unchanged: the order-free pair key and its history through a pass, pruning of pairs no longer adjacent (and its `gap:resolved`), the closing rate, laps to contact, the status rules, the lapped check, and the gap (`|trail.gapToLeader − lead.gapToLeader|`).
- A single-class race pairs exactly as before.
- Consequence: `gap:*` race events are always about two cars of one class.

### Sending the pairs

- `packages/types/src/race-state.ts` gains `GapPair { leadCarIdx; trailCarIdx; gapSeconds; closingRate: number | null; lapsToContact: number | null; battleStatus: 'open' | 'closing' | 'battle' | 'resolved' }`, and `DerivedSignals` gains `gaps: GapPair[]`. The gap model's `GapEntry` and `BattleStatus` become these types.
- `session-processor.ts` sets `gaps: this.gapModel.getEntries()` with `activeBattles` on each frame. `activeBattles` is unchanged.
- About 2 KB more per `race:update` for a 40-car field.
- `apps/hub-server/src/state/race-state.ts`: the initial signals gain `gaps: []` so the hub compiles; it never fills them.

### Docs

- `Docs/Specs/gap-model-battles.md`: Pairing is within a class; the pairing test rows follow class order.
- `Docs/Specs/contracts/browser-feed.md` (race state feed): `signals.gaps`.

## 2. The views

### Helpers

`src/routes/race-control/battle.utils.ts` (pure):

- `heroGaps(race)`: from `race.signals.gaps`, the pair whose `trailCarIdx` is our car gives **ahead** (its lead car), the pair whose `leadCarIdx` is our car gives **behind** (its trail car). Each `{ car, pair } | null`: null when we lead the class, are last in it, or there is no player car.
- `trend(side, pair)` → `{ text, tone }`:

| Side   | Closing rate (s/lap) | Text                              | Tone        |
| ------ | -------------------- | --------------------------------- | ----------- |
| ahead  | > +0.05              | `Catching 0.2 s/lap · ~7 laps`    | good (lime) |
| ahead  | < −0.05              | `Dropping 0.3 s/lap`              | muted       |
| behind | > +0.05              | `Catching us 0.3 s/lap · ~2 laps` | bad (red)   |
| behind | < −0.05              | `Pulling away 0.2 s/lap`          | muted       |
| either | within ±0.05         | `Steady`                          | muted       |
| either | null                 | `Measuring…`                      | muted       |

- When `battleStatus` is `battle`, the text is prefixed `Battle · ` and the tone is good (ahead) or bad (behind), whatever the rate.
- Laps to contact only while closing: `~N laps` (rounded), `<1 lap` below 1; omitted when `lapsToContact` is null.
- Rates show to one decimal, absolute (`0.3 s/lap`).

### Spotter view: Ahead / Behind plate

- A full-width plate in columns 1–2 between the track block (strip and trouble line) and Around us / Standings, from `lg`. Below `lg`: after the trouble line, before the Pit plan.
- Two halves side by side (stacked below `md`): **Ahead** (▲) and **Behind** (▼), each with the car (`#88 Ruiz`), the gap (`+1.4s` ahead / `−0.6s` behind, from `pair.gapSeconds`) and the trend line. With no car on a side: "Leading the class" (ahead) or "Last in class" (behind).
- Hidden with no player car.
- Grid rows become `auto auto auto 1fr`; the Pit plan spans rows 1–4.

### Driver view: Gaps plate

- Each row (▲ ahead, ▼ behind) gains a second, smaller line with the same trend text and tone, from the pair whose other car is that row's car (`heroGaps`). When no pair matches the row's car (the gap model and `classNeighbours` disagree for a frame, e.g. mid-pass), the line reads `Measuring…`.
- The row's gap stays from `classNeighbours` (unchanged).

## 3. Files

```
packages/types/src/race-state.ts                         GapPair, DerivedSignals.gaps
apps/server/src/entities/gap-model.ts                    pairs within a class; shared types
apps/server/src/entities/session-processor.ts            signals.gaps
apps/hub-server/src/state/race-state.ts                  gaps: []
apps/frontend/src/routes/race-control/battle.utils.ts    heroGaps, trend
apps/frontend/src/routes/race-control/spotter-view.tsx   Ahead / Behind plate; grid rows
apps/frontend/src/routes/race-control/driver-view.tsx    trend lines in Gaps
Docs/Specs/gap-model-battles.md, Docs/Specs/contracts/browser-feed.md
```

## 4. Testing

Server (Mocha, `TestTypes` tags):

- `GapModelEngine` [unit]: pairing in class order; two classes interleaved overall pair within their class; a class of one gives no pair; `classPosition` 0 left out; a pass within a class keeps the pair; a car passing a car of another class keeps its own pair. Existing rate, status, pruning and event tests keep passing (fixtures gain `carClassId` and `classPosition`).
- Session processor [orchestration]: `signals.gaps` equals `gapModel.getEntries()` after a frame.

Frontend (Vitest):

- `heroGaps`: ahead by trail, behind by lead; leading the class; last; no player car; other pairs ignored.
- `trend`: every table row, the ±0.05 boundaries, `Battle ·`, `~N laps` / `<1 lap` / omitted, null rate.
- `SpotterView`: the plate sits between the track block and the lists; "Leading the class" / "Last in class"; hidden without a player car; the Pit plan spans four rows from `lg`.
- `DriverView`: each Gaps row shows its trend; `Measuring…` when no pair matches.

By eye: the Spotter stand-in API with `signals.gaps` (one car catching us, us catching one), at 375, 1024 and 1440 px, both views.

Gates: the server's typecheck, lint and test; the hub's typecheck; the frontend's typecheck, test and build; the root lint.

## Deviations

- `GapPair.battleStatus` reuses the existing `BattleStatus` in `packages/types/src/models.ts`. The gap model uses `GapPair` and `BattleStatus` directly; its own `GapEntry` type is gone.
- The Ahead / Behind plate is also hidden while our car has no class position (before the start, or not yet scored): "Leading the class" and "Last in class" would both be wrong then.
- Laps to contact say `~1 lap` in the singular.
