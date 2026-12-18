# Contract: Stream Overlay Data

**Status:** Current (overlays v1).
**Producer:** hub (`apps/hub-server/src/overlays/`).
**Consumers:** overlay templates (Nunjucks) and the overlay runtime in OBS browser sources.
**Source of truth:** `packages/types/src/overlay-fields.ts` (catalogue) and `overlay-context.ts` (shape). The field reference below is generated from the catalogue by `npm run overlays:fields-doc`; CI fails if it is stale.
**Design:** `Docs/Specs/overlays.md`.

## URLs

Every overlay route sits under the fixed `/o/` prefix and is public: OBS loads it without credentials. The editor and its `/api/overlays/*` upload endpoint are unauthenticated too, LAN-only until RBAC lands. Names starting with `_` are system routes. Slugs and file paths cannot start with `_`, so the two never collide.

| Route | Response |
| --- | --- |
| `GET /o/<slug>` | `301` to `/o/<slug>/` (query string kept), so relative URLs resolve inside the overlay. |
| `GET /o/<slug>/` | `index.njk` rendered with the current context. Live overlays get the runtime injected (see below). `?source=sample` renders and polls sample data. |
| `GET /o/<slug>/<path>` | A stored file, with `Content-Type` from its extension, `ETag` and `Cache-Control: no-cache`; `304` on a matching `If-None-Match`. `.njk` files are never served raw. |
| `GET /o/<slug>/_template.js` | The overlay's templates, precompiled; it assigns `window.nunjucksPrecompiled`. |
| `GET /o/<slug>/_version` | `{"rev": "<hash>"}`. `rev` changes when any file, `live` or `pollMs` changes, when a style is attached or detached, and when any file of the attached style changes. |
| `GET /o/_data` | The data feed (below). |
| `GET /o/_runtime.js`, `/o/_filters.js` | The runtime module and the shared filters (the same file the server registers). |
| `GET /o/_vendor/nunjucks-slim.min.js`, `/o/_vendor/idiomorph.js` | Vendored libraries. |
| `GET /o/_styles/<slug>/<path>` | A shared style's file, served like overlay files (`Content-Type`, `ETag`, `304`). Relative `url()`s in a style's CSS resolve here. |
| `GET /o/_preview/<id>/…` | Editor preview sessions: unsaved buffers layered over the saved files, served like `/o/<slug>/…`. Sessions expire after 10 minutes. |
| `GET /o/_preview/<id>/_style/<path>` | The preview's style: unsaved style buffers layered over the saved style files. |

Every `/o/` response carries the overlay CSP and `Access-Control-Allow-Origin: *`. The CSP allows `'self'` plus inline scripts and styles, `https:` styles, fonts and images, and `data:` fonts and images. `OVERLAY_CSP_EXTRA` appends sources (`"connect-src https://api.example.com; img-src https://cdn.example.com"`).

Errors: unknown slug or file → `404`. A template error → `500` with a plain error page and an `X-Overlay-Error` header holding URL-encoded JSON `{file, line, column, message}`.

Serving reads only memory: overlays are cached at startup and on every write, and the data feed reads in-memory race state. A PostgreSQL outage leaves every `/o/` route working.

## Data feed

`GET /o/_data?since=<dataVersion>`:
- `200` with `{"dataVersion": n, "data": OverlayContext}`;
- `204` when the data hasn't changed since `since`;
- `?source=sample` returns deterministic sample data that changes every second.

The response is read-only and CORS-open (`Access-Control-Allow-Origin: *`).

`dataVersion` advances at most 5 times a second, plus a 1 s heartbeat (so `meta.ageMs` and `meta.stale` stay current).

`data.metrics` carries the metrics that are exposed to overlays (see `Docs/Specs/overlay-metrics.md`). It is filled by a background evaluator and read from memory like the rest of the feed, so a database outage leaves the last values in place with `status: "stale"`. It is `{}` when no metric is exposed or there is no session. `meta.schemaVersion` is 2.

## Live overlay runtime

A live overlay (`live = true`) is rendered on the server first, so its first paint is correct before any script runs. The hub inserts these tags before `</body>`:

```html
<script type="application/json" id="iengineer-data">{…OverlayContext…}</script>
<script src="/o/_vendor/nunjucks-slim.min.js"></script>
<script src="/o/<slug>/_template.js"></script>
<script type="module" src="/o/_runtime.js?base=/o/<slug>/&poll=<pollMs>&data=/o/_data&rev=<rev>"></script>
```

Non-live overlays get none of these. They render once, and OBS refreshes them only when the source reloads.

## Shared styles

An overlay can have one shared style attached (design: `Docs/Specs/overlay-styles.md`). A style holds CSS and the assets it references (`css`, `svg`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `woff2`); `style.css` is its entry stylesheet.

