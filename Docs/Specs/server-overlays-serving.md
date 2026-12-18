# Design: overlay serving on the server (overlays part 1 of 3)

**Status:** Implemented 2026-12-13 on `feat/overlay-serving`.
**Origin:** the "Overlays" row of `Docs/plans/server-backend-feature-gap.md`. Overlays are split into three parts, each with its own spec and branch:

1. **Serving** (this spec): the store, rendering, the context builder, the data feed, and the `/o/*` routes.
2. **Editor API:** create, update, delete and duplicate for overlays and styles, file uploads, and previews. Sample data is already served by this part, through `?source=sample`.
3. **Metrics in overlays:** the background evaluator that fills `data.metrics`.

**Scope:** `apps/server` only, backend only. It ports the serving half of `apps/hub-server/src/overlays/`.
**Contract:** `Docs/Specs/contracts/overlays.md`. **Designs:** `Docs/Specs/overlays.md` and `overlay-styles.md`. **Types:** `OverlayContext` and the field catalogue (`OVERLAY_FIELDS`) in `packages/types`, unchanged.

## Intent

Overlays are stream graphics for OBS: Nunjucks templates rendered over live race data.

- The hub keeps every overlay and shared style in memory (`OverlayStore`). Writes go to PostgreSQL first, then to memory; reads come from memory only.
- It renders pages through the Nunjucks callback API, with an attached style's CSS injected ahead of the overlay's own.
- It serves everything under a fixed, public `/o/` prefix, so OBS needs no credentials.
- A live overlay gets a small runtime that polls a versioned data feed (`/o/_data`) and redraws.
- A PostgreSQL outage leaves every `/o/` route working.

At the end of this part, OBS can show overlays stored in the database on the server. Editing and metrics come in parts 2 and 3.

## Layout

The overlay module lives under `src/entities/overlays/`. Pure files keep the hub's names so they can be diffed against the originals.

| Hub (`apps/hub-server/src/overlays/`)                  | Server (`apps/server/src/`)                          | Notes                                                                                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `files.ts`                                             | `entities/overlays/files.ts`                         | Copied                                                                                                                                           |
| `file-rows.ts`                                         | `entities/overlays/file-rows.ts`                     | Copied                                                                                                                                           |
| `store.ts`                                             | `entities/overlays/store.ts`                         | Copied complete: load, reads and every write                                                                                                     |
| `render.ts`                                            | `entities/overlays/render.ts`                        | Copied; imports `./browser/filters.js`. The hub's `getOverlayRenderer` singleton is dropped, because the service owns its renderer.              |
| `context-builder.ts`                                   | `entities/overlays/context-builder.ts`               | Reads the server's `TelemetryStore` (the same fields), and uses `LIVE_STALE_MS` in place of the hub's `STALE_AFTER_MS` (also 2,000 ms)           |
| `data-feed.ts`                                         | `entities/overlays/data-feed.ts`                     | Copied                                                                                                                                           |
| `sample.ts`                                            | `entities/overlays/sample.ts`                        | `sampleContext(tick, now, exposed)` takes the exposed metrics as an argument, `[]` until part 3. The hub's default read a module-level snapshot. |
| `metrics/tree.ts`, `metrics/aliases.ts`                | `entities/overlays/metrics/tree.ts`, `aliases.ts`    | Pure, copied                                                                                                                                     |
| `metrics/cache.ts` (types and `entryKey` only)         | `entities/overlays/metrics/types.ts`                 | The snapshot, `exposedMetrics` and `metricsInput` come in part 3                                                                                 |
| `filters.js`, `runtime.js`                             | `entities/overlays/browser/filters.js`, `runtime.js` | Copied byte for byte, with `filters.d.ts`                                                                                                        |
| `seeds/driver-tag.njk`                                 | `entities/overlays/seeds/driver-tag.njk`             | Copied                                                                                                                                           |
| `static-assets.ts`                                     | `entities/overlays/static-assets.ts`                 | Reads from disk; see Browser files                                                                                                               |
| `seed.ts`                                              | a method of `OverlayService`                         | See `OverlayService`                                                                                                                             |
| `routes.ts`                                            | `handlers/overlays.ts`                               | Without the preview routes; see Routes                                                                                                           |
| `editor-api.ts`, `previews.ts`                         | not in this part                                     | Part 2                                                                                                                                           |
| `metrics/evaluator.ts`, the rest of `metrics/cache.ts` | not in this part                                     | Part 3                                                                                                                                           |
| `ui/`                                                  | not ported                                           | Frontend                                                                                                                                         |

