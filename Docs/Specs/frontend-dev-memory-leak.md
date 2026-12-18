# Design: The dev server's memory leak (Prefresh)

**Status:** Implemented 2026-12-15 on `fix/frontend-prefresh-leak`. Verified on the user's dev server: with Prefresh off the heap stays flat (snapshots 24–26 MB).
**Scope:** `apps/frontend` dev tooling only (`vite.config.ts`, `AGENTS.md`). No application code changes.
**Builds on:** `Docs/Specs/frontend-signals.md`, `Docs/Specs/frontend-stable-rows.md` (its memo leak, a different one).

## Symptom

Left idle on the Spotter view, the page's JS heap grew about 700 KB/s to 700 MB and more, until the tab stopped responding and crashed out of memory. An allocation profile pointed at `socket.ts` `#receive` and the Spotter's rows (`StandingRow`, `AroundRow`, `Dot`, `formatEventTime`, `describeEvent`). That profile shows what is allocated, not what is kept: a growing heap needs something that holds old objects.

## Cause

The dev server's hot-reload runtime, Prefresh (`@prefresh/core`, through `@preact/preset-vite`). On every component render its `options.diffed` hook runs `lastSeen.set(vnode.__v, vnode)` into a module-level `Map`, keyed by an id that is new for every vnode, and deletes an entry only during a hot reload. Every push re-renders the Spotter's lists, so each push adds entries, and each keeps its vnode tree, its props and, through click handlers, the race state of that moment. `@prefresh/core` 1.5.11, the latest, has the same code.

Evidence (`.notes-local`, a heap snapshot of the leaking page):

|                               | Leaking (Prefresh on)    | Prefresh off                                 |
| ----------------------------- | ------------------------ | -------------------------------------------- |
| Live objects                  | 95.7 MB, growing         | 24.3 → 25.6 MB (12 MB of it dev source maps) |
| Preact vnodes                 | 373,157                  | 2,069 → 5,317 (the page's current tree)      |
| JSX `__source` objects        | 240,155                  | 1,316 → 3,402                                |
| Old race states (car records) | ~33,000 (~460 snapshots) | none                                         |

The retainer chain: `window.$RefreshSig$` → a module scope → the `lastSeen` `Map` → old vnodes → their props → click handlers → `race.field`.

Measured against the hub's real race state (72 cars, 47 KB per push at 5 Hz), heap after a forced collection:

| Build                    | Heap                          |
| ------------------------ | ----------------------------- |
| Dev server, Prefresh on  | 9 → 40 MB in 45 s (~690 KB/s) |
| Dev server, Prefresh off | 6.7 → 7.4 MB                  |
| Production build         | ~2.7 MB, flat                 |

The socket and the app keep nothing extra: `#receive` parses, hands each message to its channel's listeners and lets go; race events are capped at 300; live state keeps the newest snapshot only.

Why earlier measurements missed it: a shell with `NODE_ENV=production` makes Vite treat the dev server as production (`config.isProduction`), and Prefresh then skips itself.

## Decision

- Prefresh stays off: `preact({ prefreshEnabled: false })` in `apps/frontend/vite.config.ts`, with the reason beside it. A code change reloads the page instead of hot-swapping the component.
- `apps/frontend/AGENTS.md` records it: why it is off; before turning it on again (say, after a Prefresh upgrade), watch the heap on a live Spotter for a minute; a shell with `NODE_ENV=production` skips Prefresh by itself, so a check from it proves nothing.
- No test: asserting a config value would be brittle; the note and this spec carry what someone needs before changing it.

## Not taken

The research write-up recommended these; none is needed for this leak:

- `memo` on the rows: memoised rows leaked on their own in Preact 11 with signals (`Docs/Specs/frontend-stable-rows.md`).
- Batching renders with `requestAnimationFrame`: signals already batch DOM updates, and pushes arrive at most 5 times a second per channel.
- A Web Worker with a SharedArrayBuffer: it lowers allocation, not retention, and Prefresh would still keep every render.

## Rollout

One commit: the config line and its comment, the AGENTS.md note, this spec's status.
