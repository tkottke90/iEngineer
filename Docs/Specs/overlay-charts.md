# Design: Charts in overlays

**Status:** Implemented (2026-12-24). Plan: `Docs/plans/overlay-charts-plan.md`.
**Builds on:** `overlays.md`, `contracts/overlays.md`, `stream-control-overlay-utilities.md`, `configurable-metrics.md`, `metric-builder.md`.

## Intent

Put charts on stream that tell viewers something about the race. The first two:

1. **Me against the car ahead:** average lap times side by side, so the audience sees how competitive the position is.
2. **Me against my teammates:** average lap time per stint, so the audience sees how my pace compares.

A chart is added by inserting one line from the editor's Utility tab. The server draws it, so the streaming PC runs no charting code. It does not change until the overlay is loaded again.

## Goals

- Two template functions, `compare_chart` and `stint_chart`, drawn server-side as SVG.
- A **Charts** group in the Utility tab, and autocomplete, from the shared catalogue.
- An **Overlay charts** section on the Data Explorer's References page.
- Both charts work from the inserted line with no metric to build first.

## Non-goals

- Live-updating charts (later).
- Other chart types, a chart builder, or raster output.
- Styling a chart's inside with overlay or shared-style CSS.

## Anti-goals

- Sample or invented numbers on a stream URL.
- A broken-image icon on stream.
- A chart that shows car data its URL's key holder may not see.

## Approaches

|                           | How                                                                    | Trade-off                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **A. Image URL (chosen)** | The function emits `<img src="_chart/…svg?…">`; a route draws the SVG. | Live updates leave it alone; simple to make live later. CSS cannot reach inside it; the route reads PostgreSQL on request.  |
| B. Inline SVG             | The server writes the SVG into the page.                               | CSS can style it. The browser runtime needs special handling so updates do not wipe it, and the page waits on the database. |
| C. Raster image           | As A, but PNG.                                                         | A native dependency for no benefit.                                                                                         |

The user chose A.

## Template functions

```njk
{{ compare_chart(metric='stint_avg', who=['player', 'classAhead']) }}
{{ stint_chart(metric='avg_by_stint') }}
```

Optional on both: `width`, `height` (pixels), `title`.

- They are **not** Nunjucks `{% macro %}`s. A live overlay re-runs the template in the browser, so both environments need the same function, which only builds the `<img>` tag (`class="ie-chart"`, so CSS can size and place it). This replaces the renderer's "no globals" rule in `overlays.md` §10.
- The `src` is relative, so it works under keyed and preview URLs.
- `metric` is the slug of a built-in or of one of the overlay **owner's** metrics. `compare_chart` needs a single value metric; `stint_chart` needs a series grouped by stint.
- `who` takes two to four car or driver aliases.

## Charts

**`compare_chart`:** one row per entry: position (class position when `who` names a class alias, else overall), name, average as a lap time, and the gap to the first entry. Positions are shown as markers on a scale that does not start at zero; bars from zero would look identical for two lap times. The scale is labelled with which way is faster.

```
STINT AVERAGE
P3   J. Driver    1:32.41              ●
P2   M. Rossi     1:32.18  -0.23   ●
```

**`stint_chart`:** the player's car, one point per stint, coloured by driver, on a lap time axis that does not start at zero, with a legend naming the drivers and the time beside each point. Dots, not bars, because a shortened bar exaggerates differences. The newest 12 stints are shown. A stint still in progress is marked as such.

A stint has one driver, so this compares stints run at different times and conditions, not identical running.

## Which laps count

A chart counts the same laps for every car. Today `validForPace` does not: a car with analysis also drops caution, pit-road, partial and outlier laps (`strategy-engine.ts`), while a car known only from field data drops only in and out laps (`car-lap-tracker.ts`). Left alone, a comparison after a caution would show an advantage that does not exist.

So charts apply one read-time rule in place of the metric's `validForPace` filter: no in or out laps, and no lap over 1.07 times that car's median (which catches most caution laps and spins). The builder confirms which stored columns support it. A chart's number can therefore differ slightly from the same metric printed as text.

## Metrics

- "Recent pace" is the current stint: the existing built-in `stint_avg`. It never mixes in the previous driver's laps. It shows "—" right after a stop, and late in a long stint it reacts slowly.
- One new built-in, `avg_by_stint`, "Average by stint": average lap per stint, as a series.

The user can use their own metrics instead.

## Class aliases

Two new car aliases, `classAhead` and `classBehind`: the car one **class** position ahead of or behind the player's, in the player's class. With no such car, or no known class, they are nobody. `ahead` and `behind` keep meaning overall position.

They are ordinary aliases, not chart-only ones: they also appear in `data.metrics`, in the editor's Metrics tab and in the contract. The background evaluator keeps those cars warm, so an overtake does not show `pending` on air.

## When the data is read

- When the image is requested, directly from the database, for the key holder's live session and car. The background metrics snapshot is not used: on a first load it is still empty.
- Aliases ("classAhead") are resolved at that moment. If the car ahead changes afterwards, the chart still shows the old one.
- The chart must not change until the page is reloaded, **even if a live update rebuilds the `<img>` element**. The mechanism is the builder's.
- A chart first shown later (inside an `{% if %}`) reads its data then.
- Saving the overlay reloads the page, and so redraws.
- To redraw on each appearance, the streamer turns on OBS's "Refresh browser when scene becomes active". The Utility tooltip says so.

## No data

The route answers `200` with an SVG placeholder, never a broken image, for: no live session, no such car (leading the class, so nobody ahead), no laps yet, a metric over car data the holder may not see, an unknown or wrong-shaped metric, and a database outage. One entry without data shows "—" in its row. A configuration mistake (metric, alias) names itself in the placeholder.

On a page or preview loaded with `?source=sample`, charts show sample data, so they can be designed without a session. Otherwise they never do, even though the page's text fields fall back to sample data.

## Constraints

- The route is `<base>_chart/…` under the keyed and preview URLs, behind the same key check as the rest of the overlay; a bad key is the same `404`.
- It applies the existing per-field car restriction (`session-bindings.md` §4): rivals' lap times are visible to everyone; car data such as fuel is not.
- It is the one `/o/` route that queries PostgreSQL per request. It uses the overlay metrics pool (two connections, 3 s timeouts), so a flood cannot take the ingest or API connections. The rest of `/o/*` still works without PostgreSQL.
- All parameters are validated; all text in the SVG is XML-escaped (driver and team names come from outside).
- No headless browser and no rasterizer. `d3-scale`/`d3-shape`, as the web app uses, are fine if useful.
- Additive: a minor version. Update `contracts/overlays.md`, `overlays.md` and the utilities catalogue with its drift test.

## Look (builder's call unless the user says otherwise)

A dark, slightly transparent panel in the app theme's colours, readable over video, with a system font (an SVG image cannot load web fonts). Default size about 640×240 for `compare_chart` and 800×360 for `stint_chart`.
