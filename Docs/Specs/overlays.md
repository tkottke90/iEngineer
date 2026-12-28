# Spec: Stream Overlays

**Status:** Proposed (2026-12-05)
**Owner:** hub (`apps/hub-server`), with additive changes to the Tauri session contract.
**Plan:** `Docs/plans/overlays-plan.md`

## 1. Summary

The hub already holds live telemetry and race state in memory. This feature lets the operator turn that data into **stream overlays**: small web pages (Nunjucks template + CSS + JS + SVG/images) that OBS Studio loads as browser sources. Overlays are created and edited in the hub's UI, with a live preview, and are served by the hub with a well-defined set of broadcast fields injected.

`apps/hub-server/public/assets/driver-tag.html` is the first concrete case: a "Now driving" tag showing the driver's name, iRating and safety rating.

## 2. Goals

1. A versioned, documented **field catalogue** (`OverlayContext`) of broadcast-relevant values, ready to drop into a template.
2. **Store** overlays and their files in PostgreSQL. Each file's content is a blob.
3. **Serve** overlays at stable URLs that OBS can load: the rendered template plus its CSS, JS, SVG and image files.
4. **Live updates without page reloads.** The rendered page includes a script that polls the hub for fresh data and re-renders the template in place.
5. An **editor UI** to create, edit and delete overlays and their files, with a real-time **iframe preview** against live or sample data.
6. **Editing is unauthenticated** for now (LAN only); access control is deferred to RBAC. Viewing overlays stays open on the LAN so OBS needs no credentials.

## 3. Non-goals (v1)

- **Versioning or revision history** of overlay files. Saving overwrites.
- **Enumerated values that need translation:**
  - session flags and phase;
  - session state;
  - track surface;
  - tyre compound index;
  - pit-service flag bits;
  - camera state bits;
  - license colour/class codes.

  They need translation tables and come later. v1 carries only values that display as they are: strings, numbers and booleans.

- **Sharing partials or scripts between overlays.** Each overlay's templates and JS are self-contained. Shared CSS and assets are covered by shared styles (`overlay-styles.md`).
- **Import/export, zip download, and a template marketplace.**
- **User accounts, roles and remote (internet) access.**
- **Auth for the race-control dashboard and camera action.** These stay as they are today; see §10.

## 4. Concepts

| Term               | Meaning                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overlay**        | A named, slugged bundle of files with settings (size, poll interval, live on/off). URL: `/o/<slug>/`.                                                                      |
| **Entry template** | `index.njk` in the overlay; rendered for `/o/<slug>/`. Required.                                                                                                           |
| **Overlay file**   | Any file in the overlay: `*.njk` (templates and partials), `*.css`, `*.js`, `*.svg`, `*.json`, and images/fonts (`png`, `jpg`, `webp`, `gif`, `woff2`). Stored as `bytea`. |
| **OverlayContext** | The data object injected into templates.                                                                                                                                   |
| **Runtime**        | The script the hub injects into every live overlay. It polls `/o/_data`, re-renders the template client-side and exposes a small JS API.                                   |

## 5. Field catalogue (`OverlayContext`, schema v1)

The catalogue is the contract between the hub and template authors.

- **Source of truth:** a descriptor tree in `packages/types/src/overlay-fields.ts`, where each field has a path, type, description and example. From it come:
  - the `OverlayContext` TypeScript type (`packages/types`);
  - the editor's field-reference panel;
  - the sample data used for previews;
  - a generated Markdown reference (`Docs/Specs/contracts/overlays.md`, produced by `npm run overlays:fields-doc`).
- **Changes are additive** within a schema version.
- **Missing values** are `null`, never `0` or `""`. Templates use `{{ x | default('—') }}`.

### 5.1 `DriverView` (reused in `player`, `camera.driver`, `standings[]` and `battles[]`)

