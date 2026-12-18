# Plan: Stream Overlays

**Spec:** `Docs/Specs/overlays.md`
**Status:** Proposed (2026-12-05)
**Branch:** a new branch off `chore/reset` (or off `main` once the reset merges).

## Decisions (agreed)

| Topic        | Decision                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Storage      | `overlays` + `overlay_files` tables in PostgreSQL. File content is a `bytea` blob. No versioning; saves overwrite, with an etag guard against lost updates.  |
| Live updates | Server-rendered first paint. An injected runtime **polls** `/o/_data` and re-renders the template client-side (Nunjucks slim runtime + idiomorph DOM morph). |
| Auth         | Shared secret (`HUB_SECRET`) protects the editor through a signed cookie and a hono-preact route guard. Serving `/o/*` stays public on the LAN.              |
| Data scope   | Broadcast-relevant fields only (spec §5). Enumerations and bitfields that need translation are out of scope.                                                 |

## Approach

Six slices, each ending green on the existing gates:

- `npm run build && npm run typecheck && npm run lint`;
- workspace tests;
- hub integration tests (with `REDIS_URL` + a disposable `DATABASE_URL`);
- `cargo test` plus the Windows `cargo check`;
- the generated-types drift check.

One commit per slice. Reuse what exists. Do not build parallel paths:

- `buildDashboard`'s inputs;
- the pipeline notifier (`src/realtime/channels.ts`);
- the `PersistenceQueue` pattern of keeping PostgreSQL off the live path;
- the `/assets` static-serving code in `api.ts`;
- `scripts/simulate-session.mjs`.

---

## Slice 1: Upstream driver and track fields (Tauri contract v1.1)

**Rust** (`apps/tauri-client/src-tauri`):

- `iracing/types.rs`: add `SessionDriver.abbrev_name`, `irating`, `license_string`, `license_sub_level` (all `Option`) and `SessionInfo.track_display_name`, `track_config_name`.
- `iracing/session_yaml.rs`: parse `AbbrevName`, `IRating`, `LicString`, `LicSubLevel`, `WeekendInfo.TrackDisplayName` / `TrackConfigName`, defensively, as the existing fields are. Extend the YAML fixture tests: a missing `IRating` gives `None`, and `LicSubLevel: 341` is kept as `341` (the hub divides by 100 to get safety rating `3.41`).
- `contracts/events.rs`: carry the two track fields on `SessionEventPayload` (optional, omitted when `None`).
- Run `npm run types:generate` and commit `packages/types/src/generated/`.

**Docs and tools:**

- `Docs/Specs/contracts/redis-streams.md`: document the v1.1 additions.
- `scripts/simulate-session.mjs`: give every driver an iRating, license string, sub-level and abbreviated name; add a track display name and config; add a `--driver-swap-lap N` option that changes the player's name and ratings for acceptance test 1.

**Gate:** Rust tests and the Windows check; the drift check.

## Slice 2: Field catalogue, context builder, data endpoint

**`packages/types`:**

- `src/overlay-fields.ts`: the descriptor tree. Each node has a path, a type (`string | number | boolean | DriverView | array`), a description and an example. It covers `meta`, `session`, `player`, `camera`, `standings`, `battles`, `telemetry`, `laps` and `fuel` (spec §5).
- `src/overlay-context.ts`: the `OverlayContext` and `DriverView` types, plus `OVERLAY_SCHEMA_VERSION = 1`.

**Hub** (`apps/hub-server/src/overlays/`):

- `context-builder.ts`: `buildOverlayContext(inputs)`.
  - It is pure and uses the same inputs as `buildDashboard`: the telemetry store, race state, `StrategySnapshot` and gap-model battles.
  - **Derived fields:**
    - `interval`, from the `gapToLeader` of the car one position ahead;
    - `pitStops`, by adding `pitStops` to `CarState` and incrementing it on pit entry in `SessionProcessor`;
    - `isOnCamera`.
  - Pace car and spectators are excluded.
  - Zero or negative SDK sentinels become `null`.
- `data-feed.ts`:
  - `dataVersion` counter, incremented by a listener on the existing notifier;
  - the context and its JSON cached per version;
  - `sampleContext(tick)`, deterministic sample data that changes with `tick`.
- `api.ts`: `GET /o/_data?since=&source=` (spec §6), with `Access-Control-Allow-Origin: *`.
- `scripts/gen-overlay-fields-doc.mjs` → `Docs/Specs/contracts/overlays.md` (field reference). Root script: `overlays:fields-doc`.

**Tests:**

