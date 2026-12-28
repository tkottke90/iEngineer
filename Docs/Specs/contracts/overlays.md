# Contract: Stream Overlay Data

**Status:** Current (2026-12).
**Producer:** the server (`apps/server/src/handlers/overlays.ts`, `handlers/overlay-editor.ts`, `handlers/overlay-upload.ts`, `apps/server/src/entities/overlays/`).
**Consumers:** overlay templates (Nunjucks) and the overlay runtime in OBS browser sources; the web app's overlay and style editors (`apps/frontend/src/routes/stream-control/`).
**Source of truth:** `packages/types/src/overlay-fields.ts` (catalogue) and `overlay-context.ts` (shape). The field reference below is generated from the catalogue by `npm run overlays:fields-doc`; CI fails if it is stale.
**Design:** `Docs/Specs/overlays.md`, `Docs/Specs/server-overlays-serving.md`, `Docs/Specs/server-overlays-editor.md`, `Docs/Specs/server-overlays-metrics.md`, `Docs/Specs/overlay-public-urls.md`.

## URLs

Every overlay route sits under the fixed `/o/` prefix and is public: OBS loads it without credentials, and the key in the URL is what lets it in. Names starting with `_` are system routes. Slugs and file paths cannot start with `_`, so the two never collide.

An overlay is served only at its keyed URL, `/o/<public id>/<slug>/<key>/`:

- `<public id>` is the owner's: the first 16 hex characters of SHA-256 of their OIDC `sub`.
- `<slug>` is unique per owner.
- `<key>` is one user's key to that overlay: 22 base64url characters, made on their first Copy URL and kept until they reset it. The owner and each viewer have their own key.

| Route | Response |
| --- | --- |
| `GET /o/<public id>/<slug>/<key>` | `301` to the trailing-slash URL (query string kept), so relative URLs resolve inside the overlay. |
| `GET /o/<public id>/<slug>/<key>/` | `index.njk` rendered with the current context. Live overlays get the runtime injected (below). `?source=sample` renders and polls sample data. |
| `GET …/<key>/<path>` | A stored file, with `Content-Type` from its extension, `ETag` and `Cache-Control: no-cache`; `304` on a matching `If-None-Match`. `.njk` files are never served raw. |
| `GET …/<key>/_template.js` | The overlay's templates, precompiled; it assigns `window.nunjucksPrecompiled`. |
| `GET …/<key>/_version` | `{"rev": "<hash>"}`. `rev` changes when any file, `live` or `pollMs` changes, when a style is attached or detached, and when any file of the attached style changes. |
| `GET …/<key>/_data` | The data feed (below). |
| `GET …/<key>/_style/<path>` | A file of the attached style, served like overlay files (`Content-Type`, `ETag`, `304`). Relative `url()`s in a style's CSS resolve here. |
| `GET /o/_runtime.js`, `/o/_filters.js` | The runtime module and the shared filters (the same file the server registers). |
| `GET /o/_vendor/nunjucks-slim.min.js`, `/o/_vendor/idiomorph.js` | Vendored libraries. |
| `GET /o/_preview/<id>/…` | Editor previews: unsaved buffers layered over the saved files, with the same `/`, `_template.js`, `_data`, `_style/<path>` and `<path>` routes as a keyed URL. A session expires 10 minutes after its last update. |

The runtime, filters and vendored libraries are code, not data. A preview's random id, made by a signed-in editor, is its capability.

**Whose session.** Several sessions can be live at once (`Docs/Specs/concurrent-sessions.md`). A keyed URL shows the live session of its **key holder** (the owner for the owner's key, a viewer for theirs): the oldest live session they are bound to, from their car (their car's data when it has analysis, that is a client in the session; field data otherwise, `Docs/Specs/per-car-analysis.md` §3). A preview shows the session of the user who opened it. With no live session for that user, pages and `_data` serve sample data, as `?source=sample` does. The user's view is cached for 1 s, so a polling OBS source costs Redis little.

