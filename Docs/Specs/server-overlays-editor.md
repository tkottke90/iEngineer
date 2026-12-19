# Design: the overlay editor API on the server (overlays part 2 of 3)

**Status:** Implemented 2026-12-13 on `feat/overlay-editor-api`.
**Origin:** the "Overlay editor API" row of `Docs/plans/server-backend-feature-gap.md`. Part 1, serving, is `Docs/Specs/server-overlays-serving.md`; part 3 is metrics in overlays.
**Scope:** `apps/server` only, backend only (no UI). It ports the hub's editor actions and loaders (`apps/hub-server/src/pages/overlays/*.server.ts`, `src/pages/styles/*.server.ts`), `src/overlays/editor-api.ts`, `src/overlays/previews.ts`, the upload endpoints in `src/api.ts`, and the `/o/_preview/*` routes.
**Contract:** `Docs/Specs/contracts/overlays.md`. **Designs:** `Docs/Specs/overlays.md` (§9 previews) and `overlay-styles.md` (§8 style previews).

## Intent

On the hub, overlays and shared styles are created, edited, previewed and deleted through 18 page actions and 4 page loaders, and files are uploaded through two multipart endpoints. The server already has every store method these call (part 1 ported `OverlayStore` complete). What it lacks:

- an HTTP surface for the editor;
- the in-memory preview sessions and their `/o/_preview/*` routes;
- upload handling.

The port keeps the hub's store semantics: etag-guarded saves, `force`, uploads that overwrite, style previews, and errors keyed by code. It changes these:

- **Shape.** REST routes under `/api/v1/overlays` and `/api/v1/styles` replace the RPC actions. Successes return data directly, and the `{ ok, data } | { ok: false, code, error }` envelope goes.
- **Errors.** `OverlayError` becomes an `HTTPError` with a status per code, as `MetricError` did. Clients receive the server's `{ message, details: { code } }` format.
- **Auth.** Every editor route needs a signed-in user. The hub left the editor unauthenticated until RBAC; on the server the dashboard, metrics and explorer are signed-in only. `/o/*` stays public, previews included.
- **Validation.** JSON bodies are validated with zod at the router. The hub passed action payloads straight to the store.

## Layout

