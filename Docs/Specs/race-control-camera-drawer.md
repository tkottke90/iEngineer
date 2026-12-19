# Design: Camera drawer (Spotter view)

**Status:** Implemented 2026-12-15 on `feat/race-control-camera-drawer`, with the deviations listed at the end.
**Scope:** `apps/frontend` only (a slide-over drawer on the Spotter view that switches the game camera and can show a live stream; a request/reply call on the socket client). No server or contract change.
**Builds on:** `Docs/Specs/race-control-driver-view.md` (where the drawer was first planned), `Docs/Specs/race-control-spotter-view.md`. Contracts: `Docs/Specs/contracts/camera.md` (outcomes), `Docs/Specs/contracts/browser-feed.md` (the dashboard's `camera` panel, the `camera:set` socket event).
**Follow-up:** OBS control, issue #21. HLS playback is built (`Docs/Specs/camera-drawer-hls.md`).

## Intent

The spotter switches the game camera (which car, which camera group) from the Spotter view, without another page or tab, and can watch the result in an optional live stream beside the race picture.

The server already has everything: the dashboard feed's `camera` panel (availability, the session's camera groups, the cars, each racing client with what its iRacing shows now, the last command) and the `camera:set` socket event, which switches and replies with a `CameraActionResult`.

## Non-goals