**One filter implementation per app.** `entities/overlays/browser/filters.js` is the only filter code in the server. The renderer registers it (`registerFilters`) and `/o/_filters.js` serves it to browsers. The hub keeps its own copy until it is retired; change filters in both, as with the telemetry decoder.

## Browser files

`loadOverlayAssets()`, in `static-assets.ts`, reads four files once at startup and returns `OverlayStaticAssets` (`runtimeJs`, `filtersJs`, `nunjucksSlim`, `idiomorphEsm`):

| Asset                    | Source                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtimeJs`, `filtersJs` | `browser/runtime.js` and `browser/filters.js`, found with `import.meta.dirname`, so the server serves the same filter bytes it renders with |
| `nunjucksSlim`           | `nunjucks/browser/nunjucks-slim.min.js`                                                                                                     |
| `idiomorphEsm`           | `idiomorph/dist/idiomorph.esm.js`                                                                                                           |

The two packages are found with `createRequire(import.meta.url).resolve`.

New `apps/server` dependencies, pinned to the hub's versions: `nunjucks` 3.2.4 and `idiomorph` 0.8.0, plus the dev dependency `@types/nunjucks` 3.2.6.

A file that cannot be read throws, so startup fails loudly: overlay pages without their runtime would be a broken deployment, not a degraded one.

## `OverlayService` (`app.overlays`)

`setupOverlays(app)`, in `src/overlays.ts`, creates the service and attaches it as `app.overlays`.

**The pool:** its own `pg` pool from the `database` config, separate from persistence, metrics and the explorer. It has 2 connections and 3 s connection and statement timeouts; its `error` event logs a warning.

**Members:**

| Member     | What it is                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `store`    | An `OverlayStore` on the pool                                                                                                                                 |
| `renderer` | An `OverlayRenderer`                                                                                                                                          |
| `assets`   | The result of `loadOverlayAssets()`                                                                                                                           |
| `feed`     | An `OverlayDataFeed` whose inputs are `{ telemetry: app.telemetry, race: app.race.getSnapshot(), strategy: app.pipeline.strategy.snapshot(), metrics: null }` |

`data.metrics` is therefore `{}` until part 3. The contract allows that when nothing is exposed.

**Feed versioning.** The service has its own `createChangeNotifier(() => feed.bump())`, fed by `app.pipeline.onChange`. That gives at most 5 versions a second plus a 1 s heartbeat, as the contract specifies.

**`start()`:**

1. Loads the store with `store.load()`. On failure it retries with the hub's backoff (`min(30_000, 2_000 × 2^attempt)`, an unref'd timer) and logs a warning. Until a load succeeds, `store.ready` is false.
2. After the first successful load, seeds. When `store.list()` is empty, it creates `driver-tag` from the bundled seed template, adding `wsu.style.css` from the server's `public/assets` if the file exists, and logs it. A store that already has overlays is not touched. A seeding failure is logged and does not retry.

**`stop()`** cancels a pending load retry, stops the notifier, and ends the pool.

**Lifecycle.**

- `createApp` calls `setupOverlays(app)` after telemetry and before the routes.
- `start()` calls `void app.overlays.start()`.
- `stop()` calls `await app.overlays.stop()`.

Serving reads memory only. Writes, used here only by the seed, go to PostgreSQL first and then to the cache, as the store already does.

## Routes

`createOverlayRouter(deps)`, in `src/handlers/overlays.ts`, returns `Router({ strict: true })`. `deps` holds the store, renderer, live context, assets and CSP. `createApp` mounts it as `app.use('/o', createOverlayRouter({ … }))`, ahead of `express.static`. It needs no sign-in: OBS loads these routes without credentials.

| Route                                                            | Behaviour (as the hub's)                                                                                                                                                                                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /o/_data`                                                   | `?since=<n>` equal to the current version answers `204`. Otherwise `200` with `{"dataVersion": n, "data": OverlayContext}`, from `feed.read`. `?source=sample` answers from `readSample` instead.                                                   |
| `GET /o/_runtime.js`, `/o/_filters.js`                           | `text/javascript; charset=utf-8`, `Cache-Control: no-cache`                                                                                                                                                                                         |
| `GET /o/_vendor/nunjucks-slim.min.js`, `/o/_vendor/idiomorph.js` | The same headers                                                                                                                                                                                                                                    |
| `GET /o/_styles/:slug/*path`                                     | A file of that style. An invalid slug or unknown style answers `404`; a store not yet loaded answers `503` "Overlays are loading".                                                                                                                  |
| `GET /o/:slug`                                                   | `301` to `/o/:slug/`, keeping the query string                                                                                                                                                                                                      |
| `GET /o/:slug/`                                                  | `index.njk` rendered with the live context, or with `sampleContext(…, [])` for `?source=sample`. A live overlay gets the runtime injected (`injectRuntime`); an attached style's `style.css` goes first (`injectStyle`). `Cache-Control: no-store`. |
| `GET /o/:slug/_template.js`                                      | The precompiled templates. A precompile failure is logged and served as `console.error(<message>)`.                                                                                                                                                 |
| `GET /o/:slug/_version`                                          | `{"rev": "<hash>"}` with `Cache-Control: no-store`                                                                                                                                                                                                  |
| `GET /o/:slug/*path`                                             | A stored file, with `Content-Type` from its kind, `ETag`, `Cache-Control: no-cache`, and `304` on a matching `If-None-Match`. A `.njk` file or an invalid path answers `404`.                                                                       |

