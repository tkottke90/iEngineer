# Design: Metric Builder (user metrics from the Data Explorer)

**Status:** Implemented 2026-12-17 (see Results).
**Scope:**

- `apps/server`: metric ownership, the metric definition extended by what the explorer adds, and overlay metrics evaluated per session and owner.
- `apps/frontend`: saving and editing metrics in the Data Explorer, a Metrics page, and the overlay editor's Fields → Metrics.
- `packages/types`: the translation between an explorer query and a metric definition.

**Builds on:**

- `Docs/Notes/data-explorer.notes.md`, "Data Explorer - Metric Builder": the decisions this spec implements;
- `Docs/Specs/data-explorer-view.md` and `contracts/explore-api.md`: the query and the builder;
- `Docs/Specs/configurable-metrics.md`, `contracts/metrics-api.md`: definitions and the compiler;
- `Docs/Specs/server-overlays-metrics.md`, `Docs/Specs/overlay-metrics.md`: the overlay evaluator and aliases;
- `Docs/Specs/session-bindings.md`: which sessions and cars a user sees.

**Part of:** Data Explorer, priority 4. This is the first spec of the Metric Builder. Later specs:

- **live values in Redis**, one hash per session and user, announced to the session's room (the notes' "Keeping metrics live");
- **a table shape** (a group by driver or team) for overlays;
- **sharing by copying the text query**, once the explorer's text notation exists.

## Intent

A user builds a metric in the Data Explorer and saves it to their account. Saved metrics are evaluated live for their overlays, against their own car, and listed in the overlay editor. Built-ins stay as read-only examples anyone can copy.

## Non-goals

- Live values in Redis, the table shape and text sharing (later specs).
- Shared or linked metrics, or permissions on metrics. Metrics are personal; an admin has no access to another user's.
- Migrating existing user metrics: the database has not been deployed, so the migration deletes them.

## Decisions

- **Core, kept in memory.** Values are evaluated in the background into memory, as today, per session and owner.
- **Aliases plus the whole session.** A saved metric is read per alias as today (`metrics.<slug>.player`), plus a new `session` alias with no target for session-wide values.
- **A Metrics page** lists saved metrics and built-ins; the explorer saves and edits.
- **Approach A: translate on save, extend the metric definition.** Saving turns the explorer query into a `MetricDefinition`. The definition gains what a value or series needs from the explorer (`first`/`last`, `cumulative`, a lap axis on more sources), so overlays keep the metric compiler and evaluator. Opening a metric in the explorer translates it back without loss.
  - Rejected: storing the explorer query (B). It moves overlays to another engine and loses `partial` and the newest-N `limit`.
  - Rejected: saving only what fits today (C). The explorer's additions could not become metrics.

## 1. Ownership and the data model

**Migration** (a new Prisma migration):

- `metrics.user_id`: nullable, a foreign key to `users` with `ON DELETE CASCADE`. `null` is a built-in.
- Every non-built-in row is deleted (only local dev data exists).
- `exposed` is dropped: every saved metric is available to its owner's overlays.
- Uniqueness per owner:
  - partial unique indexes on `(user_id, name)` and `(user_id, slug)` where `user_id IS NOT NULL`;
  - built-ins keep a global unique name and slug where `user_id IS NULL`.
- `slug` is required for user metrics (a check), so every saved metric is usable in templates.

**Slugs.** A user's slug may not be a built-in's (`avg_lap`, `best_lap`, `stint_avg`, `pit_time`), so `metrics.<slug>` is unambiguous in the owner's overlays: built-ins and the owner's metrics share one namespace. Format as today: `^[a-z][a-z0-9_]{0,39}$`.

**Limit.** 25 saved metrics per user (`maxPerUser`, a new `metrics` config section). The 26th is `409 limit`.

**API** (`/api/v1/metrics`, signed in):

| Route                     | Change                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                   | the built-ins and the caller's own metrics                                                                                                     |
| `POST /`                  | creates a metric owned by the caller                                                                                                           |
| `PUT /:id`, `DELETE /:id` | the caller's own metrics only; another user's is `404`, a built-in `403 builtin`                                                               |
| `POST /:id/clone`         | copies a built-in or one of the caller's own metrics to the caller, named "… (copy)" with a free slug                                          |
| `GET /:id/evaluate`       | a built-in or one of the caller's own metrics, over sessions the caller may see; `?target=mine` evaluates for the caller's car in that session |

