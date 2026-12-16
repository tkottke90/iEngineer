# Design: Camera drawer group dropdown and switch feedback

**Status:** Implemented 2026-12-15 on `fix/camera-drawer-groups`, with the results at the end.
**Scope:** `apps/frontend` only (`camera-drawer.tsx`, `camera.service.ts`, `index.css`). No server or contract change.
**Builds on:** `Docs/Specs/race-control-camera-drawer.md` (its Camera groups, Now showing and Switching sections, which this changes), `Docs/Specs/frontend-signals.md` (`useStableComputed`).

## Intent

Choosing a camera group from the drawer's dropdown did nothing: no switch, no message. The buttons (quick targets, recent groups, cars) worked: "Us" answered `Applied · #14 Us · Gyro`. So the socket, the server, Redis and the racing PC were fine; the dropdown never sent a request.

Cause, measured in headless Chrome on the stand-in API: in 3 s of live pushes, Preact wrote the select's `value` 14 times and its options' values 70 times, with nothing changed. Two things combine:

- Every push builds a new `groups` array (`camera.value?.groups ?? []`), so `Groups` re-renders about 5 times a second.
- The select and its options get numbers (`group_num`). Preact compares a `value` prop with the DOM's (a string) by `!==`, so `9 !== '9'` writes every value again on every render.

A dropdown rewritten while it is open loses the pick. The unit test passed because it fired a synthetic `change` with no pushes in between.

A second problem hid the first: the outcome line sits below the whole car list, so with a full field it is out of view.

## Non-goals

- Server or racing-client changes: the switch itself works.
- Replacing the native dropdown.
- Feedback for other drawer controls beyond what §2 gives all of them.

## 1. The dropdown is written only when it changes

`camera-drawer.tsx`:

- The select gets `value={group.value === null ? '' : String(group.value)}` and each option `value={String(g.group_num)}`. `onChange` keeps `Number(e.currentTarget.value)`.
- `groups` comes from `useStableComputed` (`src/utilities/signals.ts`): the same array while the session's camera groups are equal. `Groups` then re-renders only when the groups, the current group or car, `canSwitch`, the pressed control or the recent groups change.
- The dropdown still follows the camera when it changes in iRacing or from another control.

## 2. Now showing confirms; a red line explains failures

Now showing:

- Its value (`#7 Us · TV1`, from `nowShowing`) follows what the racing client reports iRacing shows, so it changes only when the camera really moved.
- When the value changes, it shows in brand green and fades to `--color-text` over 1.5 s, whatever changed it (a button, the dropdown, a switch made in iRacing). The first render does not flash.
- A `NowShowing` component keeps the previous value and re-keys the value's `<span>` (marked `data-flash`) when it changes, which restarts the animation: `@keyframes confirm` with `--animate-confirm` in `@theme` (`src/index.css`), the stylesheet's first animation. With `prefers-reduced-motion` the fade is skipped (`motion-safe:`).

The failure line:

- A red line directly under Now showing replaces the line at the bottom of the drawer. It shows the existing reasons (`outcomeLine` minus `applied`: `No answer from Racing PC`, `Refused: …`, `Driver is in the car`, `Not connected to the server`, …) and the drawer-level reasons shown today (`No racing client connected`, the client's or the panel's `reason`).
- A success shows no line: `Applied · …` is dropped, since Now showing says it.
- It clears when the next switch starts: `createCameraSwitch` sets `result` to null when a request goes out.
- Applied, but iRacing did not move: when the reply is `applied` and, 3 s later, the current camera is not the requested car and group, the line reads `Racing PC applied it, but iRacing still shows #7 Us · TV1` (the client's name and the Now showing value). The check is cancelled when another switch starts or the drawer closes.

## 3. Testing

Frontend (Vitest):

- Dropdown: a push of a new panel object with equal groups and the same current camera writes nothing to the select or its options (spies on the `value` setters); a push that changes the current group writes the select once; choosing an option sends `camera:set` with that group (the existing test).
- Now showing: follows the current camera; its span is replaced (`data-flash`) when the value changes, not on the first render.
- Failure line: directly after Now showing; each failure's wording; nothing after `applied`; cleared when a new switch starts; the applied-but-unchanged line after 3 s (fake timers) when the camera did not change, none when it did.
- `createCameraSwitch`: `result` is null while a request is in flight.
- The tests reading the bottom `[role="status"]` line move to the new line; the `Applied · …` test becomes "no line on success". `outcomeLine`'s `applied` row is removed with its test.

Browser (headless Chrome, the stand-in API):

- Writes to the select and its options over 3 s of pushes: 0 (was 14 and 70).
- A pick from the dropdown by keyboard sends the switch; Now showing changes and flashes.
- A refused switch (the stand-in's `rig-team` client, driver in the car) shows the red line under Now showing.
- Screenshots at 1440 and 375 px.

Gates: the frontend's typecheck, tests and build; the root lint.

## 4. Rollout

Branch `fix/camera-drawer-groups`, one commit per step, each green:

1. The dropdown: string values, stable groups, the no-write test.
2. Now showing with the flash, the failure line under it, `result` cleared on a new request, the applied-but-unchanged check; tests.
3. Docs: the drawer spec's Now showing, Camera groups and Switching sections; this spec's status and results.

## Results

Headless Chrome, Vite dev and the stand-in API:

- Writes to the dropdown in 3 s of live pushes: select 14 → 0, options 70 → 0, attribute mutations 70 → 0.
- A keyboard pick (ArrowDown on the focused dropdown, 375 px with mobile emulation) sent `camera:set` `{ targetClientId: 'rig-windows-0001', carNumber: '7', group: 14 }`; Now showing became `#7 Us · Chase` and the dropdown followed. On desktop macOS, ArrowDown opens the native menu instead, so the pick there was not scripted.
- The flash, sampled every 150 ms from the change: `rgb(172, 209, 89)` (brand green) fading to `rgb(228, 228, 228)` (the text colour) by about 1.4 s.
- A switch on the second client (driver in the car): `Driver is in the car` in red directly under Now showing, in view at 1440 and 375 px.
- No page errors.

Frontend: 552 tests. The new dropdown test fails on the old code (2 pushes wrote the select twice and the options four times) and passes on the new.

## Deviations

- `outcomeLine` takes the switch and the client name only and returns the text or null: with `applied` gone it no longer needs the cars or the groups, and every line is red.
- Switching the drawer to another client also flashes Now showing, since its value changes; the spec's "whatever changed it" covers it.