| Field                         | Type               | Source                                                      |
| ----------------------------- | ------------------ | ----------------------------------------------------------- |
| `carIdx`                      | number             | session event                                               |
| `name`                        | string             | `UserName`                                                  |
| `abbrevName`                  | string \| null     | `AbbrevName` **(new upstream)**                             |
| `carNumber`                   | string             | `CarNumber` (leading zeros kept)                            |
| `carName`                     | string             | `CarScreenNameShort`                                        |
| `className`                   | string \| null     | `CarClassShortName`                                         |
| `teamName`                    | string \| null     | `TeamName`                                                  |
| `iRating`                     | number \| null     | `IRating` **(new upstream)**                                |
| `license`                     | string \| null     | `LicString`, e.g. `"A 3.41"` **(new upstream)**             |
| `safetyRating`                | number \| null     | `LicSubLevel / 100`, e.g. `3.41` **(new upstream)**         |
| `position` / `classPosition`  | number \| null     | `CarIdxPosition` / `CarIdxClassPosition` (`null` when 0)    |
| `lapsCompleted`               | number \| null     | `CarIdxLapCompleted`                                        |
| `lastLapTime` / `bestLapTime` | number \| null (s) | `CarIdxLastLapTime` / `CarIdxBestLapTime` (`null` when ≤ 0) |
| `gapToLeader`                 | number \| null (s) | `CarIdxF2Time`                                              |
| `interval`                    | number \| null (s) | Gap to the car one position ahead (derived)                 |
| `onPitRoad`                   | boolean            | `CarIdxOnPitRoad`                                           |
| `pitStops`                    | number             | Pit-road entries this session (derived)                     |
| `isPlayer` / `isOnCamera`     | boolean            | `player_car_idx` / `CamCarIdx`                              |

### 5.2 Top-level groups

| Path                    | Type                                                       | Notes                                                                                      |
| ----------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `meta.schemaVersion`    | number                                                     | `1`                                                                                        |
| `meta.dataVersion`      | number                                                     | Increments on every published change; the poll cursor                                      |
| `meta.generatedAt`      | number (ms)                                                | Hub clock                                                                                  |
| `meta.sessionActive`    | boolean                                                    |                                                                                            |
| `meta.stale`            | boolean                                                    | Live data older than 2 s                                                                   |
| `meta.ageMs`            | number \| null                                             | Age of the latest live frame                                                               |
| `session.trackName`     | string \| null                                             | `TrackDisplayName` **(new upstream)**, falling back to `TrackName`                         |
| `session.trackConfig`   | string \| null                                             | `TrackConfigName` **(new upstream)**                                                       |
| `session.sessionType`   | string \| null                                             | e.g. `"Race"`                                                                              |
| `session.lapsRemaining` | number \| null                                             | `null` for timed or unlimited sessions                                                     |
| `session.timeRemaining` | number \| null (s)                                         |                                                                                            |
| `session.fieldSize`     | number                                                     | Racing cars (pace car and spectators excluded)                                             |
| `player`                | DriverView \| null                                         | The driver running the Tauri client                                                        |
| `camera.driver`         | DriverView \| null                                         | The car the iRacing camera is on                                                           |
| `camera.groupName`      | string \| null                                             | e.g. `"TV1"` (from `CameraInfo`)                                                           |
| `standings`             | DriverView[]                                               | Ordered by position. Cars without a position come last.                                    |
| `battles`               | `{ ahead: DriverView, behind: DriverView, gap: number }[]` | From the gap model (`battle` / `closing`)                                                  |
| `telemetry`             | object \| null                                             | Player car only: `speedKph`, `speedMph`, `gear` (number), `rpm`, `throttlePct`, `brakePct` |
| `laps`                  | object \| null                                             | Player: `last`, `best`, `average`, `trendPerLap` (from `StrategySnapshot.lapStats`)        |
| `fuel`                  | object \| null                                             | Player: `level`, `pct`, `perLap`, `lapsOfFuel`                                             |

iRacing only exposes full telemetry for the player's car, so `telemetry`, `laps` and `fuel` describe the player.

### 5.3 Template filters (server and browser)

Display helpers. They are not enum translators. The same implementation is registered in both environments.

| Filter          | Example                                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `laptime`       | `92.345 → "1:32.345"`                                                                                                   |
| `duration`      | `3725 → "1:02:05"`, `125 → "2:05"`                                                                                      |
| `hms`           | `3725 → "01:02:05"`, `59.9 → "00:00:59"`; hours always shown, past 99 rather than wrapping; negative or missing → `"—"` |
| `gap(digits=1)` | `1.234 → "+1.2"`, `null → "—"`                                                                                          |
| `fixed(digits)` | `3.4123 → "3.41"`                                                                                                       |
| `ordinal`       | `1 → "1st"`                                                                                                             |
| `pos`           | `1 → "P1"`                                                                                                              |
| `initials`      | `"Jane Driver" → "J. Driver"`. Prefer `abbrevName` when present.                                                        |

