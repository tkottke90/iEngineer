# Design: Signals in the frontend

**Status:** Implemented 2026-12-15 on `feat/frontend-signals`, with the deviations and measurement at the end.
**Scope:** `apps/frontend` only. Replace hand-rolled observables and every `useState`/`useReducer` with `@preact/signals`, so a socket push updates only what changed. No server, contract or visible change.
**Builds on:** `Docs/Specs/frontend-home-layout.md`, `Docs/Specs/race-control-driver-view.md`, `Docs/Specs/race-control-spotter-view.md`, `Docs/Specs/race-control-camera-drawer.md`.

## Intent

Today the `race` and `dashboard` channels push whole objects, `LiveState` notifies, and a `useState` in the feed hook re-renders all of Race Control (or Home) on every push: every plate, readout and row, even when one number moved. With signals, a readout derives the primitive it shows and binds it straight into the DOM, so a push that changes fuel updates the fuel text node and nothing else.

Signals cut render and diff work, and the short-lived objects each render allocates. They do not much reduce retained memory, and a signal holding a whole DTO is no finer-grained than a snapshot: the gain comes from deriving primitives per readout.

## Non-goals

- Any visible change. Every screen, message and state looks and behaves as now.
- Stable list rows. Standings, Around us, gaps, trouble, the event feed and the camera car list re-render their rows on each push (every car object in a push is new); per-car equality is not attempted.
- Global signals read directly by components (rejected: couples components to module state and forces module mocks in tests).
- Server, contract or `packages/types` changes.

## 1. Foundation

### Dependency

- `@preact/signals` `2.12.0` (exact, peer `preact >= 10.25 || >= 11`), a dependency of `apps/frontend` only.
- The root has Preact 10 (the hub). Signals hook Preact's internals, so they must resolve the frontend's Preact 11, or they silently do nothing. `vite.config.ts` already dedupes `preact`; `test.server.deps.inline` gains `@preact/signals` and `@preact/signals-core`, as `lucide-preact` has.

### Models

Each keeps its methods; its listener set becomes signals and `subscribe()` is removed.

| Model             | Signals                                                                      | Writers                                                  |
| ----------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------- |
| `LiveState<T>`    | `snapshot: ReadonlySignal<LiveSnapshot<T>>`                                  | `update`, `fail`, `reset`                                |
| `EventLog`        | `snapshot: ReadonlySignal<EventLogSnapshot>`                                 | `load`, `add`                                            |
| `RaceControlView` | `view: ReadonlySignal<RaceControlViewName>`, `auto: ReadonlySignal<boolean>` | `observe`, `choose`, `setAuto` (the Auto rule unchanged) |
| `SocketClient`    | `statusSignal: ReadonlySignal<SocketStatus>`                                 | `#setStatus`                                             |

- `RaceControlView` writes `view` and `auto` together in `batch()` when turning Auto on switches the view, so readers see one change.
- `SocketClient.onStatus` stays for the feeds' poll and watchdog logic (not rendering); `#setStatus` sets the signal and calls the listeners, one source of truth.
- Snapshots stay immutable: a change sets a new object.

### Services

| Hook                               | Returns                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `useRaceState()`, `useDashboard()` | the feed's `ReadonlySignal<LiveSnapshot<T>>`; the ref-counted acquire/release stays in the hook                                       |
| `useRaceEvents()`                  | `{ log: ReadonlySignal<EventLogSnapshot>, connected: ReadonlySignal<boolean> }`, `connected` computed from the socket's status signal |
| `useCurrentUser()`                 | `ReadonlySignal<User \| null>`: one module-level signal filled by the user cache's first `get()`, shared by every caller              |
| `useCameraSwitch()`                | `{ pending, result }` as signals, and `switchTo`                                                                                      |

### Effects

- A `useEffect` that only relays one store into another becomes `useSignalEffect`: Model → URL in `race-control.tsx`, Auto observing the in-car state, closing the drawer when the view leaves Spotter.
- A `useEffect` that owns a DOM resource or timer stays: the drawer's Esc listener and focus, the elapsed-time interval, the URL → model sync (it follows `preact-iso`'s location, not a signal).

## 2. Components

### Props

`RaceControl` takes the signals from the hooks and passes them down. `DriverView`, `SpotterView`, `SessionBar`, `PitPlan`, `CameraDrawer`, `PlayerCar` and `SessionStrip` take `ReadonlySignal<…>` props in place of snapshots and plain values. Home passes the dashboard signal the same way.

### Reading a signal

| Shape                                                                | How                                                                                                                                                                                                     | Re-renders                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A single value: readouts, the clock, flags, Now showing, status tags | `useComputed` derives a primitive (`formatPosition(race.value.data?.hero?.position ?? null)`); the signal itself goes into JSX: `<p>{position}</p>`, `data-tone={tone}`, `<theme-counter value={fuel}>` | never; the text or attribute updates |
| A structural branch: hero or not, session or not, client available   | read a computed boolean or enum with `.value`                                                                                                                                                           | when it flips                        |
| A list                                                               | read the computed array with `.value` in the plate                                                                                                                                                      | that plate, on each push             |

- Both `Readout` components (Driver, Home) take `value` and `tone` as `ReadonlySignal`s. This covers the four Driver readouts, Home's Position/Lap/Fuel, the Pit plan readouts and the session bar.
- A component reads `.value` only where a re-render is wanted; elsewhere it passes the signal on.
- `*.utils.ts` stay pure functions of plain data (`RaceState`, `HeroState`, …), called inside `useComputed`. Their tests do not change.

### Local state