The hub injects the entry stylesheet into every rendered page of an overlay with a style, live or not:

```html
<link rel="stylesheet" href="/o/_styles/<style>/style.css?v=<style rev>" data-iengineer-style>
```

It goes right after the opening `<head>` tag, else after `<html>`, else after the doctype, else at the start of the document. The overlay's own stylesheets come later, so they override the style. The runtime morphs `<body>` only, so the link persists across updates. Saving a style changes `rev` for every overlay using it, and live overlays reload.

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
- `data-iengineer-stale` on `<html>`: present while the data is stale or the hub is unreachable. Style it with `[data-iengineer-stale] .tag { opacity: .5 }`.

The runtime keeps its own `<script>` tags across morphs.

## Server (`apps/server`)

`apps/server`, the hub's replacement, delivers overlays in three parts, all in place: serving (design: `Docs/Specs/server-overlays-serving.md`), the editor API with previews (design: `Docs/Specs/server-overlays-editor.md`), and metrics in overlays (design: `Docs/Specs/server-overlays-metrics.md`).

- **What is served.** The same pages, files, data feed, runtime protocol and shared-style injection as the URL table, but only at an overlay's keyed URL (next section). `?source=sample` renders and polls sample data, with a sample value for every exposed metric.
- **Whose session.** Several sessions can be live at once (`Docs/Specs/concurrent-sessions.md`). A keyed URL shows the live session of its **key holder** (the owner for the owner's key, a viewer for theirs): the oldest live session they are bound to, from their car (their car's data when it has analysis, that is a client in the session; field data otherwise, Docs/Specs/per-car-analysis.md §3). A preview shows the session of the user who opened it. With no live session for that user, pages and `_data` serve sample data, as `?source=sample` does; they never answer `503` for want of a session. The user's view is cached for 1 s, so a polling OBS source costs Redis little.
- **Whose metrics** (Docs/Specs/metric-builder.md §5). An overlay reads the built-ins and its **owner's** saved metrics, evaluated on the data it already shows: the URL key holder's live session and car (or the previewing user's). `player` is that holder's car, and car data follows the holder's access (`Docs/Specs/session-bindings.md`). A viewer with their own URL for a shared overlay sees their session with the owner's definitions. A saved, edited, renamed or deleted metric reaches the owner's open overlays at once. `session` reads a metric over the whole session.
- **`data.metrics`.** Filled as on the hub, by a background evaluator on a pool of its own (two connections, 3 s timeouts), apart from the `/api/v1/metrics` routes, one snapshot per view, key holder and overlay owner; one nobody has read for 10 minutes stops, and the next read starts it again. It rebuilds after laps, pit stops and session changes (at most every 5 s), within about 1 s of a camera cut, and every 10 s. `/o/*` only reads its snapshot. With no session the feed is sample data, with a sample value for each exposed metric; with the database down the last values stay, marked stale; an edited metric is `pending` until its next evaluation; before the first rebuild `data.metrics` is `{}`. No data is `null`, never 0.
- **Headers.** Every `/o/` response carries `Access-Control-Allow-Origin: *`. Rendered pages and error pages carry the overlay CSP; files, scripts and the feed do not.
- **CSP sources.** The `overlays.cspExtra` config value (same syntax) replaces `OVERLAY_CSP_EXTRA`.
- **Startup.** Overlays load into memory on a pool of their own (two connections, 3 s timeouts), retrying with backoff while PostgreSQL is down. Until the load succeeds, pages and style files answer `503` "Overlays are loading"; the runtime, filters, vendored libraries and data feed are served from the start. On first run with no overlays, `driver-tag` is seeded, with `wsu.style.css` when the server's `public/assets/` holds it.
- **Sign-in.** None for `/o/*`, previews included: OBS loads it without credentials. The key in the URL is what lets it in. The editor API below needs a signed-in user.

### Overlay URLs (server)

On `apps/server` an overlay is served only at its keyed URL (design: `Docs/Specs/overlay-public-urls.md`), `/o/<public id>/<slug>/<key>/`:
- `<public id>` is the owner's: the first 16 hex characters of SHA-256 of their OIDC `sub`.
- `<slug>` is unique per owner.
- `<key>` is one user's key to that overlay: 22 base64url characters, made on their first Copy URL and kept until they reset it.

The owner and each viewer have their own key.

| Route (under `/o/<public id>/<slug>/<key>`) | Response |
| --- | --- |
| `GET ` (no slash) | `301` to the trailing-slash URL, query string kept |
| `GET /` | the page, as on the hub; the runtime's `base` is this URL and its `data` is `<base>_data` |
| `GET /_template.js`, `GET /_version` | as on the hub |
| `GET /_data` | the data feed (above), `?since=` and `?source=sample` included |
| `GET /_style/<path>` | the attached style's files; the injected stylesheet is `_style/style.css?v=<style rev>` |
| `GET /<path>` | the overlay's files |

**What stays public:**
- `/o/_runtime.js`, `/o/_filters.js` and `/o/_vendor/*`: code, no data.
- `/o/_preview/<id>/…`, plus `/o/_preview/<id>/_data`. A preview's random id, made by a signed-in editor and valid for 10 minutes, is its capability.

**Removed:** `/o/<slug>/…`, `/o/_data` and `/o/_styles/<slug>/…`. Those, and any other URL under `/o/` no route matches, answer the same `404` "Overlay not found" page as a bad key.

**The check.** Every keyed request is checked in memory:
1. Find the overlay at the path.
2. Find the key.
3. Confirm the key belongs to that overlay.
4. Confirm the key's user still has access: the owner, a viewer by user, or a viewer through their groups.

Groups come from a snapshot written when the user signs in and refreshed by each request they make, because OBS carries no token. Every failure is the same `404` page, "Overlay not found", whichever step failed, and it never echoes the key.

**Error pages.** "Overlay not found", "Overlays are loading", "Server is starting" and a template error are each a small card in the app's panel style, on a transparent page, so in OBS only the card shows over the stream. A template error's card has a red edge.

**What revokes a URL:**
- Unsharing: the viewer's URL stops at once.
- Reset URL: the caller's old URL stops.
- Deleting the overlay.
- Leaving an OIDC group: takes effect at the user's next sign-in or request.

Pages send `Referrer-Policy: no-referrer`, so external resources a template loads never receive the key.

Existing OBS sources from before keyed URLs stop working; each user copies their URL again.

### Editor API (server)

Unlike the hub's unauthenticated editor actions, these routes need a signed-in user: without one they answer `401 { "message": "Sign in required" }`, and with authentication unconfigured every request gets that answer.

Overlays and styles are named by path, `<owner public id>/<slug>` (`Docs/Specs/overlay-public-urls.md`): every route below that names one takes `/:owner/:slug`, as `/api/v1/overlays/0123456789abcdef/driver-tag`. Create and duplicate check the slug among the caller's own items (`409 exists`). Metas and list items carry `path`, and `owner` carries `publicId`.

Each overlay and style has one owner and may be shared with users and OIDC groups as viewers (`Docs/Specs/overlay-ownership.md`). The caller's role comes from their user id and their token's current `groups`:

- **Viewer** (the owner too): `GET /:owner/:slug`, `GET …/files`, `GET …/raw/<path>`, `POST …/preview`, `POST …/duplicate` (the copy belongs to the caller, with no viewers), `PUT …/url` and `POST …/url/reset` (the caller's own URL).
- **Owner only**: `PATCH /:owner/:slug`, `DELETE /:owner/:slug`, the file `PUT`, `PATCH`, `DELETE` and upload, `PUT …/viewers`. A viewer gets `403 forbidden`; an upload is refused before it is parsed.
- **No access**: `404 not_found`, the same answer as an unknown path. `GET /` lists only what the caller owns or views.
- Every meta (`OverlayMeta`, `StyleMeta`) and list item carries `owner: { id, displayName } | null` and the caller's `access: 'owner' | 'viewer'`; the owner's meta also carries `viewers: { users: [{ id, displayName }], groups }`.
- Attaching a style (`PATCH { stylePath }`) needs viewer access to it (else `400 invalid`, as for a missing style); keeping the attached one does not. The overlay editor's `styles` are the styles the caller can view, plus the attached one (`access: null` when the caller cannot view it). A style's `overlays` (preview targets) and a list item's `usedBy` hold only overlays the caller can see; a refused style delete names those and counts the rest.
- Unowned overlays and styles (those from before ownership, or whose owner was deleted) are claimed by the next user to sign in through OIDC.

`/api/v1/overlays`:

| Route | Body | Answer |
| --- | --- | --- |
| `GET /` | | `200 { overlays: OverlayListItem[] }` |
| `POST /` | `{ slug, name, width?, height? }` | `201 OverlayMeta`, with the starter `index.njk` and `style.css` |
| `GET /_data?overlay=<owner>/<slug>` | | the data feed (as `/o/<…>/<key>/_data`) of the caller's live session, else sample data, for the editor's Fields, Metrics and preview panels, with the named overlay owner's metrics (the built-ins only without `overlay`; `404` for an overlay the caller may not see) |
| `GET /:owner/:slug` | | `200 { meta, files: EditorFile[], styles: [{ path, name, owner, access }] }` |
| `GET /:owner/:slug/metrics` | | `200 { metrics: [{ name, slug, shape, playerOnly }] }`: the owner's own saved metrics (not the built-ins), for the editor's Fields → Metrics; viewers read them too |
| `PATCH /:owner/:slug` | `{ slug?, name?, width?, height?, pollMs?, live?, stylePath? }` | `200 OverlayMeta` (a new slug moves its path) |
| `DELETE /:owner/:slug` | | `204` |
| `POST /:owner/:slug/duplicate` | `{ newSlug, newName }` | `201 OverlayMeta` |
| `GET /:owner/:slug/files` | | `200 EditorFile[]`, the entry file first |
| `PUT /:owner/:slug/files/<path>` | `{ content, expectedEtag: string \| null, force? }` | `200 EditorFile` |
| `PATCH /:owner/:slug/files/<path>` | `{ to }` | `200 EditorFile[]` |
| `DELETE /:owner/:slug/files/<path>` | | `200 EditorFile[]` |
| `POST /:owner/:slug/files` | multipart: `file` (repeatable), optional `dir` | `200 { saved: [{ path, size, etag }] }` |
| `POST /:owner/:slug/preview` | `{ buffers: { <path>: <text> }, previewId? }` | `200 { id, url, error }` |
| `PUT /:owner/:slug/url` | | `200 { path: "/o/<public id>/<slug>/<key>/", url }`, the caller's own URL; makes their key on the first call. `url` is the full URL at `api.publicUrl`, or `null` when that is unset (the browser then uses its own address) |
| `POST /:owner/:slug/url/reset` | | the same, with a new key: the caller's old URL stops working |
| `GET /:owner/:slug/raw/<path>` | | the saved file's bytes and content type (never a template), for the editor's own views |
| `PUT /:owner/:slug/viewers` | `{ userIds: number[], groups: string[] }` | `200 OverlayMeta` with `viewers`; replaces the set. `400 invalid` for an unknown user, the owner's own id, or an added group the owner is not in (a group already shared may stay) |

`/api/v1/styles` has the same routes for styles (without `/url` and `/_data`): `GET /` answers `{ styles: StyleListItem[] }`, `POST /` takes `{ slug, name }`, `GET /:owner/:slug` answers `{ meta, files, overlays: PreviewTarget[] }` (overlays using the style first, each with its `path`), `PATCH /:owner/:slug` takes `{ slug?, name? }`, `GET …/raw/<path>` serves a saved file, and `POST /:owner/:slug/preview` takes `{ overlay: <overlay path>, buffers, previewId? }` and renders the style's unsaved buffers on that overlay. Style files are CSS and assets only, and a style in use cannot be deleted (`409 in_use`).

- **Saves.** `expectedEtag` is the last etag the editor saw; a mismatch is `409 conflict`. `null` means the file must not exist yet. `force: true` skips the check. Uploads overwrite without a check.
- **Uploads.** At most 5 MB a file (1 MB for text), 200 files, and 26 MB a request (refused before parsing). File names are UTF-8. A file's path is `<dir>/<name>`, with slashes trimmed from `dir`. When a save fails partway, the error's `details.saved` lists the files already saved.
- **Previews.** A preview stores the unsaved buffers in memory (10 minutes after the last update, 50 sessions at most) and renders once with sample data. `url` is `/o/_preview/<id>/`, and `error` is `{ file, line, column, message }` or `null`: a template error still answers 200. Passing the last `previewId` back for the same overlay keeps the id.
- **App settings.** `GET /api/v1/app` (signed in) answers `{ publicUrl: string | null }`: the configured `api.publicUrl` (an http(s) origin), which the app shows in the masked OBS URL (`Docs/Specs/overlay-public-url-origin.md`).
- **Users.** `GET /api/v1/users` (signed in) answers `{ users: [{ id, displayName }] }`, everyone who has signed in, by name: who an item can be shared with.
- **Errors.** `{ message, details: { code } }`, with the status from the code: `invalid` 400, `forbidden` 403, `not_found` 404, `exists`, `conflict` and `in_use` 409, `limit` 413, `unavailable` 503 (storage not loaded yet). A body of the wrong type is `400 invalid` naming the field.
- **Body size.** JSON bodies on these routes may be up to 10 MB.

## Template filters

`apps/hub-server/src/overlays/filters.js` is one ESM module registered on the server and in the browser, so both render the same. Display helpers only (no enum translation). Missing or invalid input renders as `—`.

| Filter | Example |
| --- | --- |
| `laptime` | `92.345` → `1:32.345` |
| `duration` | `3725` → `1:02:05`, `125` → `2:05` |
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
| `meta.generatedAt` | number | no | Hub time the snapshot was built (Unix ms) | `1733400000123` |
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