| Hub                                                                 | Server                                                                         | Notes                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overlays/editor-api.ts`                                            | `src/entities/overlays/editor-api.ts`                                          | The DTO types (`EditorFile`, `EditorData`, `StyleEditorData`, `PreviewTarget`, `StyleOption`, `PreviewResult`) and pure helpers (`toEditorFiles`, `editorFiles`, `styleFiles`, `styleOptions`, `previewTargets`). Dropped: `requireStore` (it reads the hub's runtime singleton; it becomes a service method), `run` and `str` (the envelope goes). |
| The list loaders' item mapping (`OverlayListItem`, `StyleListItem`) | `src/entities/overlays/editor-api.ts`                                          | As `overlayListItems(store)` and `styleListItems(store)`                                                                                                                                                                                                                                                                                            |
| `overlays/previews.ts`                                              | `src/entities/overlays/previews.ts`                                            | `PreviewStore`, `servedFromPreview`, `effectiveStyleSlug` and `PREVIEW_ID_RE`, copied. The `globalThis` singleton (`getPreviewStore`) becomes the instance `app.overlays.previews`.                                                                                                                                                                 |
| `pages/overlays/*.server.ts`, the overlay upload endpoint           | `src/handlers/overlay-editor.ts`: `createOverlayEditorRouter(deps)`            | Mounted on the v1 router as `/overlays`                                                                                                                                                                                                                                                                                                             |
| `pages/styles/*.server.ts`, the style upload endpoint               | `src/handlers/overlay-editor.ts`: `createStyleEditorRouter(deps)`              | Mounted on the v1 router as `/styles`                                                                                                                                                                                                                                                                                                               |
| `uploadInto` in `api.ts`                                            | `src/handlers/overlay-upload.ts`: `createUploadMiddleware()` and the save loop |                                                                                                                                                                                                                                                                                                                                                     |
| The `/o/_preview/*` routes in `overlays/routes.ts`                  | `src/handlers/overlays.ts`                                                     | Added to part 1's `/o` router                                                                                                                                                                                                                                                                                                                       |

Both editor routers take `deps: { requireUser, upload }`. `upload` is the multipart middleware, injectable so router tests can stub it. `src/routes/v1/index.ts` mounts them with the real `requireUser` and `createUploadMiddleware()`.

## Auth, errors and validation

**Auth.** Both editor routers start with `router.use(requireUser)`. Without a session they answer `401 { message: 'Sign in required' }`; while auth is unconfigured they answer 401 to everyone.

**`OverlayError` as an `HTTPError`.** In `src/entities/overlays/files.ts`, `OverlayError` extends the server's `HTTPError` (`src/errors/http.ts`), as `MetricError` does:

- it keeps its name (`'OverlayError'`) and `code`;
- it sets `expose = true` and `metadata = { code, ...details }`;
- it gains an optional third argument, `details: Record<string, unknown>`, used by uploads for `saved`;
- its status follows its code:

| Code                           | Status |
| ------------------------------ | ------ |
| `invalid`                      | 400    |
| `not_found`                    | 404    |
| `exists`, `conflict`, `in_use` | 409    |
| `limit`                        | 413    |
| `unavailable`                  | 503    |

`error_middleware` renders it as `{ message, details: { code, … } }`. `isOverlayError` stays the matcher. Part 1's serving routes never throw it.

**Store not loaded.** `OverlayService.requireStore()` returns the store once it has loaded. Before that it throws `OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)')`, which answers 503. Every editor route calls it first. The hub's loaders returned `ready: false`; the 503 carries the same information.

**Request validation.** Each JSON body is parsed with a zod schema in `overlay-editor.ts`:

- types only: strings, nullable integers, booleans and string records;
- unknown keys stripped;
- a failure throws `OverlayError('invalid', <first issue>)`, which answers 400 before the store is touched.

Value rules stay where they are: the slug pattern, the path rules, file kinds and size limits in `files.ts`; `pollMs` of at least 250 and the size ranges in the store.

## Routes

`*path` is an Express 5 wildcard, joined and decoded with part 1's `pathFrom`. Slugs, paths and contents are validated by the store.

### `/api/v1/overlays`

| Route                       | Body                                                            | Answer                                                                              | Hub source                       |
| --------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------- |
| `GET /`                     |                                                                 | `200 { overlays: OverlayListItem[] }`                                               | list loader                      |
| `POST /`                    | `{ slug, name, width?, height? }`                               | `201 OverlayMeta`, with the starter `index.njk` and `style.css`                     | `createOverlay`                  |
| `GET /:slug`                |                                                                 | `200 { meta, files: EditorFile[], styles: StyleOption[] }`; 404 for an unknown slug | edit loader                      |
| `PATCH /:slug`              | `{ slug?, name?, width?, height?, pollMs?, live?, styleSlug? }` | `200 OverlayMeta`                                                                   | `updateSettings`                 |
| `DELETE /:slug`             |                                                                 | `204`                                                                               | `deleteOverlay`                  |
| `POST /:slug/duplicate`     | `{ newSlug, newName }`                                          | `201 OverlayMeta`                                                                   | `duplicateOverlay`               |
| `GET /:slug/files`          |                                                                 | `200 EditorFile[]`                                                                  | `listFiles`                      |
| `PUT /:slug/files/*path`    | `{ content, expectedEtag: string \| null, force? }`             | `200 EditorFile`                                                                    | `saveFile`                       |
| `PATCH /:slug/files/*path`  | `{ to }`                                                        | `200 EditorFile[]`                                                                  | `renameFile`                     |
| `DELETE /:slug/files/*path` |                                                                 | `200 EditorFile[]`                                                                  | `deleteFile`                     |
| `POST /:slug/files`         | multipart: `file` (repeatable), optional `dir`                  | `200 { saved: [{ path, size, etag }] }`                                             | `POST /api/overlays/:slug/files` |
| `POST /:slug/preview`       | `{ buffers: Record<path, text>, previewId? }`                   | `200 PreviewResult`                                                                 | `preview`                        |

### `/api/v1/styles`

| Route                       | Body                                                | Answer                                                                                  | Hub source                     |
| --------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------ |
| `GET /`                     |                                                     | `200 { styles: StyleListItem[] }`                                                       | list loader                    |
| `POST /`                    | `{ slug, name }`                                    | `201 StyleMeta`, with the starter `style.css`                                           | `createStyle`                  |
| `GET /:slug`                |                                                     | `200 { meta, files: EditorFile[], overlays: PreviewTarget[] }`; 404 for an unknown slug | edit loader                    |
| `PATCH /:slug`              | `{ slug?, name? }`                                  | `200 StyleMeta`                                                                         | `updateStyle`                  |
| `DELETE /:slug`             |                                                     | `204`; `409 in_use` naming the overlays that use the style                              | `deleteStyle`                  |
| `POST /:slug/duplicate`     | `{ newSlug, newName }`                              | `201 StyleMeta`                                                                         | `duplicateStyle`               |
| `GET /:slug/files`          |                                                     | `200 EditorFile[]`                                                                      | `listFiles`                    |
| `PUT /:slug/files/*path`    | `{ content, expectedEtag: string \| null, force? }` | `200 EditorFile`                                                                        | `saveFile`                     |
| `PATCH /:slug/files/*path`  | `{ to }`                                            | `200 EditorFile[]`                                                                      | `renameFile`                   |
| `DELETE /:slug/files/*path` |                                                     | `200 EditorFile[]`                                                                      | `deleteFile`                   |
| `POST /:slug/files`         | multipart, as for overlays                          | `200 { saved }`; style file kinds only (CSS, fonts, images)                             | `POST /api/styles/:slug/files` |
| `POST /:slug/preview`       | `{ overlay, buffers, previewId? }`                  | `200 PreviewResult`: the style's unsaved buffers on that overlay                        | `previewStyle`                 |

### Save semantics

These are the hub's:

- `expectedEtag` is the last etag the editor saw. A mismatch is `409 conflict`.
- `null` means the file must not exist yet.
- `force: true` skips the guard, after the user confirms an overwrite.

### Body size

The global `express.json()` stops at 100 KB, but a text file may reach 1 MB and a preview carries every unsaved buffer. `createApp` mounts `express.json({ limit: '10mb' })` on `/api/v1/overlays` and `/api/v1/styles` _before_ the global parser. A body is parsed once, so the global parser skips those requests. A larger body is a 413 from body-parser.

### Unchanged

The store's `onChange` fires on writes, but serving does not need it: the runtime polls `_version`, so a save shows in OBS within one poll.

## Previews

**The store.** `OverlayService` gains `readonly previews = new PreviewStore()`, the hub's store unchanged:

- sessions are in memory only;
- a session expires 10 minutes after its last update;
- at most 50 sessions are kept, and the oldest goes first;
- buffers must be text files with valid paths. An invalid path is `400 invalid`, and binary buffers are dropped.

**`POST /overlays/:slug/preview`** is the hub's `preview` action:

1. `requireStore().require(slug)`: 404 for an unknown overlay.
2. `previews.put({ slug, buffers }, previewId)`. A live `previewId` for the same overlay keeps its id and bumps `seq`; otherwise a new session starts.
3. Render once to check for errors, with `app.overlays.renderer` and `sampleContext(0)`.
4. Answer `{ id, url: '/o/_preview/<id>/', error }`, where `error` is the `RenderErrorInfo` (file, line, column, message) or `null`. A template error is still a 200, because the editor shows it inline.

**`POST /styles/:slug/preview`** is `previewStyle`. It requires both the style and the overlay, then puts `{ slug: overlay, buffers: {}, style: { slug, buffers } }`, so the style's unsaved buffers replace that overlay's own style, and checks the render the same way.

**Routes in the `/o` router,** public and CORS-open like the rest. They are registered before `/:slug`; `_preview` is never a slug.

| Route                              | Serves                                                                                                                                          |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /o/_preview/:id/`             | The page rendered from the layered files (buffers over saved files), with the effective style injected. `?source=sample` works as on `/:slug/`. |
| `GET /o/_preview/:id/_template.js` | The layered templates, precompiled                                                                                                              |
| `GET /o/_preview/:id/_style/*path` | The effective style's files: style buffers over the saved style                                                                                 |
| `GET /o/_preview/:id/*path`        | The layered overlay files. A buffer's etag is `p<seq>-<length>`.                                                                                |

- An unknown or expired id answers 404, as does a session whose overlay is gone. A store that has not loaded answers 404 too, as on the hub.
- `/:slug/`'s rendering moves into one `renderOverlayPage(req, res, served)`, used by both page routes.
- `createOverlayRouter`'s deps gain `previews: PreviewStore`.

## Uploads

**`POST /:slug/files`** on both routers. `createUploadMiddleware()` (`src/handlers/overlay-upload.ts`) wraps `multer` 2.5.0 with memory storage:

| Limit            | Value                                  | Why                                                         |
| ---------------- | -------------------------------------- | ----------------------------------------------------------- |
| `fileSize`       | 5 MB                                   | `LIMITS.binaryBytes`; the store applies the 1 MB text limit |
| `files`          | 200                                    | `LIMITS.filesPerOverlay`                                    |
| `Content-Length` | 26 MB, refused with 413 before parsing | Keeps memory bounded; just over `LIMITS.overlayBytes`       |

- **Fields.** `file`, repeatable. `dir` is optional: slashes are trimmed from both ends, and a file's path is `dir/name`. File names are decoded as UTF-8.
- **Saving.** `requireStore()` runs before parsing, so a store that has not loaded answers 503 without reading the body. Files are then saved one at a time with `saveFile` or `saveStyleFile` and no etag guard: an upload overwrites, as on the hub. The answer is `{ saved: [{ path, size, etag }] }`.
- **Partial failure.** When a save fails partway, the `OverlayError` is rethrown with the files already saved: `{ message, details: { code, saved } }`, at its code's status.

| Case                                                | Answer                                        |
| --------------------------------------------------- | --------------------------------------------- |
| No files (also a request that is not multipart)     | `400 invalid`, "No files in the "file" field" |
| Multer's `LIMIT_FILE_SIZE` or `LIMIT_FILE_COUNT`    | `413 limit`                                   |
| Any other multer error, such as an unexpected field | `400 invalid`                                 |
| Store not loaded                                    | `503 unavailable`                             |

**Dependencies.** `multer` 2.5.0, plus `@types/multer` 2.3.0 as a dev dependency.

## Unchanged

- The store, its SQL, its value validation and the file rules.
- Part 1's serving routes, apart from the shared `renderOverlayPage` and the added preview routes.
- The hub, and the types in `packages/types`.
- Not ported: the editor's frontend helpers (slug suggestions, insert snippets, the field-reference tree) and the metrics panel (part 3).

## Tests

Developer-testing rules apply, tagged with `TestTypes`.

| Unit                     | Type                                                                     | Scenarios                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `previews.ts`            | unit                                                                     | The hub's 5 `PreviewStore` cases (`tests/unit/overlays/editor.test.ts`), split one scenario per `it`: buffers layered over saved files; a live id reused for the same overlay; binary paths ignored; style buffers over the saved style, overriding the overlay's own; no style link without a style; expiry; the 50-session bound.                                                                                           |
| `editor-api.ts`          | unit                                                                     | `toEditorFiles`: the entry file first, then by path; text inline, `content: null` for binary. `previewTargets`: attached overlays first. `overlayListItems` and `styleListItems`: file count, bytes, style name, `usedBy`.                                                                                                                                                                                                    |
| `OverlayError`           | unit                                                                     | The status for each code; `metadata` carries `code` and any details; `isOverlayError` still matches.                                                                                                                                                                                                                                                                                                                          |
| Editor routers           | orchestration, router harness, stubbed store and `requireUser`           | One case per route: the store method is called with the decoded slug or path and the validated body, and the answer has the right status and body. A refusing `requireUser` gives 401 without touching the store. A store that has not loaded gives 503. A bad body gives 400 before the store. `expectedEtag` and `force` are passed through. A `conflict` from the store gives 409 with `details.code`. `DELETE` gives 204. |
| Previews (the two POSTs) | orchestration                                                            | `{ id, url, error: null }` for a valid preview. A template error is 200 with `error.file`. A repeat call with `previewId` keeps the id. The style preview layers the style's buffers. An unknown overlay is 404.                                                                                                                                                                                                              |
| Uploads (router)         | orchestration, a stubbed `upload` setting `req.files` and `req.body.dir` | `dir` joined and trimmed; `saved` listed; a failure partway gives the code's status with `details.saved`; no files gives 400; a `Content-Length` over 26 MB gives 413 before parsing.                                                                                                                                                                                                                                         |
| `createUploadMiddleware` | external orchestration, a multipart body built in the test, no network   | Files and `dir` parsed; a non-ASCII file name kept; a file over 5 MB maps to `413 limit`; an unexpected field maps to `400 invalid`.                                                                                                                                                                                                                                                                                          |
| `/o/_preview/*`          | orchestration, router harness                                            | The page renders buffers over saved files; `_template.js`; `_style/*path` layers the style; a buffer carries the `p<seq>` etag; an unknown id is 404; CORS is sent.                                                                                                                                                                                                                                                           |

There is no new integration test: part 1's `test/integration/overlays.test.ts` already covers the store's SQL.

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

**Smoke test,** with auth unconfigured and no database:

- `GET /api/v1/overlays` and an upload POST answer 401;
- `/o/_preview/0123456789abcdef/` answers 404;
- the server starts and stops cleanly.

The signed-in path is covered by the router tests only.

## Docs

- **`Docs/Specs/contracts/overlays.md`,** server section: the editor routes and bodies, the error format and codes, sign-in, uploads, previews and the body limits. This replaces "the editor API comes in part 2".
- **`apps/server/AGENTS.md`,** Overlays section, these rules:
  - the editor needs a signed-in user;
  - bodies are validated with zod at the router, and value rules stay in the store;
  - previews live in memory;
  - the upload limits;
  - match errors with `isOverlayError`.
- **`Docs/plans/server-backend-feature-gap.md`:** tick "Overlay editor API" with this spec.

## Delivery

Branch `feat/overlay-editor-api` from `replace-hono-preact`, three commits, each passing the gates:

1. `OverlayError` as an `HTTPError`, the `editor-api.ts` helpers, `previews.ts` and `app.overlays.previews`, with their tests.
2. The editor routers, uploads (with the `multer` dependency), the preview routes, the JSON parser mount, the wiring, and their tests.
3. The docs.