A row's JSON gains `owned` (true for the caller's metrics) and loses `exposed`.

## 2. Saving from the explorer

**Translation** (`packages/types/src/metric-query.ts`, used by the page and checked again by the server):

| Query                                                     | Metric definition                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------- |
| `source`, `field`, `aggregation`, `p`, `filter`, `window` | the same                                                                   |
| `filter.carIdx`, `filter.driverId`                        | dropped: an alias picks who                                                |
| `sessions`                                                | dropped: a metric reads the session the overlay shows                      |
| no `axis`                                                 | `shape: 'value'`                                                           |
| `axis`                                                    | `shape: 'series'`, `groupBy: axis`, `rolling` or `cumulative`, `limit: 60` |
| `groupBy` (dimensions)                                    | not savable yet                                                            |

The reverse translation gives the query `sessions: []` (the newest session) and no car or driver filter.

**Save as metric** (explorer toolbar) opens a dialog:

- **Fields:**
  - **Name**;
  - **Slug**, derived from the name, editable, and checked as typed (format, free among the caller's metrics, not a built-in's);
  - an optional **Description**.
- **Shown in the dialog:**
  - the template paths (`metrics.<slug>.player`, `metrics.<slug>.session`);
  - a note when the query's car or driver filters will be left out.
- It saves the **draft** query in the chips.
- **A grouped query:** Save is disabled with "Grouped queries can't be saved yet". Several sessions alone do not block it.

**Editing.**

- **Edit** on the Metrics page opens `/data-explorer?metric=<id>`: the definition is translated back to a query over the caller's newest session and run.
- While a metric is open, the toolbar shows "Editing _Best lap_" with **Update metric** (the definition; name and slug unchanged) and **Save as new**. The chips change nothing until Update.
- `?metric=` and `?q=` together: `q` is the draft, `metric` the one being edited.

**Built-ins.** **Copy to mine** on the Metrics page clones one and opens the copy for editing.

## 3. Extending the metric definition

In `metrics-whitelist.utils.ts`, `metrics-validate.utils.ts` and `metrics-query.utils.ts`:

- **`first` and `last`:**
  - aggregations on `laps`, `stints` and `pit_stops`, by the source's time column: `(array_agg(v ORDER BY <time> ASC|DESC))[1]`;
  - not on sample sources, where a rolled-up session would give a bucket mean;
  - the explorer's `aggregationsFor` reads them from the metric whitelist, so the rule is in one place.
- **`cumulative: true`:**
  - series only, not with `rolling`;
  - each point is the running total, `sum(y) OVER (ORDER BY x)`, taken over the whole series before the newest-N `limit`, so the last point is the true total.
- **Series axes:**

  | Source              | `groupBy`                 |
  | ------------------- | ------------------------- |
  | `laps`              | `lap`, `stint` (as today) |
  | `stints`            | `stint` (as today)        |
  | `pit_stops`         | `lap` (new)               |
  | `car_samples`       | `lap` (new)               |
  | `telemetry_samples` | `lap` (new)               |
  - **Over samples:** a rolled-up session reads its stats rows by lap (a lap of -1 is no point), a raw session its samples, both as parts (`s`, `n`, `lo`, `hi`, `m`) under one aggregate, as values already do;
  - `rolling` over samples re-aggregates the parts across the window.

- **Kept:**
  - `partial` (the value or newest point comes from the open stint);
  - sparse series (a step with no data has no point);
  - null as no data.
  - Existing definitions compile to byte-identical SQL.
- **Validation** rejects, naming the field:
  - `cumulative` without a series or with `rolling`;
  - `first`/`last` on a sample source;
  - an axis the source does not offer.

## 4. The Metrics page

`/data-explorer/metrics`, with **Explore | Metrics** tabs in the Data Explorer's sub-header.

- **My metrics** ("3 of 25"), then **Built-in · read-only**. Each row shows:
  - the name and description;
  - the template path `metrics.<slug>.<alias>` with a copy button;
  - the shape (value, or series and its axis);
  - the value;
  - actions:
    - **Edit**, **Rename** and **Delete** on the caller's metrics;
    - **Copy to mine** on built-ins.
