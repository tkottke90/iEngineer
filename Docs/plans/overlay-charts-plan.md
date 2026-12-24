# Plan: Charts in overlays

**Spec:** `Docs/Specs/overlay-charts.md`
**Status:** Built (2026-12-24).
**Branch:** `claude/admiring-archimedes-u9uuzf`

Five slices, one commit each, each ending green on `npm run build && npm run typecheck && npm run lint && npm test`. Tests first. Server integration tests need `DATABASE_TEST_URL`; without it they skip, so a slice that touches SQL is not done until they have run against a real PostgreSQL.

No migration and no Rust change.

## 1. Class aliases

- `packages/types/src/overlays.ts`: add `classAhead`, `classBehind` to `CAR_ALIASES`. Update the alias list in the `OverlayMetrics` comment (`overlay-context.ts`).
- `apps/server/src/entities/overlays/metrics/aliases.ts`:
  - `resolveCars`: the cars in the player's class with a `classPosition`, sorted by it; take the neighbours of the player. No class or no class position: null.
  - `resolveTargets`: add both.
  - `neighbourCars`: also return the class cars within the radius, so they are warm.
- Tests (`aliases.test.ts`): multiclass order where `ahead` and `classAhead` differ; class leader; last in class; no class name.
- Fix whatever typecheck reports (`Record<CarAlias, …>`). The editor's Metrics tab and the reference pages read `ALL_ALIASES`, so they follow. `RELATIVE_PICKS` (Data Explorer) stays as it is.

## 2. Metric and lap rule

- `entities/metrics/builtins.ts`: add `avg_by_stint` (laps, `lap_time`, `avg`, `validForPace`, `shape: 'series'`, `groupBy: 'stint'`, window all).
- `utils/metrics-query.utils.ts`: `buildQuery` and `buildSeriesQuery` take an option `commonPace`, off by default. When it is on and the definition has `validForPace: true`, replace that filter with:
  - `exclusions` has none of `in_lap`, `out_lap`, `partial`;
  - `lap_time <= 1.07 ×` the median lap of the same session and car, over the laps that pass the line above.
- Pass the option through `evaluate` and `evaluateSeries`. Metrics, the Explorer and `data.metrics` do not use it.
- First confirm that both lap writers (`car-analysis.ts`, `car-lap-tracker.ts`) store `in_lap` and `out_lap` in `laps.exclusions`.
- Tests: query text with the option off is unchanged; integration test with one analysed and one field-only car, each with a slow lap, showing both are dropped.

## 3. Chart drawing

New `apps/server/src/entities/overlays/charts/`:

- `svg.ts`: pure functions `compareSvg(rows, opts)`, `stintSvg(points, drivers, opts)`, `placeholderSvg(message, opts)`. Every string XML-escaped. Lap time formatting from `browser/filters.js` (`laptime`).
  - Axis never starts at zero; pad it so two near-equal times stay apart and identical times do not divide by zero.
  - `stintSvg`: newest 12 stints; the in-progress one marked.
- `sample.ts`: fixed sample rows and stints.
- `chart-service.ts`: `(kind, params, served) → svg`.
  1. Validate: `kind` is `compare` or `stint`; slug; `who` 2 to 4 known car or driver aliases; `width`/`height` clamped to 100 to 1920; `title` at most 60 characters.
  2. `source=sample`: draw sample data. Done.
  3. The holder's live view, its context (standings), occupant and car restriction. New method on `OverlayService` for this; none live: placeholder.
  4. The metric by slug among built-ins and the owner's (`metricsList`). Check: source `laps`, field `lap_time`, and the right shape.
  5. `resolveTargets`, then `evaluate` or `evaluateSeries` with `commonPace`, on the metrics pool. `stint` uses the player's car target, so each point carries `driverId`; names from `drivingTimeByDriver`.
  6. Any database error: placeholder, logged.
- Tests: SVG output (escaping, missing entry shows "—", gap sign); service with fake evaluators (each placeholder case).

v1 charts lap times only. Any other metric gets a placeholder saying so.

## 4. Route and template functions

- `browser/filters.js` (shared by server and browser): export `CHARTS` = `compare_chart`, `stint_chart`, registered as globals by `registerFilters`. Each takes keyword arguments and returns a safe string: `<img class="ie-chart" alt="…" width height src="_chart/<kind>.svg?…">`.
  - They read `this.ctx.ie_chart = { sample, load }` (Nunjucks calls globals with the template context; prove this in the first test, in the slim runtime too).
  - The safe-string constructor differs between server and browser; pass it in.
- `render.ts`: add `ie_chart` to the context it renders with, not to the JSON feed or `iengineer-data`. `injectRuntime` passes `sample` and `load` to `runtime.js`, which adds the same object on every re-render.
- `load` is a random token per page render. The chart route answers `Cache-Control: private, max-age=86400`, so a rebuilt `<img>` reuses the drawn chart and a page reload fetches a new one.
- `handlers/overlays.ts`: `GET /:owner/:slug/:key/_chart/:file` and `GET /_preview/:id/_chart/:file`, registered before the `*path` catch-alls. Response `image/svg+xml` with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`. Always `200` once the key or preview resolves.
- Wire the chart service in `app.ts` / `overlays.ts`.
- Tests: handler (bad key `404`, sample, headers, preview); render (a page with `?source=sample` carries it into `src`); a browser check with Playwright that a data update leaves the image and its `src` unchanged.

## 5. Editor and docs

- `packages/types/src/overlay-utilities.ts`: a `charts` group with both functions, inside and outside a tag. The description mentions "Refresh browser when scene becomes active".
- `browser/filters.test.ts`: the `charts` group lists exactly `CHARTS`.
- `apps/frontend`: `cm.ts` completes the two names; the Utility tab shows the group (update its tests).
- Docs: `contracts/overlays.md` (route, functions, aliases, database exception), `overlays.md` §10 (globals), `stream-control-overlay-utilities.md` (group), `overlay-metrics.md` (aliases). Run `npm run overlays:fields-doc`.
- Acceptance: run the stack with `npm run sim`, add both lines to an overlay, screenshot it.
