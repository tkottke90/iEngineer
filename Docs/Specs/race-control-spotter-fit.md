# Design: Spotter fitted to the screen

**Status:** Implemented 2026-12-15 on `feat/race-control-spotter-fit`, with the deviations and measurements at the end.
**Scope:** `apps/frontend` only. From 1024 px wide the Spotter view fills the content area and the page does not scroll; Around us, Standings, Events and the Pit plan scroll inside themselves. No server, contract or data change.
**Builds on:** `Docs/Specs/race-control-spotter-view.md` (the layout this fits), `Docs/Specs/race-control-pit-plan.md`, `Docs/Specs/race-control-event-feed.md`, `Docs/Specs/race-control-session-bar.md`.

## Intent

A spotter on a desktop or tablet watches one dashboard; scrolling the page to find a plate costs a glance at the wrong moment. Today the content area scrolls when the page is taller than the window, which a long standings list or a short window makes likely. The Spotter should fit the window, with the long lists scrolling where they are. Phones keep a scrolling page.

## Non-goals

- Portrait tablets and phones (below 1024 px): the stacked page and its scrolling stay as they are.
- The Driver view, Home and the other pages.
- Moving plates: the arrangement is today's (option A: Events stays along the bottom of columns 1–2).
- Shrinking text or plates to fit.

## 1. Page structure (≥ 1024 px)

- `AppLayout` gains `fill`. With it, from `lg`, the content wrapper inside `<main>` takes the content area's full height, so a page can size itself to it. Race Control passes `fill` on the Spotter view only.
- `<main>` keeps `overflow-y-auto` as the fallback for a window too short for the lists' minimums (below). On any ordinary desktop or landscape tablet window nothing but the lists scrolls.
- The Spotter grid fills that height; every plate has an explicit row from `lg`:

| Row | Columns 1–2             | Column 3            | Height                                  |
| --- | ----------------------- | ------------------- | --------------------------------------- |
| 1   | Session bar (spans 1–3) |                     | its content                             |
| 2   | Track + trouble line    | Pit plan (rows 2–5) | its content                             |
| 3   | Ahead / Behind          |                     | its content                             |
| 4   | Around us · Standings   |                     | 3 parts of what is left, at least 8 rem |
| 5   | Events                  |                     | 2 parts of what is left, at least 8 rem |

- Explicit rows keep the sizes right when a plate is absent: Ahead / Behind is hidden until we have a class position, and its row is then empty and takes no height.
- The Pit plan is as tall as rows 2–5 and scrolls inside itself when its content is taller.
- When the window cannot hold the rows' content plus the lists' minimums (a laptop with dev tools open, a split screen), the grid is taller than the content area and `<main>` scrolls.

## 2. The lists

- From `lg`, Around us, Standings and Events are column flex plates: the title row (and its buttons: scope, event chips, the connection note) at the top, the list filling the rest with `overflow-y: auto`. Below `lg` they are as today (Events keeps its 16 rem cap).
- Standings' column headings stay pinned at the top of its list while the rows scroll, on the plate's background.
- Standings brings our row into view when it first shows and when the Class/All scope changes, centring it in the list where it can. After that the scroll position is the user's: a push never moves it, even when our position changes. The scroll is set on the list only (`rowScrollTop(list, row)`), never on the page, which `scrollIntoView` could also scroll.
- Around us centres on our car already (up to 5 ahead and 5 behind); it scrolls from the top when the plate is shorter than its rows.
- Events is newest first and starts at the top; a new event appears at the top and a reader scrolled down stays where they are.

## 3. Testing

Frontend (Vitest):

- `AppLayout`: `fill` adds the full-height classes from `lg`; without it nothing changes.
- `RaceControl`: `fill` on the Spotter view only.
- `rowScrollTop`: centres a row in a taller list; clamps at the top and at the bottom; a list taller than its rows stays at 0.
- Standings applies it on first show and on a scope change, not on a push.

Layout (jsdom does not lay out): headless Chrome against the stand-in API with 40 cars (`FIELD=40 DRIFT=1`):

- At 1024×768, 1280×800, 1440×900 and 1920×1080: the content area does not scroll; Around us, Standings, Events and the Pit plan scroll inside themselves when full; Standings' headings stay pinned and our row is visible.
- Ahead / Behind hidden: the rows keep their sizes.
- 1280×560: the page falls back to scrolling, the lists at their minimum height.
- 800 px and 375 px wide: today's stacked page.
- Screenshots at each size.

Gates: the frontend's typecheck, test and build; the root lint.

## 4. Rollout

One commit per step, each green:

1. `AppLayout`'s `fill`, and Race Control passing it on the Spotter view.
2. The Spotter grid's explicit rows and sizes; the scrolling lists and Pit plan; pinned Standings headings.
3. Standings bringing our row into view.
4. This spec's status; a line in `race-control-spotter-view.md`.

## Deviations

- The lists' share and the spacing changed after the first build. With the rows at 3:2 and today's 24 px gaps, a 1024×768 tablet showed about 1½ Standings rows: the 8 rem floor applies to the whole plate (title and padding included), and the fixed plates above took most of the height. From `lg` now: Around us and Standings take 2 parts and Events 1; gaps are 16 px; the track title sits beside its strip; the track, Ahead / Behind and list plates have less vertical padding. The floor stays at 8 rem per row, as the fallback.
- Each list plate keeps its background still and scrolls an inner element (the table's wrapper, the events `<ol>`, a wrapper inside the Pit plan): a plate draws its background with absolutely positioned pseudo-elements, which would scroll away if the plate itself scrolled.
- Standings centres our row a second time once `document.fonts` is ready (unless the user has scrolled since): on a cold load the web fonts arrive after the first centring and change the row heights.

## Measurements

Headless Chrome against the stand-in API, 40 cars with drifting gaps. Heights are each list's visible scroll area in px; Standings rows are about 28 px under a 25 px heading row.

| Window           | Page scrolls             | Around us | Standings      | Events | Pit plan         |
| ---------------- | ------------------------ | --------- | -------------- | ------ | ---------------- |
| 1024×768         | no                       | 135       | 122 (~3½ rows) | 68     | fits (1 px over) |
| 1280×800         | no                       | 167       | 154            | 68     | fits             |
| 1440×900         | no                       | 267       | 254 (~8 rows)  | 100    | fits             |
| 1920×1080        | no                       | 387 (all) | 374            | 160    | fits             |
| 1280×560         | yes, the fallback        | 75        | 62             | 68     | scrolls          |
| 800 and 375 wide | yes, as before (stacked) |           |                |        |                  |

- Standings' headings stay pinned while its rows scroll.
- With our car at P20 in class (P30 overall), Standings opens with our row centred, re-centres on Class/All, and a user's scroll position survives pushes; the page never scrolls. With a cold browser cache, 6 of 6 loads showed our row (3 of 4 did not before the fonts fix).
- With Ahead / Behind hidden (our car unclassified) its row is empty and the lists take the room (1024×768: Standings 209 px); no page scroll.
