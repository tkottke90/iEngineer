# Design: Stream Control overlay list

**Status:** Implemented 2026-12-15 on `feat/stream-control-overlay-list`, with the results and deviations at the end.
**Scope:** `apps/frontend` (the Overlays page, its dialogs, a service and a model, `apiFetch`, the dev proxy) and `packages/types` (the overlay list types, moved from `apps/server`). No server behaviour change.
**Builds on:** `Docs/Specs/stream-control-overview.md` (the shell, project 1 of 3), `Docs/Specs/server-overlays-editor.md` (the `/api/v1/overlays` routes), `Docs/Specs/contracts/overlays.md` (`/o/<slug>/`).
**Part of:** Stream Control, project 2 of 3. Project 3 is the overlay editor.

## Intent

Stream Control's Overlays page lists the overlays and lets the user open, create, duplicate and delete them, copy an overlay's OBS URL and turn its live data on or off. The server already has every route; the page is a placeholder.

## Non-goals

- The editor (project 3): opening an overlay lands on a holding page.
- Shared styles (`/api/v1/styles`).
- Live updates of the list from elsewhere (no socket channel).

## 1. Pages and cards

Routes:

| Path                             | Page                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| `/stream-control/overlays`       | the cards (replaces the placeholder)                                                         |
| `/stream-control/overlays/:slug` | a holding page until project 3: the overlay's name, `The editor is coming next`, a link back |

The cards page (`StreamControlLayout page="overlays"`): a grid, one column on phones, two from `sm`, three from `xl`.

- First, a **New overlay** card: a large dashed button opening the create dialog (§2).
- Then one card per overlay, sorted by name:
  - the name, a link to `/stream-control/overlays/<slug>`, the slug under it;
  - size (`400 × 900`, or `Any size`), style (its name, or `No style`), file count, last update (`2 h ago`, `Intl.RelativeTimeFormat`);
  - **Live**, the theme's checkbox: saves at once (`PATCH … { live }`), disabled while saving; a failure flips it back and shows the reason on the card;
  - **Copy URL** (`<origin>/o/<slug>/`; the button reads `Copied` for 2 s), **Duplicate** (§2), **Delete** (§2).
- No overlays: the New overlay card and `No overlays yet: create one, then add it to OBS as a browser source.`
- Loading: `Loading overlays…`. A failed load: a red line with the reason and **Retry**.

## 2. The dialogs

Modal `<dialog>`s opened with `showModal()` (focus trap, Esc, backdrop): `OverlayDialog` for create and duplicate, `ConfirmDialog` for delete.

New overlay:

- Name (required). Slug, filled from the name as it is typed (lowercase; other characters become `-`; no leading `-`; at most 63) until the user edits it, checked against the server's rule (`^[a-z0-9][a-z0-9-]{0,62}$`). Width and Height: optional whole numbers, at most 7680 and 4320.
- **Create** reads `Creating…` and is disabled while working; on success the page goes to `/stream-control/overlays/<slug>`.
- Errors show in the dialog with the server's message; `exists` reads `That slug is already used`. The input is kept.

Duplicate:

- The same dialog without size (the copy keeps the original's), titled `Duplicate <name>`, prefilled with `<name> (copy)` and the first slug not in the list (`<slug>-copy`, then `-copy-2`, …).
- On success the dialog closes and the copy's card appears; the page stays on the list.

Delete:

- `Delete <name> and all its files? OBS sources using its URL will stop showing it.` **Cancel** has the focus; **Delete** is red and reads `Deleting…` while working.
- On success the card goes; an error stays in the dialog.

## 3. Data and shared types

- `packages/types/src/overlays.ts`: `OverlayMeta` and `OverlayListItem`, moved from `apps/server/src/entities/overlays/store.ts` and `editor-api.ts`. The server imports them from `@iracing-engineer/types`; it does not change.
- `services/api.ts`: a `204` resolves `undefined`; `ApiError` gains `serverMessage` (the error body's `message`, or null) beside `code`; `apiSend(method, path, body)` sends JSON for `POST`, `PATCH` and `DELETE`.
- `services/overlays.service.ts`: `listOverlays()`, `createOverlay({ slug, name, width, height })`, `duplicateOverlay(slug, { newSlug, newName })`, `deleteOverlay(slug)`, `setOverlayLive(slug, live)`, one route each.
- `models/overlay-list.model.ts`: signals `items` and `status` (`loading`, `ready`, `error`, with the error). `load()` on opening the page and on Retry; duplicate and delete reload (the server answers with the overlay, not its list entry with file count and style name); the live toggle updates its entry in place (`live`, `updatedAt`). Actions return their error for the dialog or card, never throw.
- `vite.config.ts` proxies `/o` to the server in dev, as `/api` and `/ws`, so copied URLs (and project 3's previews) work.

## 4. Testing

Frontend (Vitest):

- `api.ts`: a `204` resolves `undefined`; `serverMessage` from the error body, null without one; `apiSend` sends JSON with its method.
- `overlays.service.ts`: each function's route, method and body (stubbed `fetch`).
- `overlay-list.model.ts`: load ready, empty and error, Retry; create returns the overlay or the error; duplicate and delete reload; the live toggle updates in place and reverts with the error.
- Slug helpers (pure): a slug from a name (case, spaces, symbols, length, no leading `-`); the first free `-copy` slug; the slug rule.
- The page: a card per overlay with its details; the New overlay card and the empty message; the create dialog fills the slug from the name until edited, shows server errors, goes to the editor route on success; Duplicate prefilled, adds the copy; Delete asks, Cancel keeps it, Delete removes it; Copy URL writes `<origin>/o/<slug>/` (stubbed clipboard) and reads `Copied`; the live toggle disabled while saving, reverting on failure.
- The holding page: the overlay's name and the link back.

Server: the type move changes nothing: typecheck and the existing overlay tests (unit, and integration on `iracing_engineer_test`).

Browser (headless Chrome): against a real `apps/server` on a spare port with a throwaway Redis and a disposable database, never the user's. Create, duplicate, toggle live, copy the URL and open it through the proxy (`/o/<slug>/` renders), delete; screenshots at 1440 and 375 px. The editor routes need a signed-in user: the plan finds how the server's integration tests authenticate; without a test seam, the check uses the page tests (stubbed `fetch`) plus `curl` against the real routes, and the results say which.

Gates: the frontend's typecheck, tests and build; the server's typecheck and tests; the root lint.

## 5. Rollout

Branch `feat/stream-control-overlay-list`, one commit per step, each green:

1. Shared types; `apiFetch` (`204`, `serverMessage`, `apiSend`); the overlays service; the `/o` proxy.
2. The model and the slug helpers.
3. The cards page, the dialogs, the holding page.
4. Docs: this spec's status and results.

## Results

The browser check ran against the server's own overlay routes, not a stand-in: a temporary harness mounted `createOverlayEditorRouter`, `createOverlayRouter` and `error_middleware` over an `OverlayService` on a disposable database (`iracing_engineer_overlays_test`, migrated, then dropped). Two things differed from the server: `requireUser` let every request through (the server checks the session with the OIDC provider, which headless Chrome cannot sign in to), and `/api/v1/auth/me` answered with a stand-in user for the Vite auth gate. Vite dev proxied to it; headless Chrome, typing with `Input.insertText`:

- The page opened with the server's seeded `Driver tag`.
- New overlay: `Fuel Gauge` filled the slug `fuel-gauge`; with 400 × 200, Create landed on `/stream-control/overlays/fuel-gauge` (the holding page, named `Fuel Gauge`).
- Back on the list: the card read `400 × 200 · No style`, `2 files · updated just now`.
- Duplicate: prefilled `Fuel Gauge (copy)` / `fuel-gauge-copy`; the copy's card appeared, the dialog closed.
- Live off: the server's list said `live: false`; the checkbox stayed off.
- Copy URL (focus emulated; headless Chrome reports the page unfocused, and the Clipboard API refuses then, so the first run showed the fallback's `Copy failed. The URL is …`): the clipboard held `http://127.0.0.1:5317/o/fuel-gauge/`; the button read `Copied`, then `Copy URL` after 2 s. The copied URL with `?source=sample` rendered 200 through the Vite proxy. Without it the harness answered 500, because its data inputs are empty (`telemetry.sessionInfo` undefined); the server supplies them.
- Delete the copy: the dialog named it, Cancel had the focus; Delete removed the card.
- No page errors. Screenshots at 1440 and 375 px (cards, the create dialog, the delete dialog).

Tests: frontend 650 (22 for the page, 16 for the model and its errors, 31 for the helpers, 6 for the service, 5 more for `api.ts`); server unit tests and the overlay integration test pass (the known failure "fill in a session's identity from a later session_start" stays).

## Deviations

- Copy URL has a fallback the spec did not name: the Clipboard API exists only in secure contexts, and the app is often opened over plain http on the LAN, so `utilities/clipboard.ts` falls back to an off-screen textarea with `execCommand('copy')`; when both fail, the card shows the URL.
- `src/test-setup.ts` gives jsdom `HTMLDialogElement.showModal` and `close` (it has neither).
- The model is a class (`OverlayList`), as the other models are, rather than a factory.
