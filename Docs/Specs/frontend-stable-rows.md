# Design: Stable list rows

**Status:** Partly kept, 2026-12-15. The display models are in use; the `memo` rows were built, measured and removed because they leaked memory (see Outcome at the end). The design below is the one that was built.
**Scope:** `apps/frontend` only. List rows take only what they display and are wrapped in `memo` from `preact/compat`, so a push re-renders only the rows whose shown values changed. No server, contract or visible change.
**Builds on:** `Docs/Specs/frontend-signals.md` (its measurement: Spotter's lists are what still re-render), `Docs/Specs/race-control-spotter-view.md`, `Docs/Specs/race-control-camera-drawer.md`.

## Intent

After the move to signals, single values update without rendering, but a list re-renders every row on every push: every car object in a push is new. Mid-race every car's `lapDistPct` and `gapToLeader` change on every push, so a record per car updated in place would still change for nearly every car. What usually stays the same is what a row shows: a gap to 0.1 s, a position, a lap time, a status. A row that compares its shown values can skip the push.

## Non-goals

- A per-car signal store, or reusing row objects across pushes (considered: the same gain mid-race, more code and memory).
- The event feed (it changes only when an event arrives) and the Driver view's Gaps (two rows).
- Server or contract changes; sending changes instead of whole states is a separate decision.

## 1. Pieces

- `memo` from `preact/compat` wraps each row component: it renders only when one of its props differs.
  - Importing compat installs its global hooks. The one that matters: `onChange` on a text `<input>` or `<textarea>` becomes `onInput`. Every text field here already uses `onInput`; the `onChange` handlers are on `<select>` and the `theme-input` checkbox, which compat leaves alone.
  - Compat adds a few kB gzipped to the bundle.
- A memoised row's props are only plain values (strings, numbers, booleans) and callbacks that stay the same across pushes: never a `CarState` (new every push), never an inline arrow. A row that breaks this silently renders every push; the render tests catch it.
- Display models, pure, beside the existing utils in `spotter-view.utils.ts`:
  - `standingView(row: StandingRow)` → `{ carIdx, position, carNumber, driver, gap, interval, last, best, pits, status, statusTone, isUs, trouble, fastest }`, each display-ready (`position: 'P2'` or `—`, `last: '1:42.0'`).
  - `aroundView(row: AroundRow, hero: HeroState | null)` → `{ carIdx, position, positionLabel, otherClass, carNumber, name, gap, lapTag, status, statusTone, isUs }`.
  - `StripDot` gains `left`: the percentage rounded to 0.1% (about a pixel), so a parked or stopped car keeps its value.
  - The camera car list's `CameraCar` is already plain values.
- `standings`, `aroundUs`, `stripDots` and `filterCars` are unchanged otherwise.

## 2. The lists

Each list still reads the race signal and runs on every push; it maps to memoised rows.

| List            | Rows                                                                                                                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Standings       | `standings(race, scope).map(standingView)` → `<StandingRow key={carIdx} {...view} />`                                                                                                                                                   |
| Around us       | `aroundUs(race).map((r) => aroundView(r, hero))` → `<AroundRow key={carIdx} {...view} />`                                                                                                                                               |
| Camera car list | `filterCars(cars, query)` → `<CarRow key={carIdx} carIdx carNumber position label isUs disabled onSwitch />`; `label` is the driver, `Us`, or `Switching…` while that row's switch is in flight; `onSwitch` is the drawer's `switchCar` |
| Track strip     | `stripDots(race)` → `<Dot key={carIdx} kind left />`; the strip keeps its summary label                                                                                                                                                 |

Markup, classes and text are unchanged. A row changes on screen exactly when a shown value does: a 0.1 s step in a gap, a position, a lap time, a status, a dot moving more than about a pixel.

## 3. Testing

Frontend (Vitest):

- `standingView`: positions and the unclassified dash, gap and interval, lap times and the dash, fastest, us, trouble, each status and tone.
- `aroundView`: us, another class's car (overall position and its label), laps up and down, an unknown gap.
- `stripDots`: `left` rounded to 0.1%; a small move keeps it.
- Existing Spotter, Camera drawer and Driver tests keep their assertions, run with compat loaded.
- Render counts (`countRenders`):
  - Standings: a push where one car's gap moves 0.3 s renders only that row; a push where gaps move by hundredths renders no row.
  - Around us: the same two cases.
  - Camera car list: a push with the same cars renders no row; pressing a car renders that row (`Switching…`) and no other.
  - Track strip: a push where one car moves renders that car's dot; parked cars' dots do not render.
- Compat guard: a text input's `onInput` and a `<select>`'s `onChange` still fire with compat loaded.

Measured once and added here: the production-build comparison from `frontend-signals.md` (CPU, allocation, memory kept after GC) on Spotter and Driver, `replace-hono-preact` against this branch.

Gates: the frontend's typecheck, test and build; the root lint.

## 4. Rollout

One commit per step, each green:

1. Display models and the `left` rounding, with tests.
2. Standings and Around us rows, with render tests.
3. Camera car list and track strip rows, with render tests.
4. This spec's status and the measurement; one line in `apps/frontend/AGENTS.md`: list rows take plain values and are wrapped in compat's `memo`.

## Deviations (as built)

- Each row's inner component was exported (`StandingRowBody`, `AroundRowBody`, `CarRowBody`, `DotBody`) so render tests could count it; the list used the `memo` wrapper.
- One `StatusText({ status, tone })` replaces `StatusCell({ car })` in both Spotter lists; `statusTone` and `formatSigned` moved into `spotter-view.utils.ts`. Both are kept.
- The compat guard was its own test file (`src/compat.test.tsx`).

## Measurement (memo rows, 9 cars)

Against the stand-in API: 9 cars, race and dashboard each pushed at 5 Hz, every car moving every push.

Spotter, renders over 20 s (counted on `options.diffed`):

| Row                                           | Memo checks | Rendered                                      |
| --------------------------------------------- | ----------- | --------------------------------------------- |
| Standings                                     | 600         | 5                                             |
| Around us                                     | 779         | 25                                            |
| Status text (was `StatusCell`, 1,366 renders) |             | 30                                            |
| Track dots                                    | 779         | 760 (every car moves more than 0.1% per push) |

Production builds, `replace-hono-preact` (`00c40a4`) against this branch (`bb6d580`), 40 s per view, read as in `frontend-signals.md`:

| View            | Tasks, before → after | Allocated, before → after | Kept after GC, before → after |
| --------------- | --------------------- | ------------------------- | ----------------------------- |
| Spotter (run 1) | 18.3 → 17.9 ms/s      | 541 → 440 KB/s (−19%)     | 2.58 → 2.67 MB                |
| Spotter (run 2) | 19.1 → 22.8 ms/s      | 572 → 452 KB/s (−21%)     | 2.58 → 2.69 MB                |
| Driver          | 7.6 → 7.8 ms/s        | 91 → 106 KB/s             | 2.05 → 2.09 MB                |

- Rows now render only when what they show changes, and allocation on Spotter is about a fifth lower.
- CPU shows no change beyond run-to-run noise (the two Spotter runs differ by more than the effect). With 9 cars, the remaining cost is the lists still mapping every push, the memo comparisons, the dots (all of which move), and parsing the push. The saving grows with the field; this field is small.
- Compat and the wrappers add about 0.1 MB kept and 4.0 kB to the bundle (1.8 kB gzipped).
- Driver has no memoised rows; its numbers are noise.

## Outcome: memo rows removed

With 40 cars whose gaps drift a few tenths (`FIELD=40 DRIFT=1` on the stand-in, 25.7 kB per race push), the memo rows leaked. The JS heap after GC on Spotter grew about 1.1 MB every 10 s (about 400 MB an hour), where `replace-hono-preact` stayed flat. CPU and allocation at 40 cars, before → after: tasks 27.6 → 26.9 and 26.6 → 21.4 ms/s; allocated 1,179 → 883 KB/s (−25%).

Bisected with production builds, heap after GC every 10 s for 60 s on Spotter:

| Build                                         | Heap         |       |
| --------------------------------------------- | ------------ | ----- |
| `replace-hono-preact`                         | 2.5 → 2.7 MB | flat  |
| This branch, memo rows                        | 2.9 → 9.3 MB | leaks |
| No `memo` anywhere                            | 2.6 → 2.9 MB | flat  |
| `preact/compat` imported, no `memo`           | 2.7 → 3.0 MB | flat  |
| `memo` on track dots only (render every push) | 2.7 → 3.4 MB | flat  |
| `memo` on Standings rows only (mostly skip)   | 2.9 → 8.9 MB | leaks |
| Memo rows, grid `class` not signal-bound      | 3.0 → 9.5 MB | leaks |

- The leak comes from `memo` rows that mostly skip, in this app's tree (Preact 11.2.0, `@preact/signals` 2.12.0, Chrome). A heap snapshot shows chains of old row vnode trees joined through `__` (parent) links, kept alive from a vnode that is never re-rendered.
- It does not reproduce in jsdom, even with the Standings shape (a signal-driven parent, a wrapper taking `children`, a table of keyed memo rows). The root cause is not found. Closest upstream report: preactjs/preact#4909 (an earlier VNode tree retained in Preact 11).
- Kept: the display models (`standingView`, `aroundView`, `statusTone`, `formatSigned`, `StripDot.left`) and plain row components fed by them, without `memo`; `preact/compat` is not imported. The final build's heap matches `replace-hono-preact` (2.6 → 2.9 MB against 2.5 → 2.7 MB over 60 s, 40 cars).
- Revisit row skipping once the leak is understood or fixed upstream; a per-row signal approach goes through the same skip path in Preact and needs the same heap check.
