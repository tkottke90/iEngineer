# Design: HLS stream in the Camera drawer

**Status:** Implemented 2026-12-15 on `feat/camera-drawer-hls`, with the results and deviations at the end.
**Scope:** `apps/frontend` only (the drawer's stream, a new `HlsPlayer`, the `hls.js` dependency). No server change.
**Builds on:** `Docs/Specs/race-control-camera-drawer.md` (its Stream section, which this replaces), `Docs/Specs/frontend-dev-memory-leak.md` (why buffers are capped). Issue #21 (OBS control and HLS).

## Intent

The drawer shows the saved stream URL in an `<iframe>`. An HLS playlist (`.m3u8`) is not a page, so the browser downloads it instead. The stream is HLS: play it in a `<video>`.

The user's stream server (`stream.tdkottke.com`, nginx-style HLS) serves a live playlist (`application/vnd.apple.mpegurl`, no end marker) of 10 s MPEG-TS segments (~9 MB each, ~7 Mbit/s), and answers playlist and segments with `access-control-allow-origin: *`, so a player on the frontend's origin can fetch them. With 10 s segments the picture runs about 20–30 s behind live; that is set by the server's segment length.

## Non-goals

- Other kinds of stream (an embeddable page, Twitch): the frame goes; the stream is assumed HLS.
- OBS control (still issue #21).
- Lower latency through player tuning: it needs shorter segments on the server.
- Sound on by default: browsers block autoplay with sound.

## 1. The player

- `HlsPlayer({ url })` (`apps/frontend/src/routes/race-control/hls-player.tsx`) replaces the frame in the drawer's stream section: `<video muted autoplay playsinline controls>` in the same 16:9 box. The controls give unmute and fullscreen.
- How it plays (order changed during the build, see Deviations):
  - Where Media Source exists (`MediaSource`, or `ManagedMediaSource` on iOS 17.1+): `hls.js/light` is loaded with a dynamic `import()` (its own chunk); when `Hls.isSupported()`, an `Hls` is created, `loadSource(url)`, `attachMedia(video)`. This includes browsers that also play HLS natively.
  - Otherwise, or when hls.js does not support the browser, native HLS (`video.canPlayType('application/vnd.apple.mpegurl')`): `video.src = url`. Without Media Source hls.js is never loaded.
  - Neither: `This browser can't play HLS`.
- hls.js settings: `backBufferLength: 30` and `maxBufferLength: 30` (seconds), so memory stays bounded through a long race (the default back buffer is unbounded). Live sync stays at hls.js's default, 3 segments behind the newest.
- A new URL or unmounting destroys the `Hls` and releases the source (`removeAttribute('src')`, `load()`). The drawer unmounts the player when it closes, so a closed drawer downloads nothing.
- Status, in a line under the video:
  - `Connecting…` until the video can play (`loadeddata`).
  - A fatal network error: `Stream unavailable, retrying…`, then `startLoad()` after 5 s.
  - A fatal media error: `recoverMediaError()` once; if it is fatal again, the player is rebuilt.
  - Any other fatal error: `Stream unavailable, retrying…` and the player is rebuilt after 10 s.
- Live, a button under the video beside ⚙ Stream (added 2026-12-15 at the user's request): `● Live` at the live edge, `Go to live` once paused or more than 1.5 × hls.js's target latency behind (about 4½ segments; 45 s on a native player, which reports no segment length). Clicking seeks to `hls.liveSyncPosition` (native: the end of the seekable range, or a reload of the playlist when there is none) and plays. It shows only while playing.
- The URL: `isStreamUrl` still accepts `http:` and `https:` only. The setup hint becomes `An HLS stream URL (.m3u8), kept in this browser.` The saved URL (`iengineer.camera.stream-url`) carries over.

## 2. Testing

Frontend (Vitest), with `hls.js/dist/hls.light.mjs` mocked by a fake `Hls`:

- Native: the video's `src` is the URL; hls.js is not imported.
- hls.js: created with the buffer caps; `loadSource(url)` and `attachMedia(video)` called.
- A new URL destroys the old `Hls` and creates a new one; unmounting destroys it and releases the source.
- Neither: the `can't play HLS` message.
- A fatal network error: `Stream unavailable, retrying…`, `startLoad()` after 5 s (fake timers).
- A fatal media error: `recoverMediaError()`.
- `Connecting…` until `loadeddata`.
- The drawer's stream tests move from the frame to the player; set, change and remove the URL still work, with the new hint.

Browser (headless Chrome, the stand-in API, the user's real stream):

- Set the URL: `video.readyState ≥ 2` and `currentTime` advancing over 20 s.
- Heap after a forced collection flat over 2 minutes with the stream playing.
- Closing the drawer stops the playlist requests.
- `hls.js` in its own chunk; the main bundle grows by a few hundred bytes.

Gates: the frontend's typecheck, test and build; the root lint.

## 3. Rollout

`hls.js` `1.7.5`, exact, in `apps/frontend` only, and inlined in tests like the signals packages. One commit per step, each green:

1. The dependency and `HlsPlayer` with its tests.
2. The drawer uses the player; its tests and hint.
3. Docs: the drawer spec's Stream section, this spec's status, a comment on issue #21 that HLS playback is built (OBS control stays open).

## Results

Headless Chrome 159, the Vite dev server and the stand-in API, playing the user's live stream at 1440×900.

First runs, before the order changed: Chrome 159 answers `maybe` for native HLS, so the player took the native path and never loaded hls.js. It played (1920×1080, `currentTime` keeping pace with the clock for 5½ minutes, a heap no different from the page without the stream), but Chrome's native player reports an infinite duration and no seekable range, so no seek worked, and the caps and retries did not apply.

With hls.js first (the shipped order):

- Playing within 3 s of opening the drawer from a `blob:` source: `readyState` 4, 1920×1080, `currentTime` keeping pace with the clock, no status line.
- The buffer holds 60 s (30 s back, 30 s ahead; 450–510 s at the end of a 3-minute run). A seekable range follows the playlist window.
- Live button: `● Live` while playing 21–28 s behind the edge (10 s segments); scrubbed back 60 s, `Go to live`; clicked, back to 24 s behind. Paused, `Go to live`; clicked, live again.
- Heap after a forced collection, every 15 s, on the production build (`vite preview`), with a same-page baseline without the stream in a separate process:

  |                         | Stream playing (35 min)                                    | No stream (30 min)        |
  | ----------------------- | ---------------------------------------------------------- | ------------------------- |
  | Before the drawer opens | 2.5 MB                                                     | 2.5 MB                    |
  | Warm-up                 | 4.3 → 5.1 MB by minute 4 (hls.js's code and first buffers) | 2.8 → 3.3 MB by minute 10 |
  | Steady state            | 5.1 → 5.5 MB over minutes 4–29, about 1 MB an hour         | flat at 3.36 MB           |

  About 20 MB over a 24-hour race: no fix needed. Closing the drawer returns to 5.1 MB; hls.js's module stays loaded for the next open. The dev server grows on its own (about 1.5 MB per 10 minutes without the stream), so measure memory on a production build.

- A tab that has never been shown does not load media in Chrome: a stream started in a background tab waits on `Connecting…` (its playlist reloads, no segment loads) until the tab is shown. The drawer opens on a click, so a user's stream always starts in a visible tab; a test that opens several tabs must start the stream in the front one.
- Closing the drawer: no playlist or segment request in the 25 s after.
- Build: hls.js light in its own chunk (363 kB, 116 kB gzip). The main bundle grew 2.9 kB (1.2 kB gzip), more than the few hundred bytes estimated: the player and Vite's dynamic-import helper.
- Frontend: 537 tests (27 for the player).

## Deviations

- The import is `hls.js/light` (the package's export for `dist/hls.light.mjs`), with a declaration (`src/hls-light.d.ts`) that gives it the full build's types; hls.js ships none for the light build.
- hls.js is not inlined in tests: `HlsPlayer` takes its loader as a prop, and the tests pass a fake `Hls` instead of mocking the module. The drawer's tests mock `./hls-player`.
- The status line also clears on `playing`: after a network retry the same source resumes without another `loadeddata`.
- A second fatal media error rebuilds the player after 10 s, like any other fatal error.
- hls.js comes before native HLS, the reverse of the design: Chrome now plays HLS natively, but cannot seek, and its native path skips the buffer caps and retries. hls.js's own documentation recommends this order. Safari and iOS 17.1+ now load the hls.js chunk too.
- The Live button was not in the design; the user asked for it after the build.
- If the hls.js chunk fails to load (offline, or a deploy replaced it), the player shows `Stream unavailable, retrying…` and loads it again after 10 s.