**Express specifics:**

- **Strict routing.** Without `strict: true`, Express treats `/o/x` and `/o/x/` as the same path, which breaks the redirect. Relative URLs inside an overlay depend on the trailing slash.
- **Wildcards.** Express 5 wildcards are named (`*path`), and the value is an array of segments. It is joined with `/` and URL-decoded, as the hub's `pathAfter` does, then checked with `validatePath`.
- **Route order.** System routes (`_data`, `_runtime.js`, `_filters.js`, `_vendor/*`, `_styles/*`) are registered before `/:slug`. Slugs and file paths can never start with `_` (`SLUG_RE`, `validatePath`), so the two never collide.

**Headers and errors:**

- **CORS.** A router middleware sets `Access-Control-Allow-Origin: *` on every `/o/` response.
- **CSP.** Rendered pages, including error pages, carry `Content-Security-Policy: overlayCsp(cspExtra)`.
- **`cspExtra`** comes from a new `overlays` config section, `OverlaysConfigSchema = z.object({ cspExtra: z.string().default('') })`, registered in `ConfigSchema` with a default. It replaces the hub's `OVERLAY_CSP_EXTRA` environment variable.
- **Error pages:**

  | Case                 | Response                                                                                                |
  | -------------------- | ------------------------------------------------------------------------------------------------------- |
  | Unknown slug or file | `404`                                                                                                   |
  | Store not loaded     | `503`, an HTML page "Overlays are loading"                                                              |
  | No live context      | `503` "Server is starting" (the hub said "Hub is starting")                                             |
  | Template error       | `500` with the plain error page and `X-Overlay-Error: <URL-encoded JSON {file, line, column, message}>` |

- Overlay errors are matched with `isOverlayError` and render errors with `isRenderError`, never `instanceof`, as in the hub.

Nothing under `/o/` reads PostgreSQL or Redis on a request.

## Unchanged

- The overlay data contract, the field catalogue, and the generated field reference (`npm run overlays:fields-doc`).
- The file rules: kinds, limits, entry templates, and starter files.
- Style injection, revisions (`bundleRev`, `styleRev`), the CSP base, and the runtime protocol.
- The hub.

## Tests

Developer-testing rules apply, tagged with `TestTypes`.