- **Values:**
  - each metric evaluated for the caller's car (`?target=mine`) in their live session, else their newest;
  - the header names the session ("Values: Spa · 17 Dec, your car");
  - a series shows its point count and last value, an open-stint value is starred, and no data reads "No data".
- **Rename** edits the name, slug and description, and warns that a new slug breaks templates using the old one.
- **Delete** asks first, and says that templates using the metric will show no value.
- **+ New metric** opens Explore with the default query. The empty state points to Save as metric, or to copying a built-in.
- The alias list (player, camera, ahead, behind, leader, classLeader, the driver aliases, session) is shown under the list.

## 5. Evaluation per owner and the overlay editor

**Per session and owner, in memory.**

- **Evaluators:**
  - `OverlayService` keeps one `OverlayMetrics` per **session and user** (`sessionMetrics` keyed by both), each holding the built-ins and that user's metrics;
  - all of them share the overlay-metrics pool (two connections), with today's triggers, freshness and caps.
- **Aliases** resolve from the user's own car in the session (the feed's view), not the session's player car.
- **Feeds** are keyed by view and owner, so two users in one car keep their own metrics.
- **Life cycle:**
  - an evaluator starts when an overlay or editor preview of that owner first reads the session's feed;
  - it stops when the session ends, or after 10 minutes without a read.

**The `session` alias.**

- An empty target (the whole session), evaluated once per metric.
- It joins the shared alias list (`packages/types`), so templates, the editor and the Metrics page offer it.
- A car-data field under `session` covers only the owner's cars, as the evaluate route restricts it.

**Saving reaches overlays at once.**

- The metric store tells `OverlayService` when a user's metrics change (create, update, rename, delete).
- That user's running evaluators reload their list; cached values of an edited definition are dropped by its stamp, as today.
- A renamed slug moves to its new path on the next push.

**Overlays.**

- An overlay is evaluated with its **owner's** metrics, against the owner's live session (the existing `feedFor(owner)`); with none, sample values for the same metrics.
- Templates read `metrics.<slug>.<alias>` for built-ins and the owner's metrics alike.

**The overlay editor.**

- The **Metrics** tab keeps the built-ins: shape, aliases, live value, snippet.
- **Fields** gains a **Metrics** group:
  - the overlay owner's metrics as `metrics.<slug>.<alias>` with their values now from the preview data; a click inserts the path, as for any field;
  - the list comes from `GET /api/v1/overlays/:owner/:slug/metrics` (name, slug, shape), readable by the owner and the overlay's viewers;
  - viewers see it read-only, as they see the overlay.

## 6. Errors, testing and rollout

### Errors

`MetricError`, keyed by field:

| Status | `code`      | When                                                                                  |
| ------ | ----------- | ------------------------------------------------------------------------------------- |
| 400    | `invalid`   | a bad slug, a reserved built-in slug, a grouped definition, or an invalid new field   |
| 403    | `builtin`   | editing or deleting a built-in                                                        |
| 404    | `not_found` | another user's metric, or none                                                        |
| 409    | `conflict`  | a name or slug already used among the caller's metrics (`errors.name`, `errors.slug`) |
| 409    | `limit`     | the 26th metric                                                                       |

An evaluation that fails keeps its previous value, marked stale, as today.

### Server tests (Mocha, tagged)

- **Translation:** query to definition and back, the dropped sessions and car/driver filters, value or series, a grouped query refused.
- **Validation:** each new rule names its field.
- **Compiler (exact SQL):**
  - `first`/`last`;
  - `cumulative` before the limit;
  - series by lap on pit stops and samples (raw, rolled up, `rolling` over parts);
  - existing metrics' SQL unchanged.
- **Store and handlers:** ownership on list, update, delete and clone; the limit; reserved slugs; `?target=mine`; a built-in is `403`; another user's metric is `404`.
- **`OverlayService`:**
  - keyed by session and owner;
  - each owner's aliases from their car;
  - a reload on save;
  - the idle stop;
  - the `session` alias.
- **Integration (PostgreSQL):**
  - the migration (non-built-ins deleted, two users with the same slug);
  - the new aggregations and series against hand-written SQL, a rolled-up session included;
  - the HTTP routes as two users.

### Frontend tests (Vitest)

- **The save dialog:** the slug derived and checked, the dropped-filters note, a grouped query disabled.
- **Editing:** `?metric=`, Update and Save as new.
- **The Metrics page:** list, values, rename, delete, copy, the empty state.
- **The overlay editor:** the Fields → Metrics group.

