# Design: Tauri client UI refresh

**Status:** Implemented (2026-12-21). Verified in Chromium with Tauri stubbed and by `cargo check --target x86_64-pc-windows-gnu`; the window controls, tray, startup entry and single instance are not yet tried on a real Windows machine.
**Touches:** `apps/tauri-client` (webview and Rust shell), `packages/shared-styles` (new), `packages/ui`, root build scripts and CI workflows. The hub, the Redis contracts and the wire format are unchanged.

## Why

The Tauri client is unstyled: no stylesheet, inline hex colours, the OS window frame. It is where the user signs in, checks that telemetry is flowing, and lets the hub drive the camera, so it should read as one product with `apps/frontend` and answer "is it working?" at a glance. The user also wants a borderless window with its own controls, and the option to keep the app in the Windows tray.

## Goals

- The client looks like the web app: the `@tkottke90/theme-hexagon-tactical` tokens, the carbon-weave background, header bar with navkeys and status tags, and content on cut-corner plates.
- Visual priority is setup and connection status. Debug information stays, one step further away (Settings → Debug).
- A borderless window with its own minimize, maximize and close buttons, draggable by the title bar.
- An opt-in "keep running in the tray" mode.
- An opt-in "start with Windows" setting.
- The styles live in one new package, `packages/shared-styles`, built before anything that uses it.
- The app version shows next to the title, and an Upgrade button appears in the header when a newer release exists.
- The client moves to Preact 11, like the frontend.

## Non-goals

- Converting `apps/frontend` to the shared package. The styles are copied out of its `index.css` and the frontend keeps its own copy. A follow-up task converts it and deletes the duplicate. Until then a change to an `ht-*` class must be made in both places (noted in `AGENTS.md`).
- Restructuring `DebugPanel` (933 lines). It gets the theme (plates, tokens, tags) and nothing else.
- New features in Live, Replay or Settings beyond those listed here.
- Changing what the client publishes, or how.

## Anti-goals

- Never adds itself to the startup list without the user switching it on. No prompt, no nag, no "recommended" default, nothing on install or first run.
- Never hides in the tray unless the user chose that. The default close button quits.
- A window the user cannot move, resize or close (a broken custom title bar) is a failure even if everything else works.

## Approaches considered

|                                       | How                                                                                                                         | Trades off                                                                                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Shared styles package (chosen)** | New `packages/shared-styles` with Tailwind 4; the `ht-*` classes and token mapping copied in; the Tauri client consumes it. | Needs a build step that runs before the apps, and a temporary duplicate in the frontend. One place to change styles once the frontend follows. |
| 2. Copy the CSS into the client       | Paste the classes into the client's own stylesheet.                                                                         | Fastest, but two diverging copies forever. Defeats the aim of matching the website.                                                            |
| 3. Plain CSS, no Tailwind             | Hand-written classes over the tokens.                                                                                       | Lighter, but a second implementation of the same components.                                                                                   |

The user picked 1 and narrowed it: copy now, convert the frontend later.

## Design

### Shared styles (`packages/shared-styles`)

- Workspace package `@iracing-engineer/shared-styles`. Tailwind 4 is a dev dependency here, with `@tkottke90/theme-hexagon-tactical` as a dependency. The theme comes from the private registry; the root `.npmrc` already names it and `NPM_TOKEN` supplies the token.
- Content, copied from `apps/frontend/src/index.css`: the `@theme` blocks that reduce Tailwind's palette to the theme's colours and map the tokens, the `@layer base` page recipe (carbon weave under a sheen), and the `@layer components` classes (`ht-plate`, `ht-plate-title`, `ht-tag`, `ht-avatar`, `ht-readout`, `ht-navkey`, and the flag variants). Not copied: anything specific to the frontend's screens (series colours, `--animate-confirm`, the `wide` breakpoint) unless the client needs it.
- It has a build script wired into `build:packages`. The client's `dev`, `build`, `typecheck` and `test` all need its output, so the build must run first in every path: `npm run build`, `npm test`, `npm run dev:tauri`, `beforeDevCommand` and `beforeBuildCommand` in `tauri.conf.json`, and the Windows build and release workflows (`.github/workflows/build-windows.yml`, whose workspace map also lists packages by name, `release.yml`, `scripts/build-windows-push.sh`, `scripts/build-windows.cmd`), which build `packages/types` and `packages/ui` by name today. `npm run build -w packages` runs packages in workspace order, not dependency order; the builder confirms the order is right or makes it explicit.
- Exact file split is the builder's: the client must get the same `ht-*` output, and be able to use Tailwind utilities limited to the theme's colours, as the frontend can.