- builder against fixture state: null handling, ordering, interval, pitStops, camera driver;
- **catalogue consistency:** every catalogue path exists in the builder output and the sample context, and every output key is catalogued;
- the `/o/_data` `204`/`200` cursor;
- sample data animates.

## Slice 3: Storage, rendering, serving, runtime

**Migration:** `migrations/005_overlays.sql` (spec §8).

**`src/overlays/store.ts`** (`OverlayStore`):

- **Cache:** loads all overlays and files into memory at startup, after migrations.
- **Write-through:** CRUD writes go to PostgreSQL, then update the cache.
- **Validation:** slug and path rules, the extension/content-type allowlist and size limits.
- **Etag guard:** `saveFile(slug, path, bytes, expectedEtag)` returns a conflict on mismatch.
- **Outage:** while PostgreSQL is down, reads come from the cache and writes fail clearly.
- **Registration:** registered in `server/runtime.ts`, started in `server-init.ts`.

**`src/overlays/render.ts`:**

- A Nunjucks `Environment` per overlay, with a custom loader backed by the store (`index.njk` plus `{% include %}`/`{% extends %}` of `*.njk` in the same overlay).
- Autoescape on, no globals.
- Compiled templates cached by file etag.
- Render errors carry file, line and column.

**`src/overlays/filters.js`:**

- Dependency-free ES module exporting `registerFilters(env)` (spec §5.3).
- Imported by the server, and served verbatim to browsers as `/o/_filters.js`, so both sides run the same code.

**`src/overlays/runtime.js`:** the browser runtime (spec §7):

- polling with backoff and the `since` cursor;
- re-render plus an idiomorph `<body>` morph;
- `window.iengineer` API;
- the `data-iengineer-stale` flag.

**Routes in `api.ts`** (fixed prefixes only):

- `/o/:slug` redirect and `/o/:slug/` render with runtime injection (live overlays only);
- `/o/:slug/*` raw files with ETag and content type, refusing `*.njk`;
- `/o/:slug/_template.js` (`nunjucks.precompileString` for every `*.njk`, cached);
- `/o/_runtime.js`, `/o/_filters.js` and `/o/_vendor/{nunjucks-slim,idiomorph}.min.js`;
- CSP headers (spec §10, plus `OVERLAY_CSP_EXTRA`).

**Vendored files** are read from `node_modules` at startup by resolved path (`createRequire(import.meta.url).resolve(...)`), so dev and the built server behave the same. Check that the Dockerfile's pruned `node_modules` still contains them.

**Dependencies (hub):** `nunjucks` and `idiomorph`, plus `@types/nunjucks` (dev).

**Seed:** if no overlays exist, import `public/assets/driver-tag.html` as overlay `driver-tag`:

- `index.njk`, bound to `player.name`, `player.iRating`, `player.safetyRating` and `player.license`;
- `wsu.style.css`, if it has been added to `public/assets/`.

The original public file stays until the operator removes it.

**Tests:**

- render with sample data, include/extends, autoescape, error positions;
- filters (shared file, one test suite);
- content types and ETags, `.njk` not served, slug redirect;
- runtime injection only when `live`;
- store validation and limits, and the etag conflict;
- **integration** (PostgreSQL): migration from empty, store CRUD round trip, serving from cache after PostgreSQL stops.

## Slice 4: Shared-secret auth

- `src/auth/secret.ts`:
  - `isEditorEnabled()` (false when `HUB_SECRET` is unset or `change-me`);
  - `issueCookie()` / `verifyCookie()`, using HMAC-SHA256 over the expiry with constant-time comparison.
- `src/auth/guard.ts`: `requireEditor` = `defineServerMiddleware` (redirect to `/login`, or deny with a setup message when the editor is disabled), plus a client guard for UX only.
- `src/pages/login.tsx` / `login.server.ts`: the secret form and a `login` action that sets the cookie; `logout`.
- `routes.ts`:
  - an `/overlays` parent node with `use: requireEditor`, so the list and editor inherit it;
  - `/login`.
- `api.ts`: a cookie check middleware on `/api/overlays/*` (binary uploads).

**Tests:**

- cookie sign/verify/expiry/tamper;
- the guard refuses render, loaders and actions without the cookie, and the disabled-editor path;
- `/o/*` is reachable without the cookie.

## Slice 5: Editor UI

**Pages** (`src/pages/overlays/`): `index.tsx` + `.server.ts` (list), and `edit.tsx` + `.server.ts` (editor).

**Server actions** (Standard Schema validation, consistent with hono-preact docs):

