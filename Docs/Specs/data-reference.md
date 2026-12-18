# Design: Data Reference

**Status:** Approved 2026-12-18, not yet implemented.
**Scope:**
- `packages/types`: a catalogue of what every explorer source, field and query part means, and the concepts behind the numbers.
- `apps/frontend`: a Reference tab in the Data Explorer, one-line help in the query editors, units from the catalogue, and links from the other pages.
- `apps/server`: one consistency test.

**Builds on:**
- `Docs/Notes/data-explorer.notes.md`, "Data Explorer - Data Reference" (priority 7);
- `contracts/explore-api.md` and `metrics-api.md`: the sources, fields and rules described;
- `packages/types/src/overlay-fields.ts`: the overlay field catalogue and its pattern (one typed list, a consistency test, many readers).

## Intent

A user building a query, a metric or an overlay can find what each source and field means, its unit, when it is recorded, and the rules behind the numbers (no data vs 0, in and out laps, car data, relative picks…), without reading the specs. The hub's `/docs` held developer material; this is for users.

## Non-goals

- **The wire contracts** (Redis streams and payloads): they stay in `Docs/Specs/contracts/` for developers.
- **Free-form documentation pages** (Markdown or MDX).
- **Changing the server's catalogue route or whitelist.** The words live only in `packages/types`.

## Decisions

- **Content:** the explorer's sources and fields, the concepts, and the overlay template fields.
- **Where (option C):** a Reference tab, plus one-liners in the editors linking to it.
- **Approach A:** a shared catalogue in `packages/types`, checked against the server's whitelists.
  - Rejected: descriptions served by the catalogue route (B), which mixes words into the SQL whitelist.
  - Rejected: hand-written Markdown (C), which drifts and gives the editors nothing to quote.

## 1. The catalogue (`packages/types/src/explore-fields.ts`)

**Sources:** `EXPLORE_SOURCE_DOCS: ExploreSourceDoc[]`, one per source in the whitelist's order. Each has:
- `name`;
- `label`;
- `description` (what a row is, e.g. "One row per car per completed lap");
- `written` (when rows appear);
- `kept`, for the sample sources: "raw for 30 days, then as 0.1-lap points and per-tenth stats";
- `fields`, each an `ExploreFieldDoc { name, label, description, unit, carData, note? }`.

**Units:** `'s' | 'L' | 'm/s' | ''`.
- `''` covers counts, places, and inputs from 0 to 1.
- Throttle and brake are stored as fractions from 0 to 1, so their unit is `''` and their description says "0 to 1, 1 is full".
- Speed is in metres per second.

**Notes** carry the rules that matter for a field. For example:
- on the gap fields: "within one tick; a negative difference counts as 0; null when there is no neighbour";
- on `lap_time`: "null when the lap had no time".

**The query's other parts:**
- `DIMENSION_DOCS`: driver, car, class, stint, session;
- `AXIS_DOCS`: lap, stint, lap in stint, lap distance;
- `AGGREGATION_DOCS`: avg, min, max, sum, count, percentile, stddev, first and last, plus rolling, running total and top K;
- `MARKER_DOCS`: pit stops, stint starts, driver changes.

Each entry is `{ name, label, description }`.

**Concepts:** `CONCEPTS: { id, title, body }[]`. The body is plain text in short paragraphs.

| `id` | Title |
|---|---|
| `no-data` | No data, never 0 |
| `stints` | Stints, in laps and out laps (a stint owns the laps after it opened, up to the next one) |
| `valid-laps` | Valid for pace, valid for fuel |
| `car-data` | Car data and field data |
| `picks` | Relative picks and the followed car |
| `lap-distance` | The lap-distance axis (tenths of a lap, and the wrap frame) |
| `rolled-up` | Finished sessions (rollups; what stays exact) |
| `live` | Live results and when they refresh |
| `sessions` | Your sessions (bindings) |

**Overlay fields:** `overlayFieldGroups()` groups `OVERLAY_FIELDS` by top-level path (`session`, `player`, `standings[]`, `metrics`…), in catalogue order.

**Helpers:**
- `fieldDoc(source, field)` and `sourceDoc(source)`;
- `unitFor(source, field)`: the unit, `''` when unknown;
- `conceptAnchor(id)` and `fieldAnchor(source, field)`, which give `concept-<id>` and `field-<source>-<field>`.

## 2. The Reference page

**Where:** `/data-explorer/reference`, a third tab: Explore | Metrics | Reference (`DataExplorerLayout` gains `page="reference"`).