Nunjucks built-ins (`default`, `upper`, `round`, `first`, loop slicing…) are available. Autoescape is **on**.

## 6. Serving

All overlay routes are fixed-prefix Hono routes in `src/api.ts` (hono-preact forbids catch-alls) and are **public**, so OBS can load them.

| Route                                                  | Response                                                                                                                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /o/<slug>`                                        | `301` to `/o/<slug>/` so relative URLs (`./style.css`) resolve inside the overlay                                                                           |
| `GET /o/<slug>/`                                       | Rendered `index.njk` (`text/html`) with the current `OverlayContext`. For live overlays the hub injects the runtime (§7) before `</body>`.                  |
| `GET /o/<slug>/<path>`                                 | The raw file, with a `Content-Type` from its extension and an `ETag` (content hash) plus `Cache-Control: no-cache`. `*.njk` files are not served raw (404). |
| `GET /o/<slug>/_template.js`                           | Templates precompiled for the browser runtime (`nunjucks.precompileString`), cached by the overlay's combined file hash                                     |
| `GET /o/<slug>/_version`                               | `{"rev"}`, the overlay's content hash; the runtime reloads the page when it changes                                                                         |
| `GET /o/_runtime.js`, `/o/_filters.js`, `/o/_vendor/*` | The runtime, the shared filters, the Nunjucks slim runtime and idiomorph (vendored from `node_modules`)                                                     |
| `GET /o/_data?since=<dataVersion>`                     | `200 {"dataVersion", "data": OverlayContext}`, or `204` when nothing changed since `since`                                                                  |
| `GET /o/_data?source=sample`                           | Sample context. Its `dataVersion` advances on every request, so the preview animates.                                                                       |
| `GET /o/_preview/<id>/…`                               | An editor preview session (§9): unsaved buffers layered over the saved files, rendered and served like `/o/<slug>/…`                                        |

Rules:

- **Reserved names.** System routes start with `_` (`_data`, `_runtime.js`, `_filters.js`, `_vendor`, `_preview`, `_template.js`). Slugs and file paths cannot start with `_`, so they never collide.
- **Errors and limits.** A render error in a served overlay returns `500` with a minimal page, and the error is logged. Unknown slug or path: `404`.
- **Never on the live path.** Serving never reads PostgreSQL per request. The overlay store (§8) caches every overlay's metadata and files in memory, loads them at startup and updates the cache on write. The data endpoint reads only in-memory state.
- **Headers.** Overlay responses send a CSP (§10) and `Access-Control-Allow-Origin: *`. The data is read-only and LAN-public, and the sandboxed preview frame has an opaque origin.

## 7. Live updates (runtime)

A live overlay page is server-rendered on first load, so it is correct even before any script runs. The hub injects the following into it:

```html
<script type="application/json" id="iengineer-data">
  {…initial context…}
</script>
<script src="/o/_vendor/nunjucks-slim.min.js"></script>
<script src="/o/<slug>/_template.js"></script>
<script
  type="module"
  src="/o/_runtime.js?base=/o/<slug>/&poll=1000&data=/o/_data&rev=<rev>"
></script>
```

The runtime module imports idiomorph and the shared filters itself. The full protocol (polling, reload on `rev` change, `data-iengineer-preserve`, the `iengineer:update` event) is in `Docs/Specs/contracts/overlays.md`.

**What the runtime does:**

1. Builds a browser Nunjucks environment from the precompiled templates and registers the shared filters.
2. Polls `GET /o/_data?since=<dataVersion>` every `pollMs` (overlay setting, default 1000 ms, minimum 250 ms). On `204` it does nothing. On `200` it:
   - re-renders `index.njk`;
   - morphs the new `<body>` into the current one with idiomorph, so elements keep their identity and running CSS animations aren't restarted;
   - fires the update callbacks.
3. **On failure** (hub down, network error) it backs off up to 5 s, keeps the last rendered state and sets `data-iengineer-stale` on `<html>` for templates to style.

**JS API for user scripts:** `window.iengineer = { data, on('update', fn), off('update', fn) }`. Overlays that animate values themselves can subscribe and skip template markup for those parts.

**Non-live overlays** (`live = false`) are rendered once with no runtime. OBS refreshes them only when the source reloads.

**Data version:** the hub increments `dataVersion` whenever the pipeline notifier publishes (≤ 5 Hz plus a 1 s heartbeat). Each poll costs a counter comparison, plus one JSON serialization when the data has changed. The serialized context is cached per version.

## 8. Storage

Migration `005_overlays.sql`:

```sql
CREATE TABLE overlays (
  id          BIGSERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name        TEXT NOT NULL,
  width       INTEGER CHECK (width  BETWEEN 1 AND 7680),
  height      INTEGER CHECK (height BETWEEN 1 AND 4320),
  poll_ms     INTEGER NOT NULL DEFAULT 1000 CHECK (poll_ms >= 250),
  live        BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE overlay_files (
  overlay_id    BIGINT NOT NULL REFERENCES overlays(id) ON DELETE CASCADE,
  path          TEXT NOT NULL CHECK (path ~ '^[A-Za-z0-9-][A-Za-z0-9._-]*(/[A-Za-z0-9-][A-Za-z0-9._-]*)*$'),
  content       BYTEA NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  etag          TEXT NOT NULL,          -- sha256 of content
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (overlay_id, path)
);
```

- **Two tables.** Overlay settings live once per overlay; each file is one row with its blob.
- **Saves overwrite, without history.** To stop two editor tabs silently clobbering each other, a save sends the file's last-seen `etag`. A mismatch is refused (`409`) and the editor offers to reload or force. This is a lost-update guard, not versioning.
- **Limits:**
  - 1 MB per text file;
  - 5 MB per binary file;
  - 25 MB and 200 files per overlay;
  - 100 overlays.
- **Allowed types:** limited to the types in §4, checked by both extension and content sniffing for images.
- **PostgreSQL outage.** Already-loaded overlays keep serving from the in-memory cache. The editor shows the persistence error and blocks saving.

## 9. Editor UI

hono-preact pages (unauthenticated, §10):

**`/overlays`** (list):

- name, slug, OBS URL with a copy button, size, live flag, last update;
- create (name → suggested slug, starts from a minimal `index.njk`);
- duplicate;
- delete (with confirmation).

**`/overlays/<slug>`** (editor), laid out as three panes plus a drawer:

1. **Files:** list, add (new text file or upload), rename, delete. Dirty markers per file.
2. **Editor:** CodeMirror 6.
   - Modes: HTML + Jinja2 (via `@codemirror/legacy-modes`) for `*.njk`, CSS and JavaScript; SVG edits as text.
   - Save with ⌘/Ctrl-S or the Save button.
   - Autocomplete inside `{{ … }}` / `{% … %}` from the field catalogue.
   - Binary files show a preview and metadata only.
3. **Preview:** an iframe at the overlay size, scaled to fit.
   - **Unsaved edits are previewed.** The editor sends its buffers (debounced 300 ms) to the editor's `preview` action. The action stores them in an in-memory preview session (10-minute TTL) and returns an id. The iframe loads `/o/_preview/<id>/`, which serves the preview session's buffers, falling back to the saved files, so relative URLs work exactly as in production.
   - The iframe is `sandbox="allow-scripts"`, **without** `allow-same-origin`, so preview code cannot call hub actions or read editor state.
   - **Controls:**
     - data source: **Live** (the session) or **Sample**;
     - background: transparent checkerboard, dark, light or chroma green;
     - size presets: overlay size, 1920×1080, 1280×720.
   - **Errors:** a template error returns an error page that the editor shows above the preview, with file, line and column, and jumps the editor to the error.

**Settings:** name, slug (renaming changes the OBS URL; warn), width/height, poll interval, live on/off.

**Field reference drawer:** generated from the catalogue. It shows each path, type and description, with the **current live value** next to each one. Clicking a field inserts `{{ path }}` at the cursor.

## 10. Security

- **No editor auth.** The editor, upload endpoint and metric definition API are unauthenticated and LAN-only until RBAC lands (`Docs/plans/remove-editor-auth-design.md`). Do not expose the hub beyond a trusted network: overlay writers run template code on it.
- **Overlay pages are users' code.** `sandbox allow-scripts` gives each page an opaque origin, so a script in it cannot use the sign-in of whoever opens it. Served files carry the same directive, since an SVG opened by itself runs scripts. CSP on `/o/*` pages:

  ```
  sandbox allow-scripts;
  default-src 'self';
  script-src 'self' 'unsafe-inline';
  style-src 'self' 'unsafe-inline' https:;
  font-src 'self' https: data:;
  img-src 'self' https: data:;
  connect-src 'self'
  ```

  The extra sources are configurable with `OVERLAY_CSP_EXTRA`. The `https:` style and font sources let overlays use web fonts (e.g. Google Fonts).

- **Nunjucks** renders with autoescape, a plain-data context, and the chart functions (`overlay-charts.md`), which only write an `<img>` tag, as its only added globals.
- **Nunjucks is not a sandbox**, and templates are users' text, so the server adds one (`apps/server/src/entities/overlays/sandbox.ts`). Members are an object's own, plus the built-in methods of strings, numbers and arrays; `constructor`, `prototype` and `__proto__` are never given. A name the compiler would paste into its JavaScript must be a plain identifier, else the template fails with `invalid name`.
- **Rendering on the server is limited.** It runs in a child process with an empty environment (`render-process-host.ts`): 1 s, a 128 MB heap, a 5 MB page, and 50 renders running or waiting (10 of one template). A template past a limit fails like any render error, and the process is replaced. Up to 4 processes render at once (one fewer than the cores, at least 2), and one template renders in one of them at a time, so a slow template holds one process. A separate process, not a thread, because V8 aborts the whole process on one huge allocation (`"x".repeat(2e8).split("")`). The live page's re-renders in the browser are not limited.
- **Upload validation:** paths are validated (no `..`, no leading `/`), and content types come from an allowlist.
- **Known gap, out of scope:** the race-control dashboard and its camera action stay unauthenticated on the LAN. Putting them behind the same guard is a one-line follow-up once this lands.

## 11. Upstream contract change (Tauri, v1.1, additive)

`SessionDriver` gains:

- `abbrev_name`
- `irating`
- `license_string`
- `license_sub_level`

`SessionEventPayload` gains:

- `track_display_name`
- `track_config_name`

All come from the session YAML (`DriverInfo.Drivers[]` and `WeekendInfo`). They are optional on the wire, so v1 clients and the hub keep working. Update `Docs/Specs/contracts/redis-streams.md`, regenerate the ts-rs types, and extend `scripts/simulate-session.mjs` with them.

## 12. Acceptance criteria

1. **`driver-tag` works end to end:**
   - it is created in the editor from today's `driver-tag.html`;
   - it is bound to `player.name`, `player.iRating` and `player.safetyRating`;
   - as a browser source at `/o/driver-tag/`, it shows those values from a simulated session and updates without a reload when the simulator changes drivers.
2. **Live preview:** editing a CSS rule or template line updates the preview within ~1 s without saving. Saving makes the change visible in OBS on its next poll, with no source refresh for template changes.
3. **Sample data:** with no session running, the preview's **Sample** source renders every catalogue field.
4. **Missing data:** missing values render as `null`, so `default` works, and `meta.stale` turns true within 2 s of telemetry stopping.
5. **Reachability:** `/o/*` and the `/overlays` pages are reachable without credentials.
6. **Catalogue consistency:** builder output, sample data, the TS type and the generated field doc agree, checked by a test.
7. **PostgreSQL outage:** stopping PostgreSQL does not affect serving already-loaded overlays or their data feed.
8. **Gates pass:** workspace build, typecheck and lint; unit and integration tests; the Rust tests and Windows check; and the generated-types drift check.

## 13. Open questions

- Whether user JS should also get a raw-telemetry subscription (higher rate than the 1 s default). For now `pollMs` down to 250 ms covers it.
- Enum translation (flags, phase, tyre compound, license class colours) is the natural v2, likely as filters such as `{{ session.flags | flagName }}` backed by translation tables.