- The Driver view. The drawer is on the Spotter view only.
- "Watch" actions on rows in Around us, Standings or Trouble.
- Choosing a camera within a group (`camera` is always omitted: iRacing picks).
- OBS control (issue #21). The stream was first any URL in a frame; it is now HLS (`Docs/Specs/camera-drawer-hls.md`).
- Any server change.

## 1. The drawer

### Opening

- A **Camera** button in the Race Control sub-header, only on the Spotter view. It toggles the drawer and carries `aria-expanded`.
- A slide-over on the right, over the page without dimming it: the page stays live and usable. Width (changed 2026-12-15, `feat/camera-drawer-width`): below `md`, 90% of the window, so the page shows down the left edge; from `md`, half the window (`md:w-[50%]`): 384 px at 768, 512 at 1024, 720 at 1440, 960 at 1920. It covers the right half of the Spotter (Standings and the Pit plan included) while open; the stream keeps 16:9.
- ✕ or Esc closes it and returns focus to the button. It always starts closed. Switching to the Driver view closes it.
- A non-modal `<dialog open>` (never `showModal()`), labelled "Camera": the page beside it stays usable. Its classes undo the browser's dialog defaults (`left: 0`, `margin: auto`, `height: fit-content`, border and background).

### Header

- `Camera`, then the target client and its state: `Racing PC · Ready`, or the client's own `reason` when it cannot take a command.
- A client has no friendly name: it is `Racing PC`, with the first 6 characters of its id (`Racing PC c0ffee`) when more than one is connected.
- With more than one client, a picker. The choice is kept in this browser (`iengineer.camera.client`); the default, and the fallback when the stored one has gone, is the first client that is `available`, else the first client.

### Stream

Changed 2026-12-15 (`feat/camera-drawer-hls`, design in `Docs/Specs/camera-drawer-hls.md`): the stream is HLS, played in a video instead of a frame.

- Configured: the saved URL in a 16:9 `HlsPlayer` (muted, autoplaying, with controls for sound and fullscreen; a status line while connecting or retrying). Under it, a `● Live` / `Go to live` button that jumps back to the live edge, and a ⚙ button to change or remove the stream.
- Not configured: a "Set up a stream" prompt that opens a one-field form. Only `http:` and `https:` URLs are accepted; anything else shows "Enter an http or https URL". The hint: "An HLS stream URL (.m3u8), kept in this browser."
- Kept in this browser (`iengineer.camera.stream-url`). Closing the drawer unmounts the player, which stops the download.
- The stream works whether or not the camera can be switched.

### Now showing

`#7 Us · TV1` (or `#12 Hansen · TV1`), from the target client's `current` (its own live `Cam*` values), with the driver name from the camera car list. Unknown parts are `—`.

Changed 2026-12-15 (`fix/camera-drawer-groups`, design in `Docs/Specs/camera-drawer-feedback.md`): it confirms a switch. When the value changes, whatever changed it, it shows in brand green and fades to the text colour over 1.5 s (`animate-confirm`, `motion-safe:`); opening the drawer does not flash. Failures show in a red line directly under it (Switching and the outcome).

### Quick targets

Buttons, each switching to its car with the selected group:

| Button      | Car                                                            |
| ----------- | -------------------------------------------------------------- |
| Us          | the player's car (`race.hero`)                                 |
| Ahead       | the car ahead in class (`classNeighbours`)                     |
| Behind      | the car behind in class (`classNeighbours`)                    |
| Leader      | class position 1 in our class; overall P1 without a player car |
| `#22` (red) | the first car in trouble (`troubleCars`); hidden when none     |

A button whose car is unknown, or not in the camera car list, is disabled.

### Camera groups

- Up to 4 recently used groups first, as chips, most recent first; then an "All" select with every group of the session. Recent groups are kept in this browser (`iengineer.camera.recent-groups`); a group the session no longer has is dropped.
- The selected group: the one the target client shows now (`current.group`), else the most recent, else the first group.
- Picking a group switches the car shown now (`current.carNumber`) to it; disabled while that car is unknown.
- The select and its options carry the group numbers as strings, and the group list is kept while equal (`useStableComputed`): numbers never matched the DOM's strings, and a new array per push re-rendered the dropdown, so Preact rewrote it about five times a second and a pick made while it was open was lost (fixed 2026-12-15).
- A successful switch (`applied`) moves its group to the front of the recent list.

### Cars

A search box (number or name, case-insensitive) above the camera car list (already in position order, pace car and spectators excluded). Our car is marked `Us`. Tapping a row switches to that car with the selected group.

### Switching and the outcome

- One switch at a time: while one is in flight every switching control is disabled and the one pressed reads `Switching…`.
- The request is `{ targetClientId, carNumber, group }`.
- Changed 2026-12-15: a success shows no line (Now showing confirms it). A failure shows in a red line directly under Now showing, cleared when the next switch starts:

| Outcome                                                                | Text                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| `applied`, but 3 s later the camera is not the requested car and group | `<client> applied it, but iRacing still shows <Now showing>` |
| `rejected`                                                             | `Refused: <reason>`                                          |
| `disabled`                                                             | `Camera control is off on <client>`                          |
| `driving`                                                              | `Driver is in the car`                                       |
| `unsupported`                                                          | `<client> can't switch cameras`                              |
| `not_connected`                                                        | `<client> is not connected`                                  |
| `not_delivered`                                                        | `<client> didn't receive it`                                 |
| `timeout`                                                              | `No answer from <client>`                                    |
| `invalid`                                                              | `Invalid request: <reason>`                                  |
| `error`                                                                | `Error: <reason>`                                            |
| no reply in 5 s                                                        | `No reply from the server`                                   |
| socket not open                                                        | `Not connected to the server`                                |

- "Now showing" confirms the switch from live telemetry; the drawer never assumes it.
- When `camera.available` is false, every switching control is disabled and the panel's `reason` shows in the red line. With no dashboard data or no client: "No racing client connected".

## 2. Structure

```
apps/frontend/src/services/socket.ts                          SocketClient.request
apps/frontend/src/services/camera.service.ts                  useCameraSwitch
apps/frontend/src/components/camera/camera.utils.ts           quickTargets, pickClient, clientName, selectedGroup,
                                                              pushRecent, filterCars, outcomeLine, isStreamUrl, storage
apps/frontend/src/components/camera/use-camera-control.ts     useCameraControl: the behaviour
apps/frontend/src/components/camera/camera-controls.tsx       the pieces (ClientPicker, NowShowing, FailureLine,
                                                              QuickTargets, RecentGroups, AllGroups, Cars, Stream)
apps/frontend/src/components/camera/hls-player.tsx            HlsPlayer
apps/frontend/src/routes/race-control/camera-drawer.tsx       CameraDrawer: the dialog and its layout
apps/frontend/src/routes/race-control/race-control.tsx        the Camera button, open state
```

Changed 2026-12-15 (`feat/stream-control-overview`, design in `Docs/Specs/stream-control-overview.md`): the behaviour and the pieces moved to `components/camera/` so Stream Overview shares them; the drawer keeps its dialog and layout.

- `SocketClient.request<T>(type, details, timeoutMs = 5000)` sends `{ type, details }` and resolves with the `details` of `<type>:reply`. It rejects on timeout, when the socket closes, and at once when the socket is not open (never queued). One request per type at a time: a second rejects at once. A `system:error:unauthorized` reply still signs out.
- `useCameraSwitch()` → `{ pending, result, switchTo(request) }`; a rejected request becomes a result the drawer shows (`No reply from the server`, `Not connected to the server`).
- The drawer reads `dashboard.data.camera` and the race state the page already has. No new subscription.
- Storage helpers take an injectable storage, as `pit-plan.utils.ts` does, and fall back to defaults when storage is unavailable.

## 3. Testing

Frontend (Vitest):

- `SocketClient.request`: resolves on the reply; rejects on timeout, on close, when not open; a second request of the same type rejects; an unauthorized reply signs out.
- Utils: `quickTargets` (each target; ahead/behind missing; leader with and without a player car; trouble hidden), `pickClient` (stored, gone, first available, none), `clientName` (one, several), `selectedGroup`, `pushRecent` (front, dedupe, cap 4, unknown groups dropped), `filterCars`, `outcomeLine` (every failure; none for `applied`), `isStreamUrl`, storage read/write with broken storage.
- `CameraDrawer`: target and Now showing; Now showing flashes on a change, not on opening; the dropdown not rewritten by pushes that change nothing; quick targets disabled without a car; a car row sends the request; controls disabled while pending; the failure line under Now showing, none after `applied`, the applied-but-unchanged line after 3 s; unavailable disables and shows the reason; stream set up through the form (the HLS hint), changed and removed through ⚙, a bad URL refused (the player is mocked; `hls-player.test.tsx` covers playback); Esc closes.
- `RaceControl`: the Camera button only on the Spotter view; it toggles the drawer; switching to Driver closes it.

By eye: the stand-in API answering `camera:set` (applied, and `driving` from a second client) with a camera panel of two clients, at 375, 1024 and 1440 px. Against the real server: `npm run sim` and `npm run sim:camera-client`.

Gates: the frontend's typecheck, test and build; the root lint.

## Deviations

- Opening the drawer moves focus to its close button, so Esc and Tab start inside it.
- The slide-over covers the full window height, header included, rather than starting below the sub-header.
- `browserStorage` is now exported from `pit-plan.utils.ts` and shared by the drawer's storage helpers.
