# Plan: Ahead / Behind in laps, and 5-lap pace

Design: `Docs/Specs/ahead-behind-pace.md`. Test first in each step.

## 1. `LapPace` (`apps/server/src/entities/lap-pace.ts`, new)

One per session. `onCar(carIdx, { lap, lastLapTime, onPitRoad, caution, now }): { paceAvg, paceLaps }`.

- Per car: current lap count, whether the lap in progress is dirty, a pending read time, up to 5 lap times.
- On pit road or caution on any frame marks the lap in progress dirty. This covers in-laps and out-laps.
- The first lap seen for a car is dirty.
- Lap count +1: if the lap was clean, set the pending read to `now + 5 s`. Start the next lap, dirty if this frame is pit or caution.
- Lap count up by more than 1: nothing is read; the new lap is dirty.
- Lap count down: clear the car.
- First frame at or after the pending time: push `lastLapTime` if above 0, keep the newest 5.

Tests: average over fewer than and more than 5; late-updating lap time; pit in and out laps; caution mid-lap; first lap; skipped and backwards counter; time of 0 or -1.

## 2. Race state

- `packages/types/src/race-state.ts`: `CarState.paceAvg: number | null`, `paceLaps: number`.
- `session-processor.ts` `emptyCarState`: `null`, `0`. Fix other `CarState` builders the typecheck finds.
- `car-tracker.ts`: create `LapPace` in `start`, call it in `onSession` with `caution` from the race state's `sessionPhase === 'Caution'`, and add both fields to the `updateCarState` call.
- `Docs/Specs/contracts/browser-feed.md`: the two fields.

Test (`car-tracker` suite): frames in, `field[carIdx].paceAvg` out.

## 3. Web

- `battle.utils.ts`:
  - `gapLabel(side, hero, car, gapSeconds)`: whole laps = `floor(|progress difference|)`; 1 or more gives `+01 Lap` / `−02 Laps`, else `+01.4s` / `−00.6s`.
  - `pace(side, hero, car)`: `{ text, tone }`. `L05 01:41.2 · 0.4 s/lap faster than us` (`L<paceLaps>`, padded), `same as us` within 0.05, no difference if ours is null, `L05 —` if theirs is null. Behind and faster: bad. Ahead and slower: good. Else muted.
- A padding helper (at least two integer digits, never on `s/lap` values) used by both, and by the plate's trend line: `trend` takes a `padded` flag so the Driver view's output is unchanged. Car numbers are not padded.
- `spotter-view.tsx` `BattleSide`: use `gapLabel`; add the pace line between the driver row and the trend line.

Tests: `battle.utils.test.ts` for both helpers; `spotter-view.test.tsx` for the plate.

## 4. Gates

`npm run build && npm run typecheck && npm run lint && npm test`, then a screenshot of the plate against `npm run sim`.