- `createOverlay`, `duplicateOverlay`, `deleteOverlay`, `updateSettings`;
- `saveFile` (text, with `expectedEtag`), `renameFile`, `deleteFile`;
- `previewOverlay(buffers) → previewId`.

**Preview sessions:**

- in-memory, 10-minute TTL, bounded to 50;
- served at `/o/_preview/:id/` (and `/*`) using the same renderer with buffers layered over the stored files.

**Binary uploads:** `POST /api/overlays/:slug/files` (multipart), guarded.

**Client components:**

- **File list.**
- **CodeMirror 6 editor:**
  - packages `@codemirror/view`, `@codemirror/state`, `@codemirror/lang-html`, `@codemirror/lang-css`, `@codemirror/lang-javascript`, `@codemirror/legacy-modes` (jinja2) and `@codemirror/autocomplete`;
  - loaded with dynamic `import()`, so the dashboard bundle doesn't grow.
- **Preview:**
  - an iframe with `sandbox="allow-scripts"`;
  - controls for data source (Live/Sample), background (checkerboard/dark/light/green) and size preset, with scale-to-fit;
  - an error banner that jumps to the file and line.
- **Settings form.**
- **Field reference drawer:** live values from the existing dashboard live loader, or a light `overlayFields` live loader; click to insert.

**Navigation:** add an "Overlays" link to the dashboard top bar.

**Tests:**

- action validation and errors (slug clash, path rules, limits, etag conflict);
- preview session layering and TTL;
- headless-Chrome screenshot check of the editor with the seeded `driver-tag` (as done for the dashboard).

## Slice 6: Docs and hardening

- `Docs/Specs/contracts/overlays.md`: the generated field reference, URLs, the runtime API and the polling protocol.
- `README` (overlays and OBS setup); `AGENTS.md` (contract pointer and overlay invariants: cache-first serving, fixed `/o/` prefixes, shared filters file).
- `.env.example`: `OVERLAY_CSP_EXTRA`, and a note that `HUB_SECRET` must be changed to enable the editor.
- Add the overlay integration tests to CI (they already run under `test:integration`).

## Verification (end to end)

1. `npm run sim -- --laps 20 --driver-swap-lap 6`, plus the dev hub.
2. Log in with `HUB_SECRET` and open `/overlays`. `driver-tag` is listed.
3. **Preview:** edit `index.njk`; within ~1 s the preview shows the change against **Live** data. Switch to **Sample**: every field renders.
4. Save. Load `http://<hub>:5173/o/driver-tag/` in a headless browser and as an OBS browser source. It shows the player's name, iRating and SR, and switches to the new driver at lap 6 without reloading.
5. Stop the simulator: within 2 s `<html data-iengineer-stale>` is set.
6. **PostgreSQL outage:** stop PostgreSQL. `/o/driver-tag/` and `/o/_data` keep working, and editor saves report the outage.
7. **Auth:** without the cookie, `/overlays`, its actions and the upload endpoint are refused. With `HUB_SECRET=change-me`, the editor shows setup instructions.

## Risks and notes

- **Re-render cost:** client-side Nunjucks plus a DOM morph at 1 Hz is cheap for tag-sized overlays. A full 60-car standings table at 250 ms polling is the worst case; measure it in Slice 3, and if it's heavy, morph only the changed subtree.
- **Vite dev:** the runtime and vendor files are served by Hono routes, not Vite, so the dev-server workarounds in `vite.config.ts` don't affect them. Check the `/o/` routes in dev and in the built server.
- **CodeMirror bundle size:** keep it behind a dynamic import on the editor page only.
- **Translation:** enum translation (flags, phase, tyre compound, license colour) is the natural next feature, as filters backed by translation tables.

## As built

Where the implementation differs from this plan:

- **Validation:** actions validate their payloads by hand (`str()` and the `validate*` helpers in `overlays/files.ts`) rather than with Standard Schema.
- **Guard:** server-only. A client-side hint guard redirected in a loop, because the hint was stored per origin while the cookie is per host. The guard module stays client-safe and loads cookie verification (`auth/editor-request.ts`, `node:crypto`) lazily on the server.
- **Pages:** `pages/overlays/list.tsx` and `edit.tsx`; the preview action is `preview`.
- **Field reference:** polls `/o/_data` every 2 s instead of using a live loader.
- **Error matching:** overlay errors are matched by `name` (`isOverlayError`, `isRenderError`). After a Vite dev SSR reload, the `globalThis`-anchored store and renderer throw classes from the old module instance, so `instanceof` misses them.
- **Rendering:** Nunjucks' callback API, on both server and browser. The synchronous API throws errors from included templates out of its task queue and crashes the process.