**Layout**
- **From `md` up:** a side index on the left (Sources, Building a query, Concepts, Overlay fields), the content on the right.
- **Below `md`:** the index sits as a compact list at the top.
- **A search box** filters every entry by name, label and description, case-insensitive. With no match it says "Nothing matches '<query>'".

**Sections**
- **Sources:** each source's label, description, `written` and `kept`, then a table of its fields.
  - **Columns:** field, unit, aggregations, data (field or car) and meaning, with the note under the row.
  - **Aggregations** come from the server's catalogue (`GET /api/v1/explore/catalogue`, `exploreApi.catalogue`), so they are what the server offers; "—" when it did not load.
  - **"Try it ↗"** links to `/data-explorer?q=` with that source and field, and its first aggregation.
- **Building a query:** groups, axes, aggregations and layers, one line each.
- **Concepts:** each a short section.
- **Overlay fields:** the groups, each a table of path, type, nullable, description and example. Then the `metrics.<slug>.<alias>` shape and the aliases (`ALL_ALIASES`, `teammates`).

**Anchors:**
- `#source-<source>`, `#field-<source>-<field>`;
- `#concept-<id>`;
- `#overlay-fields`, `#overlay-<group>`, `#overlay-metrics`.

Opening the page with a hash scrolls to that entry; an unknown hash opens the top.

**Phone width:** the tables become stacked cards, as the Metrics page does.

## 3. Help in the editors, units, and links

**The explorer's editors** (`routes/data-explorer/editors.tsx`)
- **From:**
  - under Source, the source's description;
  - under Field, the unit, the field's description and a "car data" note when it applies;
  - a "More ↗" link to the field's entry.
- **Where:** ⓘ links:
  - after "valid for pace" and "valid for fuel", to `#concept-valid-laps`;
  - after Cars, to `#concept-picks`;
  - after the window's "last stint", to `#concept-stints`.
- **Group, Axis, Aggregate, Layers:** the chosen option's line under its control. Lap distance gets an ⓘ to `#concept-lap-distance`.
- **The result footer's** "Car data shown for your cars only" links to `#concept-car-data`.

**Units.** `unitOf(field)` (a guess from the field's name) is replaced by `unitFor(source, field)` wherever a value is shown:
- the stat view, the table and bars;
- the Metrics page's values;
- the Field page.

**Links from other pages:**
- **The overlay editor's Fields panel:** "Full reference ↗" to `/data-explorer/reference#overlay-fields`.
- **The Metrics page's alias line:** links to `#overlay-metrics`.
- **The Field page:** the metric's field links to its entry.

## 4. Testing and rollout

**Server test** (`apps/server/src/utils/explore-fields.test.ts`, `[unit]`)
- **Coverage:** every source and field in `SOURCES`, and every dimension, axis, aggregation and marker kind the explorer offers, has an entry. No entry names one it does not offer.
- **Car data:** each field's `carData` equals the whitelist's.

**`packages/types` tests**
- `fieldDoc`, `sourceDoc` and `unitFor` for known and unknown names;
- concept ids unique;
- `overlayFieldGroups()` covering every `OVERLAY_FIELDS` path once.

**Frontend tests**
- **The Reference page:**
  - the index and sections;
  - search filtering and its empty state;
  - aggregations from the catalogue, and "—" without it;
  - the anchors, and a hash scrolling to its entry;
  - "Try it" links;
  - the overlay groups;
  - cards at phone width.
- **The editors:** the source and field lines and units, "More ↗" and the ⓘ links, the aggregation and axis lines.
- **Units:** the stat view, table and Metrics page show `unitFor`'s unit; throttle shows none.
- **The links:** the overlay editor's "Full reference ↗", the Metrics page's alias link, the Field page's field link.

**End to end** (the dev server and Chrome; no session needed):
- The Reference tab shows every source; searching "gap" narrows it to the gap fields and concepts.
- "Try it" on `car_samples · gap_ahead` opens the explorer with that query.
- In the explorer, choosing a field shows its line, and "More ↗" lands on its entry.
- The overlay editor's link reaches the overlay fields.
- No page errors; at 390 px no sideways scroll.

**Rollout:** no migration, no config and no route change on the server.

**Docs**
- `apps/frontend/AGENTS.md` and `apps/server/AGENTS.md`: a whitelisted field (or dimension, axis, aggregation) needs a catalogue entry, and the test says so.
- `contracts/explore-api.md`: points to the catalogue for meanings.
- `Docs/Notes/data-explorer.notes.md`: priority 7 done.