**The check.** Every keyed request is checked in memory:

1. Find the overlay at the path.
2. Find the key.
3. Confirm the key belongs to that overlay.
4. Confirm the key's user still has access: the owner, a viewer by user, or a viewer through their groups.

Groups come from a snapshot written when the user signs in and refreshed by each request they make, because OBS carries no token. Every failure is the same `404` page, "Overlay not found", whichever step failed, and it never echoes the key. Any other URL under `/o/` that no route matches gets the same page.

**What revokes a URL:**

- Unsharing: the viewer's URL stops at once.
- Reset URL: the caller's old URL stops.
- Deleting the overlay.
- Leaving an OIDC group: takes effect at the user's next sign-in or request.

**Headers.** Every `/o/` response carries `Access-Control-Allow-Origin: *`. Rendered pages and error pages carry the overlay CSP and `Referrer-Policy: no-referrer`, so external resources a template loads never receive the key. Served files (and the editor's `raw/` route) carry `Content-Security-Policy: sandbox allow-scripts`; the feed and the runtime scripts carry neither. The CSP sandboxes the page (`sandbox allow-scripts`): it has an opaque origin, so its scripts have no cookies, `localStorage`, `sessionStorage` or IndexedDB, cannot open windows or submit forms, and cannot use the sign-in of whoever opens it. It allows `'self'` plus inline scripts and styles, `https:` styles, fonts and images, and `data:` fonts and images. The `overlays.cspExtra` config value appends sources (`"connect-src https://api.example.com; img-src https://cdn.example.com"`).

**Errors.**

- A bad owner, slug or key, or a URL no route matches: `404` "Overlay not found" page.
- A missing file, or an unknown or expired preview: plain-text `404`.
- A template error: `500` with an error page and an `X-Overlay-Error` header holding URL-encoded JSON `{file, line, column, message}`.
- Before the overlays have loaded: keyed URLs answer `503` "Overlays are loading".

Each error page is a small card in the app's panel style, on a transparent page, so in OBS only the card shows over the stream. A template error's card has a red edge.

**Startup and storage.** Serving reads only memory: overlays are loaded into memory at startup and updated on every write, and the data feed reads in-memory race state. Overlays load on a pool of their own (two connections, 3 s timeouts), retrying with backoff while PostgreSQL is down; the runtime, filters and vendored libraries are served from the start. Once loaded, a PostgreSQL outage leaves every `/o/` route working. On first run with no overlays, `driver-tag` is seeded, with `wsu.style.css` when the server's `public/assets/` holds it.

## Charts

Design: `Docs/Specs/overlay-charts.md`. Templates call `compare_chart(metric, who, width?, height?, title?)`, `stint_chart(metric, legend?, width?, height?, title?)` or `line_chart(metric, who?, last?, legend?, width?, height?, title?)` (`Docs/Specs/overlay-line-chart.md`). All exist on the server and in the live runtime, and only write `<img class="ie-chart" src="_chart/<compare|stint|line>.svg?…">`. The server draws the SVG.

`GET <base>_chart/<compare|stint|line>.svg?metric=&who=&last=&legend=&w=&h=&title=&source=&t=` behind the same key (or preview id) check as the page:

- `200` `image/svg+xml`, whatever the data: a problem (no live session, no such car, no laps, unknown or unsuitable metric, database down) is a placeholder drawing that says so.
- `404` for a bad key, expired preview or unknown kind.
- `Cache-Control: private, max-age=86400`. `t` is a token of one page load, so a live update shows the same drawing and a reload reads again.
- `source=sample` (set by a page loaded with it) draws sample data. Without it a chart never shows sample data.
- `metric` is a built-in or one of the overlay owner's: a lap time value for `compare`, a lap time series by stint for `stint`, any series for `line`. Lap times are chosen by one rule for every car.
- `legend` (`stint` and `line`): `above` (default), `below`, `left` or `right`.
- `line`: one to four entries in `who` (default `player`), the newest `last` laps or stints (2 to 60, default 20), a gap wherever a number is missing.

This is the one `/o/` route that reads PostgreSQL per request, on the overlay metrics pool.

## Data feed

`GET <base>_data?since=<dataVersion>`, where `<base>` is the keyed URL (or the preview's):

- `200` with `{"dataVersion": n, "data": OverlayContext}`;
- `204` when the data hasn't changed since `since`;
- `?source=sample` returns deterministic sample data that changes every second.

The response is read-only, CORS-open and `Cache-Control: no-store`.

`dataVersion` advances at most 5 times a second for live telemetry, at once for laps, pit stops, camera and connection changes, plus a 1 s heartbeat (so `meta.ageMs` and `meta.stale` stay current).

`data.metrics` carries the built-ins and the overlay **owner's** saved metrics (`metrics-api.md`, `Docs/Specs/metric-builder.md` §5), evaluated on the data the overlay already shows: the key holder's live session and car (or the previewing user's). `player` is that holder's car, and car data follows the holder's access (`Docs/Specs/session-bindings.md`). A viewer with their own URL for a shared overlay sees their session with the owner's definitions. A saved, edited, renamed or deleted metric reaches the owner's open overlays at once.

- A background evaluator fills it, on a pool of its own (two connections, 3 s timeouts), apart from the `/api/v1/metrics` routes: one snapshot per view, key holder and overlay owner. One nobody has read for 10 minutes stops, and the next read starts it again.
- It rebuilds after laps, pit stops and session changes (at most every 5 s), within about 1 s of a camera cut, and every 10 s. `/o/*` only reads its snapshot.
- With no session the feed is sample data, with a sample value for each of the owner's metrics and the built-ins. With the database down the last values stay, marked `stale`. An edited metric is `pending` until its next evaluation. Before the first rebuild `data.metrics` is `{}`. No data is `null`, never 0.
- `meta.schemaVersion` is 2.

## Live overlay runtime

A live overlay (`live = true`) is rendered on the server first, so its first paint is correct before any script runs. The server inserts these tags before `</body>`:

```html
<script type="application/json" id="iengineer-data">{…OverlayContext…}</script>
<script src="/o/_vendor/nunjucks-slim.min.js"></script>
<script src="<base>_template.js"></script>
<script type="module" src="/o/_runtime.js?base=<base>&poll=<pollMs>&data=<base>_data&rev=<rev>"></script>
```

`<base>` is the page's keyed URL (or preview URL). With `?source=sample` the `data` URL carries it too.

Non-live overlays get none of these. They render once, and OBS refreshes them only when the source reloads.

**Polling protocol:**

1. The runtime reads the initial context from `#iengineer-data` and takes `meta.dataVersion` as its `since`.
2. Every `poll` ms (minimum 250) it requests `GET <data>?since=<version>`.
   - `204`: nothing to do.
   - `200`: store the new version, re-render `index.njk` in the browser and morph the new `<body>` into the page (idiomorph, `innerHTML` style). Elements keep their identity, so CSS animations and transitions carry on.
   - An error or other status: set `data-iengineer-stale` on `<html>` and back off, doubling up to 5 s. The last rendered state stays on screen.
3. After each morph, `data-iengineer-stale` follows `meta.stale` (no fresh telemetry for 2 s).
4. Every 5 s it requests `<base>_version`. When `rev` differs from the page's, it reloads the page so saved files take effect.

**Page script API:**

- `addEventListener('iengineer:update', (e) => e.detail)`: fired on `window` after every morph; `detail` is the `OverlayContext`. This works regardless of script load order.
- `window.iengineer.data`: the latest context.
- `window.iengineer.on('update', fn)` / `.off('update', fn)`. `on` calls `fn` at once when data is already present.

**Attributes:**

- `data-iengineer-preserve="class style"` on an element: updates leave the listed attributes alone, so page scripts can own them (e.g. a rotating `.active` class).
- `data-iengineer-stale` on `<html>`: present while the data is stale or the server is unreachable. Style it with `[data-iengineer-stale] .tag { opacity: .5 }`.

The runtime keeps its own `<script>` tags across morphs.

## Shared styles

An overlay can have one shared style attached (design: `Docs/Specs/overlay-styles.md`). A style holds CSS and the assets it references (`css`, `svg`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `woff2`); `style.css` is its entry stylesheet.

The server injects the entry stylesheet into every rendered page of an overlay with a style, live or not:

```html
<link rel="stylesheet" href="<base>_style/style.css?v=<style rev>" data-iengineer-style>
```

It goes right after the opening `<head>` tag, else after `<html>`, else after the doctype, else at the start of the document. The overlay's own stylesheets come later, so they override the style. The runtime morphs `<body>` only, so the link persists across updates. Saving a style changes `rev` for every overlay using it, and live overlays reload.

## Editor API

These routes need a signed-in user: without one they answer `401 { "message": "Sign in required" }`, and with authentication unconfigured every request gets that answer.

Overlays and styles are named by path, `<owner public id>/<slug>` (`Docs/Specs/overlay-public-urls.md`): every route below that names one takes `/:owner/:slug`, as `/api/v1/overlays/0123456789abcdef/driver-tag`. Create and duplicate check the slug among the caller's own items (`409 exists`). Metas and list items carry `path`, and `owner` carries `publicId`.

Each overlay and style has one owner and may be shared with users and OIDC groups as viewers (`Docs/Specs/overlay-ownership.md`). The caller's role comes from their user id and their token's current `groups`:

- **Viewer** (the owner too): `GET /:owner/:slug`, `GET …/files`, `GET …/raw/<path>`, `POST …/preview`, `POST …/duplicate` (the copy belongs to the caller, with no viewers), `PUT …/url` and `POST …/url/reset` (the caller's own URL).
- **Owner only**: `PATCH /:owner/:slug`, `DELETE /:owner/:slug`, the file `PUT`, `PATCH`, `DELETE` and upload, `PUT …/viewers`, `GET …/backups`, `POST …/restore`. A viewer gets `403 forbidden`; an upload is refused before it is parsed.
- **No access**: `404 not_found`, the same answer as an unknown path. `GET /` lists only what the caller owns or views.
- Every meta (`OverlayMeta`, `StyleMeta`) and list item carries `owner: { id, displayName } | null` and the caller's `access: 'owner' | 'viewer'`; the owner's meta also carries `viewers: { users: [{ id, displayName }], groups }`.
- Attaching a style (`PATCH { stylePath }`) needs viewer access to it (else `400 invalid`, as for a missing style); keeping the attached one does not. The overlay editor's `styles` are the styles the caller can view, plus the attached one (`access: null` when the caller cannot view it). A style's `overlays` (preview targets) and a list item's `usedBy` hold only overlays the caller can see; a refused style delete names those and counts the rest.
- Unowned overlays and styles (those from before ownership, or whose owner was deleted) are claimed by the next user to sign in through OIDC.

`/api/v1/overlays`:

| Route | Body | Answer |
| --- | --- | --- |
| `GET /` |  | `200 { overlays: OverlayListItem[] }` |
| `POST /` | `{ slug, name, width?, height? }` | `201 OverlayMeta`, with the starter `index.njk` and `style.css` |
| `GET /_data?overlay=<owner>/<slug>` |  | the data feed (as `/o/<…>/<key>/_data`) of the caller's live session, else sample data, for the editor's Fields, Metrics and preview panels, with the named overlay owner's metrics (the built-ins only without `overlay`; `404` for an overlay the caller may not see) |
| `GET /:owner/:slug` |  | `200 { meta, files: EditorFile[], styles: [{ path, name, owner, access }] }` |
| `GET /:owner/:slug/metrics` |  | `200 { metrics: [{ name, slug, shape, playerOnly }] }`: the owner's own saved metrics (not the built-ins), for the editor's Fields → Metrics; viewers read them too |
| `PATCH /:owner/:slug` | `{ slug?, name?, width?, height?, pollMs?, live?, stylePath? }` | `200 OverlayMeta` (a new slug moves its path) |
| `DELETE /:owner/:slug` |  | `204` |
| `POST /:owner/:slug/duplicate` | `{ newSlug, newName }` | `201 OverlayMeta` |
| `GET /:owner/:slug/files` |  | `200 EditorFile[]`, the entry file first |
| `PUT /:owner/:slug/files/<path>` | `{ content, expectedEtag: string \| null, force? }` | `200 EditorFile` |
| `PATCH /:owner/:slug/files/<path>` | `{ to }` | `200 EditorFile[]` |
| `DELETE /:owner/:slug/files/<path>` |  | `200 EditorFile[]` |
| `POST /:owner/:slug/files` | multipart: `file` (repeatable), optional `dir` | `200 { saved: [{ path, size, etag }] }` |
| `POST /:owner/:slug/preview` | `{ buffers: { <path>: <text> }, previewId? }` | `200 { id, url, error }` |
| `PUT /:owner/:slug/url` |  | `200 { path: "/o/<public id>/<slug>/<key>/", url }`, the caller's own URL; makes their key on the first call. `url` is the full URL at `api.publicUrl`, or `null` when that is unset (the browser then uses its own address) |
| `POST /:owner/:slug/url/reset` |  | the same, with a new key: the caller's old URL stops working |
| `GET /:owner/:slug/raw/<path>` |  | the saved file's bytes and content type (never a template), for the editor's own views |
| `PUT /:owner/:slug/viewers` | `{ userIds: number[], groups: string[] }` | `200 OverlayMeta` with `viewers`; replaces the set. `400 invalid` for an unknown user, the owner's own id, or an added group the owner is not in (a group already shared may stay) |

`GET /:owner/:slug/backups` answers `{ changes: [{ path, created, at }] }`, the files an agent changed (`mcp.md`). `POST /:owner/:slug/restore` takes `{ path? }` (one file, else all), puts back the version a person last saved, removes a file the agent created, and answers `{ restored: string[], files, changes }`; `404 not_found` when the named file has nothing to restore.

`/api/v1/styles` has the same routes for styles (without `/url`, `/_data` and `/metrics`): `GET /` answers `{ styles: StyleListItem[] }`, `POST /` takes `{ slug, name }`, `GET /:owner/:slug` answers `{ meta, files, overlays: PreviewTarget[] }` (overlays using the style first, each with its `path`), `PATCH /:owner/:slug` takes `{ slug?, name? }`, `GET …/raw/<path>` serves a saved file, and `POST /:owner/:slug/preview` takes `{ overlay: <overlay path>, buffers, previewId? }` and renders the style's unsaved buffers on that overlay. Style files are CSS and assets only, and a style in use cannot be deleted (`409 in_use`).

- **Saves.** `expectedEtag` is the last etag the editor saw; a mismatch is `409 conflict`. `null` means the file must not exist yet. `force: true` skips the check. Uploads overwrite without a check.
- **Uploads.** At most 5 MB a file (1 MB for text), 200 files, and 26 MB a request (refused before parsing). File names are UTF-8. A file's path is `<dir>/<name>`, with slashes trimmed from `dir`. When a save fails partway, the error's `details.saved` lists the files already saved.
- **Previews.** A preview stores the unsaved buffers in memory (10 minutes after the last update, 50 sessions at most) and renders once with sample data to find template errors. `url` is `/o/_preview/<id>/`, and `error` is `{ file, line, column, message }` or `null`: a template error still answers 200. Passing the last `previewId` back for the same overlay keeps the id.
- **App settings.** `GET /api/v1/app` (signed in) answers `{ publicUrl: string | null }`: the configured `api.publicUrl` (an http(s) origin), which the app shows in the masked OBS URL (`Docs/Specs/overlay-public-url-origin.md`).
- **Users.** `GET /api/v1/users` (signed in) answers `{ users: [{ id, displayName }] }`, everyone who has signed in, by name: who an item can be shared with.
- **Errors.** `{ message, details: { code } }`, with the status from the code: `invalid` 400, `forbidden` 403, `not_found` 404, `exists`, `conflict` and `in_use` 409, `limit` 413, `unavailable` 503 (storage not loaded yet). A body of the wrong type is `400 invalid` naming the field.
- **Body size.** JSON bodies on these routes may be up to 10 MB.

## What a template may reach

A template reads the data it is given: an object's own keys, and the methods of strings, numbers and arrays. Inherited members (`constructor`, `__proto__`, `toString` on an object) are empty. Variable, macro, import and test names must be plain identifiers (`invalid name`). On the server a render has 1 s, a 128 MB heap and a 5 MB page; past that it is a render error.

## Template filters

`apps/server/src/entities/overlays/browser/filters.js` is one ESM module registered on the server and served to the browser as `/o/_filters.js`, so both render the same. Display helpers only (no enum translation). Missing or invalid input renders as `—`.

| Filter | Example |
| --- | --- |
| `laptime` | `92.345` → `1:32.345` |
| `duration` | `3725` → `1:02:05`, `125` → `2:05` |
| `hms` | `3725` → `01:02:05` |
| `gap(digits=1)` | `1.234` → `+1.2`, `null` → `—` |
| `fixed(digits=2)` | `3.4123` → `3.41` |
| `ordinal` | `1` → `1st` |
| `pos` | `1` → `P1` |
| `initials` | `"Jane Driver"` → `J. Driver` |

Nunjucks built-ins (`default`, `upper`, `round`, `first`, …) are available. Autoescape is on.

## Field reference

<!-- fields:start (generated by scripts/gen-overlay-fields-doc.mjs; do not edit) -->

Schema version **2**. Missing values are `null`; use `{{ x | default("—") }}`.

### Top level

| Path | Type | Nullable | Description | Example |
| --- | --- | --- | --- | --- |
| `meta` | object | no | About this data snapshot |  |
| `meta.schemaVersion` | number | no | Field catalogue version | `2` |
| `meta.dataVersion` | number | no | Increments whenever the data changes | `1042` |
| `meta.generatedAt` | number | no | Server time the snapshot was built (Unix ms) | `1733400000123` |
| `meta.sessionActive` | boolean | no | An iRacing session is active | `true` |
| `meta.stale` | boolean | no | Live telemetry is older than 2 s (or missing) | `false` |
| `meta.ageMs` | number | yes | Age of the latest live telemetry in ms | `16` |
| `session` | object | no | Session context |  |
| `session.trackName` | string | yes | Track name | `"Sebring International Raceway"` |
| `session.trackConfig` | string | yes | Track layout | `"International"` |
| `session.sessionType` | string | yes | Session type as iRacing reports it | `"Race"` |
| `session.lapsRemaining` | number | yes | Laps remaining (null for timed sessions) | `12` |
| `session.timeRemaining` | number | yes | Seconds remaining (null when unlimited) | `1830` |
| `session.fieldSize` | number | no | Number of racing cars | `24` |
| `player` | DriverView | yes | The driver running the iEngineer client |  |
| `camera` | object | no | What the iRacing camera shows |  |
| `camera.driver` | DriverView | yes | The car the camera is on |  |
| `camera.groupName` | string | yes | Camera group name | `"TV1"` |
| `standings` | array | no | All racing cars ordered by position (cars without one last) |  |
| `battles` | array | no | Cars racing closely (from the gap model) |  |
| `battles[].ahead` | DriverView | no | The car in front |  |
| `battles[].behind` | DriverView | no | The car behind |  |
| `battles[].gap` | number | yes | Seconds between the two cars | `0.6` |
| `telemetry` | object | yes | Player car telemetry |  |
| `telemetry.speedKph` | number | yes | Speed in km/h | `212.4` |
| `telemetry.speedMph` | number | yes | Speed in mph | `132` |
| `telemetry.gear` | number | yes | Gear (-1 reverse, 0 neutral) | `5` |
| `telemetry.rpm` | number | yes | Engine RPM | `7850` |
| `telemetry.throttlePct` | number | yes | Throttle 0–100 | `100` |
| `telemetry.brakePct` | number | yes | Brake 0–100 | `0` |
| `laps` | object | yes | Player lap times (green-flag laps) |  |
| `laps.last` | number | yes | Last lap time in seconds | `92.345` |
| `laps.best` | number | yes | Best lap time in seconds | `91.876` |
| `laps.average` | number | yes | Average lap time in seconds | `92.11` |
| `laps.trendPerLap` | number | yes | Seconds per lap trend (negative = getting faster) | `-0.05` |
| `fuel` | object | yes | Player fuel |  |
| `fuel.level` | number | yes | Fuel in litres | `31.6` |
| `fuel.pct` | number | yes | Fuel as percent of tank | `70.2` |
| `fuel.perLap` | number | yes | Average litres per lap | `2.2` |
| `fuel.lapsOfFuel` | number | yes | Laps the current fuel lasts | `14.4` |
| `metrics` | object | no | Metrics offered to overlays: metrics.<slug>.<alias> (empty when none) |  |

### DriverView

Used by `player`, `camera.driver`, `standings[]`, `battles[].ahead`, `battles[].behind`. For example, `player.iRating` or `standings[0].name` (in templates: `{% for d in standings %}{{ d.name }}{% endfor %}`).

| Path | Type | Nullable | Description | Example |
| --- | --- | --- | --- | --- |
| `carIdx` | number | no | iRacing car index | `3` |
| `name` | string | no | Driver name | `"Jane Driver"` |
| `abbrevName` | string | yes | Abbreviated name as iRacing shows it | `"Driver, J"` |
| `carNumber` | string | no | Car number; leading zeros are kept | `"007"` |
| `carName` | string | no | Car model (short screen name) | `"Porsche 911 GT3 R"` |
| `className` | string | yes | Car class short name | `"GT3"` |
| `teamName` | string | yes | Team name | `"Wrong Side Up"` |
| `iRating` | number | yes | iRating | `2350` |
| `license` | string | yes | License and safety rating as iRacing displays it | `"A 3.41"` |
| `safetyRating` | number | yes | Safety rating as a number | `3.41` |
| `position` | number | yes | Overall position | `2` |
| `classPosition` | number | yes | Position in class | `1` |
| `lapsCompleted` | number | yes | Laps completed | `14` |
| `lastLapTime` | number | yes | Last lap time in seconds | `92.345` |
| `bestLapTime` | number | yes | Best lap time in seconds | `91.876` |
| `gapToLeader` | number | yes | Seconds behind the leader (0 for the leader) | `4.2` |
| `interval` | number | yes | Seconds behind the car one position ahead | `1.3` |
| `onPitRoad` | boolean | no | Currently on pit road | `false` |
| `pitStops` | number | no | Pit-road entries this session | `1` |
| `isPlayer` | boolean | no | This is the player’s car | `true` |
| `isOnCamera` | boolean | no | The iRacing camera is on this car | `false` |

### Metrics

The built-in metrics and the overlay owner's own metrics appear at `metrics.<slug>.<alias>`. The slugs come from the metric definitions, so they are not listed above. Car aliases: `player`, `camera`, `ahead`, `behind`, `leader`, `classLeader`. Driver aliases: `current`, `cameraDriver`. `session` is the whole session (no car or driver). `teammates` is a list of `{ driver: { id, name }, ... }`.

A value metric is `{ status, value, display, unit, samples, partial }`; a series metric is `{ status, points: [{ x, y, driverId? }], partial }`. `status` is `ok`, `no_data`, `pending` or `stale`. `no_data` has a null value (never 0). Guard before comparing: `{% if metrics.avg_lap.player.value and metrics.avg_lap.ahead.value %}{{ metrics.avg_lap.player.value - metrics.avg_lap.ahead.value }}{% endif %}`.

<!-- fields:end -->