### Window

- `decorations: false`, still resizable. Default 1000×700 with a minimum of about 800×560 (my call; 1200×800 is more than a status window needs).
- A `TitleBar` component: the iEngineer wordmark, a drag region (`data-tauri-drag-region`; double-click toggles maximize), and minimize, maximize/restore and close buttons. Close hovers red.
- The buttons use the window API. The `default` capability gains only what is used: minimize, toggle-maximize, close, hide, start-dragging, is-maximized (the restore icon follows resize events).
- Windows loses the native Snap Layouts hover on the maximize button. Accepted.
- Layout is the user's choice **A** from the mockup (`https://claude.ai/artifact/PKYE9BJPSMU7cwDLkiZmvW`): title bar, then the frontend's header bar (navkeys left, status tags right), then the page.

### Pages

- **Status** (today's Live): a Connection plate (account, telemetry, iRacing, Redis, Redis target, last error), a Remote commands plate (camera control, refuse while driving), a Session plate (track, session type, car, lap and fuel as readouts). The header tags show iRacing, Hub and Camera state. The version-mismatch banner and replay banner become alert plates under the header. On a version mismatch the header's Hub tag turns red ("Hub: not sending") and the Connection plate's Account row reads "Version mismatch".
- **Version and upgrade.** The wordmark in the title bar is followed by the running version (`v1.0.0`, from the app API). When the existing update state is `available`, the title bar shows a compact **Upgrade to X.Y.Z** key just left of the window controls, outside the drag region. Pressing it calls `update_install`, as the banner's button does today; nothing installs without that press (`Docs/Specs/release-deployment.md` §4). While `downloading` and `installing` the key becomes a progress tag in the title bar; on `failed` an alert plate under the header shows the message and the key returns. The update state and Rust side are unchanged. `UpdateBanner` is replaced by this header control.
  - Two things the banner showed must not be lost: when `majorDiffersFromServer` is set, the key is amber and pressing it first opens a confirm plate with the warning (no telemetry is sent until the server is updated too) and an Install and restart button; and the release notes are reachable from the key (a plate opened by the same control), not dropped. Both are my calls.
- **Replay:** the existing flow in the theme's plates and keys.
- **Settings:** Connection tab (server URL, sign-in) plus a new Window section (the two options below); Debug tab as today, themed. `SettingsTabs` in `packages/ui` is hardcoded inline CSS and is restyled to the theme (or replaced by a client component if that is simpler).
- The camera switches move to the Status page (my call: they are the remote-control state the user checks most). They save as they are toggled, as a switch does, and no longer wait for Settings → Save. The server URL keeps its Save button.

### Tray, autostart and single instance

- **Setting `keep_in_tray`** (off by default) in `AppConfig`; run `npm run types:generate` and commit the bindings. When on, a close request hides the window (`prevent_close`) instead of quitting. When off, close quits, as today. Minimize always goes to the taskbar.
- **Tray icon** (Tauri `tray-icon`): exists only while `keep_in_tray` is on. Left-click shows and focuses the window. Menu: Open, Camera control (checkbox, writes the same config as the Status page), a one-line status, Quit. Quit is the only real exit while the tray is on. The tooltip carries the status text. The tray shows the app icon with the status in its tooltip and menu; the optional red or lime tint did not ship.
- **Start with Windows** (`tauri-plugin-autostart`): a switch in Settings → Window, off by default. Its position is read from the OS each time the page opens, not stored in `config`, so it cannot disagree with the Startup Apps list. Turning it off removes the entry. The entry launches with a `--hidden` flag: the window starts hidden only when `keep_in_tray` is also on (otherwise there would be no way to reach it); with the tray off, it opens normally.
- **Single instance** (`tauri-plugin-single-instance`): a second launch shows and focuses the existing window. Needed once the window can hide, so a second copy does not start a second publisher.
- **Status text lives in Rust.** The tray must work with the window hidden, so a Rust-side aggregator derives the one-line status from state Rust already holds: publisher status, iRacing connection and `camera_control_enabled`. It does not wait for the webview. The header's **Hub** tag means the publisher is connected (Redis publishing), the same state as the Status page's Telemetry row; there is no new hub-heartbeat notion.
- **One writer for camera settings.** The camera switches (Status page, tray menu) go through dedicated Rust commands that change the stored config under its lock and emit `config://changed`; every view re-reads on that event. The Settings form owns only the server URL and does not write the camera fields, so a tray toggle and a dirty form cannot overwrite each other.
- **Hidden start without a flash.** The main window is declared `visible: false` in `tauri.conf.json` and shown from `setup` once the config is loaded, unless the app was launched with `--hidden` and `keep_in_tray` is on. `tauri` gains the `tray-icon` feature.
- Platform: the shell has to compile and run on macOS (where the developer works) and be checked with `cargo check --lib --target x86_64-pc-windows-gnu`. Windows is the target; other platforms may differ in details.

### Preact 11

- `apps/tauri-client` moves from Preact 10 to 11.2.0, the version the frontend uses. `@preact/preset-vite` and Vitest stay on the client's Vite.
- Risk: the root has Preact 10 (for the hub) and `packages/ui` declares `preact ^10`. A bundle that holds two Preact copies breaks hooks. The client is the only consumer of `packages/ui`, so `packages/ui` moves to Preact 11 too (peer range and dev dependency; its mocha tests run on 11). The client's Vite config dedupes `preact`, and a test fails if two copies are resolved (the frontend has the same guard in `src/signals.test.tsx`). The hub stays on 10.
- The client has not used Tailwind or Preact-11 features before; the existing component tests (`Live`, `Replay`, `AccountSection`, banners) must still pass, updated only where the markup changed.

## Constraints

- Follow `AGENTS.md`: comments only for a non-obvious why, delete rather than shim, Rust is the source of truth for `AppConfig` (regenerate types), and gate Rust changes with the Windows-gnu `cargo check`.
- Theme and Tailwind packages come from the private registry (`NPM_TOKEN`). CI already has the token for the image build; confirm the workflows that build the client use it.
- The token never goes in a committed file: the existing `.npmrc` stays token-free and reads `NPM_TOKEN` from the environment.

## Left to the builder

- Tailwind setup details in the shared package and the client; the exact CSS file split.
- The structure of components (`TitleBar`, `Plate`, `StatusTag`, and so on) and where they live in the client.
- How to run the existing tests under the new setup, and how to take screenshots with `invoke` stubbed.
- The tray icon variants (see above).

## Done means

- `npm run build`, `typecheck`, `lint`, `npm test` pass from a clean checkout, in that order, with the shared package built first.
- The client renders in Chromium against Vite with Tauri stubbed, and its screenshots match mockup A in structure and theme (checked by looking).
- `cargo check --lib --target x86_64-pc-windows-gnu` and `cargo test --lib -- --test-threads=1` pass.
- Not verified without a Windows machine: the window controls, tray, autostart entry and single-instance on real Windows. Stated in the hand-off, not claimed.