- Every `useState` becomes `useSignal`: the drawer's open state, stream settings, client and search; Pit plan's stored loss, editing and draft; the standings scope; the event chips. An input showing a draft binds the signal (`value={draft}`).
- `race-control.tsx` drops its `useReducer` rerender: the view model's signals re-render it.
- `useElapsedSince` returns a computed string driven by a one-second `now` signal, so the Stint plate updates only its text.

### Batching

A push sets one signal; nothing to batch. `batch()` is for writes that change several signals together: the Auto switch, and a camera switch's outcome with the recent-groups list.

### Conventions

A new `apps/frontend/AGENTS.md` records the rules: signals instead of `useState`; derive primitives for single values and pass the signal into JSX; read `.value` only where a re-render is wanted; keep utils pure; `useSignalEffect` to relay data, `useEffect` for DOM and timer lifecycles; install and inline signals in the frontend workspace (Preact 10 at the root).

## 3. Testing

Frontend (Vitest):

- Existing component tests mount with `signal(snapshot)` in place of a snapshot; their assertions are unchanged. A push is `.value = next` inside `act`.
- Models: `LiveState` and `EventLog` set a new snapshot per change; an Auto switch notifies an `effect` once; `statusSignal` follows the socket while `onStatus` listeners still fire.
- Services: `useRaceEvents().connected` follows the socket status; `useCurrentUser` shares one signal across callers.
- Guard: a signal read inside a mounted component updates it (fails if signals resolve the root's Preact 10).
- Render counts, through a test helper on Preact's public `options.diffed` hook (DOM identity proves nothing: Preact reuses elements on a re-render):
  - Driver: a push that changes only fuel renders no `Readout`; the Fuel text updates and the Position text node is the same node. An identical push renders no component.
  - Home: a push that changes only the lap leaves Position and Fuel unrendered.
  - Session bar: a clock tick updates only the clock text.
  - A push that changes a gap re-renders `Gaps`, not `HeroRow`.

Measured once and reported, not kept: component renders on the Driver and Spotter views over 30 s against the stand-in API, counted by a CDP script on `options.diffed`, before (`replace-hono-preact`) and after.

Gates: the frontend's typecheck, test and build; the root lint.

## 4. Rollout

One commit per step, each green:

1. Dependency, test inline, guard test.
2. Models and services.
3. Race Control: page, Driver, Spotter, session bar, Pit plan, Camera drawer, with their render tests.
4. Home: player car, session strip.
5. `apps/frontend/AGENTS.md`, this spec's status, the measurement.

## Deviations

- The header also read the dashboard (the spec missed it), so it re-rendered, nav and all, on every push. Its connection tags moved into their own component, and `useStableComputed` keeps their list while it is unchanged, so they re-render only when a status changes.
- The Live tag is one shared component (`LiveTag`), used by Race Control and Home.
- A camera switch's outcome is batched with its pending request (`createCameraSwitch`); the drawer's pressed button and recent groups follow in a second batch, in the same tick.
- Storage is read once where a component re-renders on pushes (the event chips, the camera prefs). The Pit plan keeps `useSignal`'s initial read, since it now renders only when a section appears or goes.
- Theme element props (`theme-counter`'s `value` and `label`) accept signals.
- Re-mounting a component with a new signal does not work: `useComputed` keeps the signal it first read. Tests push through one signal per test.

## Measurement

Component renders over 20 s against the stand-in API (race and dashboard each pushed at 5 Hz), counted on `options.diffed`:

| View    | Before         | After                     |
| ------- | -------------- | ------------------------- |
| Driver  | 13,060 (653/s) | 396 (20/s): the Gaps list |
| Spotter | 17,810 (891/s) | 2,801 (140/s): the lists  |
| Home    | 6,600 (330/s)  | 0                         |

Before, the header with its five nav icons and status tags re-rendered with every push on every page.

### CPU and memory

Production builds (`vite build`, served by `vite preview`) of `replace-hono-preact` (`f8b4e03`) and this branch (`4c7d3aa`), in headless Chrome at 1440 px, against the stand-in API: 40 s per view, alternating before and after, read over CDP. CPU is main-thread time per second of wall time (`Performance.getMetrics`). Allocated is every byte allocated, including objects collected since (`HeapProfiler` sampling, 8 KB interval). Kept is the JS heap after a forced GC.

| View    | Tasks, before → after   | Script, before → after  | Allocated, before → after | Kept after GC, before → after |
| ------- | ----------------------- | ----------------------- | ------------------------- | ----------------------------- |
| Driver  | 16.7 → 9.6 ms/s (−43%)  | 10.3 → 4.0 ms/s (−61%)  | 1,211 → 86 KB/s (−93%)    | 2.02 → 2.06 MB                |
| Spotter | 30.8 → 23.9 ms/s (−22%) | 16.6 → 10.1 ms/s (−39%) | 2,185 → 565 KB/s (−74%)   | 2.45 → 2.65 MB                |
| Home    | 10.2 → 4.4 ms/s (−57%)  | 7.8 → 2.3 ms/s (−71%)   | 679 → 19 KB/s (−97%)      | 1.78 → 1.71 MB                |

- The gain is headroom, not visible speed: before, the busiest view (Spotter) used about 3% of one core. It matters most on the racing PC, beside iRacing.
- Signals cut garbage, not retained memory. The heap kept after GC is flat; Spotter is about 0.2 MB higher, from the computed signals each component holds. The bundle is 13.8 kB larger (4.3 kB gzipped).
- Spotter gains least because its lists still re-render on every push (a non-goal). Stable list rows are where more would come from.
- Allocation includes parsing each pushed message, which both builds do.
- A repeat of Driver and Spotter under Chrome's 4× CPU throttling barely moved the numbers, so it did not stand in for a slower device. It agreed with the table, and a weak-device measurement on real hardware is still open.