| Unit                               | Type                                                                                                       | Scenarios                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Context builder, data feed, sample | unit                                                                                                       | The hub's `tests/unit/overlays/context.test.ts` (12), ported. It includes the check that `OVERLAY_FIELDS` matches what `buildOverlayContext` produces.                                                                                                                                                                                                         |
| Rendering, filters, revisions, CSP | unit                                                                                                       | The hub's `tests/unit/overlays/render.test.ts` (23). Rendering, filter, `bundleRev` and `overlayCsp` cases are ported as they are. Its route cases drive the Express router through the shared harness in place of a Hono app.                                                                                                                                 |
| Metrics tree, aliases              | unit                                                                                                       | The hub's `tests/unit/overlays/metrics/tree.test.ts` (11) and `aliases.test.ts` (13)                                                                                                                                                                                                                                                                           |
| `loadOverlayAssets`                | unit                                                                                                       | Returns the four files' contents. Throws when one cannot be read.                                                                                                                                                                                                                                                                                              |
| `OverlayService`                   | orchestration, stubbed store and pool, fake timers                                                         | The load retries with backoff and sets `ready` on success. Seeds `driver-tag` only into an empty store, and adds `wsu.style.css` when it exists. A pipeline change bumps the feed version, throttled. `stop` cancels a retry and ends the pool.                                                                                                                |
| `OverlayStore` load and create     | external orchestration, stubbed pool                                                                       | The SQL and transaction for `load` and `create`, the two paths used in this part. The other writes are covered by the integration test and get unit tests with the editor in part 2.                                                                                                                                                                           |
| Overlay router                     | orchestration, `test/helpers/router-harness.ts` extended to capture headers, `send`, `redirect` and `type` | Every route in the table. CORS on every response, CSP on pages. The `301` keeps the query string, and the trailing slash is strict. ETag and `304`. `.njk` files are never served. `503` while loading. `404` for an unknown slug and for an invalid path. `_data` answers `204`, `200` and the sample. A template error answers `500` with `X-Overlay-Error`. |
| Integration                        | real PostgreSQL                                                                                            | The hub's `tests/integration/overlays.test.ts` (9): store reads and writes, styles, serving from memory with the database gone, and seeding. Ported to `test/integration/overlays.test.ts`, gated on `DATABASE_TEST_URL`, with Prisma migrations like the other integration tests.                                                                             |

These hub tests are left for later parts:

- `editor.test.ts`, which covers the editor API and the overlay list page's `slugify`, belongs to part 2;
- `metrics/evaluator.test.ts` belongs to part 3.

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

## Docs

- **`Docs/Specs/contracts/overlays.md`:** add a "Server (`apps/server`)" section covering what is served now, `overlays.cspExtra` in place of `OVERLAY_CSP_EXTRA`, and that the editor routes, previews and `data.metrics` come in parts 2 and 3. The hub sections stay.
- **`apps/server/AGENTS.md`:**
  - add an "Overlays" section with the rules:
    - serving is cache-first, and `/o/*` never touches PostgreSQL;
    - `/o/` is public, and names starting with `_` are system routes;
    - `browser/filters.js` is the one filter implementation in this app, kept in step with the hub's copy;
    - render with the Nunjucks callback API;
    - match errors with `isOverlayError` and `isRenderError`;
    - the field catalogue test, and `npm run overlays:fields-doc`;
  - add `app.overlays` to the bootstrap list.
- **`Docs/plans/server-backend-feature-gap.md`:** split the "Overlays" row into three rows (serving, editor API, metrics in overlays), tick serving with this spec, and update the overlays section and the suggested order.

## Delivery

Branch `feat/overlay-serving` from `replace-hono-preact`, with three commits, each passing the gates:

1. The pure logic (files, render, context builder, data feed, sample, tree, aliases, metric types), the browser files and the asset loader, the new dependencies, and the ported context, render (non-route), tree and aliases tests.
2. The store, `OverlayService` with loading and seeding, the config section, the router with its tests, the wiring, and the integration test.
3. The docs.

**Verification limits.** A smoke test without a database shows:

- `/o/driver-tag/` answering `503` "Overlays are loading" while the load retries;
- `/o/_runtime.js` and the vendor files served;
- `/o/_data` answering with a context and then `204`, and `?source=sample` answering with sample data.

Rendering a stored overlay is covered by the unit tests, and by the integration test once a `_test` database exists.