### End to end

A disposable database, the real server, Vite and Chrome, with two users bound to one simulated session:

- **Saving:** each saves a metric with the same slug from the explorer.
- **Overlays:**
  - each user's overlay shows their own values for `player` and `session`;
  - an edit reaches the overlay without a reload;
  - a viewer of a shared overlay sees the owner's metrics read-only.
- **The Metrics page** shows the values, and rename and delete work.
- Screenshots at desktop and phone width; no page errors.

### Gates

- the server's typecheck and tests;
- the frontend's typecheck and tests;
- the root lint;
- the PostgreSQL integration tests on a disposable database.

## 7. Rollout

Branch `feat/metric-builder`, one green commit per step:

1. **Ownership:** the migration, the store and API scoped to the caller, the limit config.
2. **The definition extensions** (`first`/`last`, `cumulative`, series axes) and the translation in `packages/types`.
3. **Per-owner evaluation** in `OverlayService`, the `session` alias, the reload on save.
4. **The explorer's save and edit flow.**
5. **The Metrics page.**
6. **The overlay editor's** Fields → Metrics.
7. **Docs:**
   - `contracts/metrics-api.md` and `contracts/overlays.md`;
   - the AGENTS files;
   - the notes;
   - this spec's results.

## Results

Implemented on `feat/metric-builder` as planned (seven steps plus two fixes), with `contracts/metrics-api.md` and `contracts/overlays.md` updated.

**Tests**

- Server: the store's ownership, limit, reserved slugs and clone naming; the slug and target rules; the routes as the caller (`?target=mine`, another user's metric `404`, `GET /:id`); exact SQL for `first`/`last`, `cumulative` (before the limit), pit-stop and sample series raw and rolled up, and rolling over parts, with the existing metrics' SQL unchanged; `OverlayService` per view, holder and owner (aliases from the holder's car, the holder's cars, reload of one owner only, the 10-minute idle stop, the owner's metric list); the evaluator's owner, car restriction, `session` alias and `reload()`; the editor's metrics route and `_data?overlay=`.
- Integration (PostgreSQL): the migration (a user metric deleted, the built-in kept, `exposed` gone, on a database migrated to the previous ref first); two users with one slug; the limit; `first`/`last`, running totals and a pit-stop series against hand-written SQL; sample series identical before and after a rollup; the HTTP routes as two users.
- Frontend: the save dialog (derived and checked slug, the left-out filters, refusals), saving and editing in the explorer (`?metric=`, Update, Save as new, closing), the Metrics page (sections, values, rename, delete, copy, empty state) and its model (four values at a time), the overlay editor's Fields → Metrics.

**End to end** (a fresh database, the real server, Vite and Chrome; Jane in car 0 and John in car 1 of one simulated session, through their registered clients):

- Jane saved "Best lap" as `best` from the explorer's dialog and was then editing it (`?metric=`); John saved his own `best`: both allowed.
- Each one's overlay read its holder's car: a position metric was 1.00 on Jane's (car 0) and 2.00 on John's (car 1); `session` gave the session's value.
- Jane changed her metric to `max` and pressed Update: her overlay showed it 262 ms later; John's did not change.
- Jane shared her overlay with John; his own URL of it showed his car (position 2.00) with Jane's definitions, his editor listed Jane's metrics under Fields → Metrics read-only, and he could not edit hers (`404`).
- The Metrics page showed the values for Jane's car; rename, copy (opening the copy for editing) and delete worked; no page errors; at 390 px no sideways scroll.

**Deviations**

- **Whose data:** an overlay evaluates its owner's definitions on its **key holder's** data (their session, car and car access), not the owner's live session: an overlay URL already shows its key holder's session, so the metrics now describe the same session as the rest of the overlay. The evaluator is keyed by view, holder and owner; this also fixes aliases, which came from the session's player car rather than the view's.
- **Editor data:** `GET /api/v1/overlays/_data` takes `?overlay=<owner>/<slug>` for the owner's metrics.
- **`GET /api/v1/metrics/:id`** was added, for opening a metric to edit.
- **The Metrics page** shows cards below `md` instead of the table, whose value and actions sat off-screen at phone width.
- **First read:** an overlay's evaluator starts on its first data read, so that first answer has no metrics yet (OBS polls every second, so the next has them).
