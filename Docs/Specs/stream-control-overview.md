# Design: Stream Control shell and Stream Overview

**Status:** Implemented 2026-12-15 on `feat/stream-control-overview`, with the results and deviations at the end.
**Scope:** `apps/frontend` only. No server or contract change.
**Builds on:** `Docs/Specs/race-control-camera-drawer.md` (the camera controls this page reuses), `Docs/Specs/camera-drawer-feedback.md` (Now showing and the failure line), `Docs/Specs/camera-drawer-hls.md` (the stream).
**Part of:** Stream Control, split in three projects, each with its own spec: (1) this shell and Stream Overview; (2) the overlay list (select, create, delete); (3) the overlay editor (editor/preview toggle, files panel, settings/metrics panel, Save in the sub-header).

## Intent

Stream Control lets the user run the stream from the app instead of switching to OBS or iRacing. It starts with two pages under a sub-header, as Race Control has: **Overview**, the Spotter's camera control expanded to a full page, and **Overlays**, the overlay list and editor (projects 2 and 3). Today `/stream-control` is a placeholder.

## Non-goals

- The overlay list and editor (projects 2 and 3); shared styles (`/api/v1/styles`).
- OBS control (issue #21).
- Director aids (battles, trouble, pits as lists to switch to).
- Changing the Spotter's Camera drawer: it keeps its layout and behaviour.

## 1. The shell

Routes (`app.tsx`, `preact-iso`):

| Path                       | Page                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `/stream-control`          | redirects to `/stream-control/overview` (`route(…, true)`, replacing the history entry) |
| `/stream-control/overview` | Stream Overview (§3)                                                                    |
| `/stream-control/overlays` | a placeholder, `Overlays are coming next`, until project 2                              |

The editor will be `/stream-control/overlays/:slug`. The section's `NotFound` route for `/stream-control` goes; the other sections keep theirs.

`src/routes/stream-control/stream-control.tsx` wraps both pages in `AppLayout` with a `subHeader`:

- Left: `Overview` and `Overlays` as links (`<a href>`, `ht-navkey`, the current one `aria-current="page"`), looking like Race Control's Driver / Spotter keys.
- Right (`ml-auto`): an actions slot each page fills. Overview puts the `LiveTag` there, as Race Control does; the editor's Save goes there later.
- An `sr-only` `<h1>`: `Stream Control · Overview` (or `· Overlays`).

The header's Stream entry already matches `/stream-control/…` (`isCurrent`).

## 2. The shared camera module

The camera code moves from `src/routes/race-control/` to `src/components/camera/`:

| File                    | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `use-camera-control.ts` | `useCameraControl({ race, camera, active })`: the behaviour that is in `CameraDrawer` now. It returns the target client and its state line, the clients, the groups (stable), the cars, the current camera, Now showing, the selected group, the current car, `canSwitch`, `pressed`, the failure line and the stored preferences, plus `switchCar`, `pickClient` and `saveStream`. `active` is the drawer's `open`: closing stops the applied-but-unchanged check. Overview passes `true`; unmounting stops it. |
| `camera-controls.tsx`   | The pieces: `ClientPicker`, `NowShowing`, `FailureLine`, `QuickTargets`, `RecentGroups` (chips and the dropdown, the drawer's), `AllGroups` (a button per group, §3), `Cars` (search and list; `detail` adds gap and status) and `Stream`.                                                                                                                                                                                                                                                                       |
| `camera.utils.ts`       | `camera-drawer.utils.ts`, renamed, unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `hls-player.tsx`        | Moved unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Their tests move with them. `camera-drawer.tsx` keeps the drawer only: the `<dialog>`, its header and close button, Esc, focus return and the layout of the pieces (about 100 lines, from about 500). Behaviour does not change: the drawer's tests pass unchanged. Files in `race-control/` that use these (the `troubleCars` quick target among them) import from the new paths.

## 3. Stream Overview (layout B)

**Since changed (2026-12):** from `lg` the page is two columns, `2fr | 1fr`. Left: the stream, the shots (`obs-shots.md`) directly under it, then the camera group buttons. Right: the rest of the camera controls, then the car list filling the rest. The stream panel holds only the player and is as tall as the video. Below `lg` they stack: shots, stream, camera, camera groups, cars.

`src/routes/stream-control/overview.tsx`: data from `useRaceState` and `useDashboard` (`camera`), as Race Control; `useCameraControl({ …, active: true })`.

From `lg` (1024 px): two columns, `2fr | 1fr`, filling the height under the sub-header (`AppLayout fill`).

- Left, top to bottom:
  - The stream (`HlsPlayer`, Live, ⚙ Stream; or `Set up a stream`). As wide as the column, its width capped by the window height so everything below stays in view at 1440×900.
  - The client line: `Racing PC · Ready`, and the picker when more than one client is connected.
  - Now showing with its flash, the red failure line under it.
  - Quick targets: Us, Ahead, Behind, Leader, the first car in trouble.
  - `AllGroups`: every camera group as a button, the current one pressed (`aria-pressed`); a button switches the current car to that group. No recent chips, no dropdown.
- Right: the car search, then the car list at full height, scrolling in its panel. Columns: position, number, name, gap (to the leader, worded as in Standings), status (`PIT`, `OFF`, `STP`, `SLW`, `TOW`, `OUT`, with Standings' tones). Our car is marked `Us`; the car shown now is highlighted. A row switches to that car in the current group.

Below `lg`: one column in the same order; the car list grows with the page.

Without data: no client or no session gives the failure line's reason (`No racing client connected`, or the panel's) and disables the controls, as in the drawer. The stream works either way.

## 4. Testing

Frontend (Vitest):

- The move: the drawer's tests pass unchanged; the utils and player tests move with their files.
- Shell (`stream-control.test.tsx`): `/stream-control` redirects to `/stream-control/overview`; the sub-header's links, the current one `aria-current="page"`; `/stream-control/overlays` shows the placeholder; the header's Stream entry is current on both pages.
- Overview (`overview.test.tsx`): every group a button, the current one pressed; a group button switches the current car to it; car rows with position, gap and status, `Us`, the car shown now highlighted, a row switches; the search filters; one test each that quick targets, Now showing and the failure line work (the hook is shared); no client disables the controls with the reason.
- Render counts (`countRenders`): a push that changes nothing re-renders neither the group buttons nor the car list.

Browser (headless Chrome, the stand-in API): layout B at 1440×900 (all in view, the car list scrolling in its panel), 1024×768 and 375×812; a group button and a car row switch the camera and Now showing flashes; the Spotter's drawer unchanged; screenshots.

Gates: the frontend's typecheck, tests and build; the root lint.

## 5. Rollout

Branch `feat/stream-control-overview`, one commit per step, each green:

1. Move the camera code into `src/components/camera/` (no behaviour change).
2. The Stream Control shell: routes, sub-header, the Overlays placeholder.
3. Stream Overview: `AllGroups`, `Cars` with `detail`, the page.
4. Docs: the drawer spec's Structure section (new paths); this spec's status and results.

## Results

Headless Chrome, Vite dev and the stand-in API (8 cars, 5 camera groups):

| Window   | Stream  | Groups end at | Page scrolls     |
| -------- | ------- | ------------- | ---------------- |
| 1440×900 | 747×420 | y 757         | no               |
| 1024×768 | 512×288 | y 626         | no               |
| 375×812  | 299×168 | y 602         | yes (one column) |

- `/stream-control` opened `/stream-control/overview`.
- A group button (`Chase`) and a car row (`#12`) sent `camera:set`; Now showing followed and flashed; the highlighted row followed the camera.
- The Spotter's drawer still switches (`Us`).
- No page errors.

Frontend: 571 tests (6 for the shell, 12 for Overview, 1 more for Now showing). The drawer's tests passed unchanged after the move (only the player mock's path changed).

## Deviations

- `useCameraControl` takes `{ camera, active }`: only the quick targets read the race, and they take it directly.
- The render-count test covers the group buttons only. The car list re-renders with each race push, since its gaps and statuses are live; its rows stay unwrapped (`apps/frontend/AGENTS.md`).
- Now showing does not flash when the first camera arrives after the data loads (a change from `—`): Overview showed a flash on every page load. The drawer gets the same rule.
- `STATUS_TONE_CLASS` moved to `spotter-view.utils.ts` so Standings and the car list share the status colours.
