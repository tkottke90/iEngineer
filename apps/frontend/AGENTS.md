# AGENTS.md — frontend

Preact 11 + Vite. State is held in `@preact/signals` so a socket push updates only what changed (design: `Docs/Specs/frontend-signals.md`).

## Signals

- State is a signal: `useSignal` in a component, `signal` in a model. The live feeds, the event log, the Race Control view and the socket status are signals; their hooks return the signal.
- A single value (a readout, the clock, a flag, a tag) is a primitive derived with `useComputed` and passed into JSX as the signal itself: `<p>{position}</p>`, `data-tone={tone}`, `<theme-counter value={fuel}>`. The text or attribute updates; the component renders once.
- Read `.value` in a component body only where a re-render is wanted: a structural branch (a computed boolean or enum, so it re-renders when that flips) or a list. A list lives in its own small component that reads the computed array, so only that component re-renders.
- A list row takes its display values (`standingView`, `aroundView`) and renders with each push. Leave rows unwrapped: `memo` from `preact/compat` on rows that mostly skip leaked about 1 MB per 10 s on Spotter (`Docs/Specs/frontend-stable-rows.md`). Check the heap after GC over a minute before adding any row skipping.
- `useStableComputed` (`src/utilities/signals.ts`) keeps a small derived list's object while its content is equal, for lists rebuilt on every push that rarely change.
- `*.utils.ts` stay pure functions of plain data, called inside `useComputed`.
- Pass a component the same signal for its lifetime. `useComputed` tracks the signal it first read, and a signal-driven component skips a re-render when its props are equal. In tests, push by setting `.value` inside `act`, never by re-mounting with a new signal.
- `useSignalEffect` relays data (model → URL, Auto). `useEffect` owns DOM listeners, timers and the router's location.

## Preact 10 at the root

The hub has Preact 10 at the repo root. Signals hook Preact's internals, so they must resolve this app's Preact 11: they are installed in this workspace and inlined in tests (`vite.config.ts`). `src/signals.test.tsx` fails if they pick up the wrong copy.

## Dev server

- Prefresh (hot module replacement for components) is off (`prefreshEnabled: false` in `vite.config.ts`): its `lastSeen` map keeps every rendered vnode, so a live Spotter leaked ~700 KB/s until the tab crashed (`Docs/Specs/frontend-dev-memory-leak.md`). A code change reloads the page.
- Before turning it on again (say, after a Prefresh upgrade), watch the heap after GC on a live Spotter for a minute; it must stay flat.
- A shell with `NODE_ENV=production` makes Vite treat the dev server as production, and Prefresh then skips itself: a heap check from such a shell proves nothing. Start the dev server with `NODE_ENV=development`.

## Render tests

Count renders with `countRenders` (`src/testing/render-count.ts`). DOM identity proves nothing: Preact reuses elements when a component re-renders.
