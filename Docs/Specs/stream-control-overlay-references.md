# Design: Stream Control overlay references

**Status:** Approved 2026-12-16; to be built on `feat/stream-control-overlay-references`.
**Scope:** `apps/frontend` (two reference tabs in the overlay editor, their data, inserting at the cursor) and `packages/types` (the metric alias names, moved from `apps/server`). No server behaviour change.
**Builds on:** `Docs/Specs/stream-control-overlay-editor.md` (3a: the editor, its `insert` handle, Live | Sample), `Docs/Specs/overlay-metrics.md` (metrics in overlays, aliases), `Docs/Specs/contracts/overlays.md` (`/o/_data`), `Docs/Specs/contracts/metrics-api.md` (`GET /api/v1/metrics`); the hub's `field-reference.tsx` and `metrics-panel.tsx` (`apps/hub-server/src/overlays/ui/`), ported.
**Part of:** Stream Control, project 3b, the last part of the overlay editor.

## Intent

While writing an overlay template, the user needs the names of the data fields and metrics, and what they hold right now. Two tabs beside Files list them with their live (or sample) values; a click inserts the right template snippet at the cursor.

## Non-goals

- A metrics page (create, edit, expose metrics): the tab lists what is already offered to overlays.
- Pushing overlay data over the socket: the tabs poll while open.
- Widening the side column (18rem); a one-line change if the tabs feel cramped.

## 1. The tabs and inserting

- The top side panel gets a tab row **Files | Fields | Metrics** (`role="tablist"`, `tab`, `tabpanel`; arrow keys move between tabs). Files is unchanged; Settings stays in the panel below. The chosen tab is remembered in this browser (`iengineer.overlayEditor.sideTab`). The panel keeps its height and scrolls inside itself.
- A click in Fields or Metrics inserts a snippet:
  - Preview showing: the panel switches to Editor first.
  - The open file is not text (an image, a font): the entry `index.njk` opens first.
  - The snippet goes in at the cursor, replacing a selection, through the editor handle's `insert(text)`; the cursor ends after it and the editor has the focus.
  - It is an ordinary edit: the file becomes unsaved (`●`) and the preview renders again.
  - CodeMirror still loading: the insert waits for the handle, as the error jump does.

## 2. Fields

- The tree: `OVERLAY_FIELDS` (`@iracing-engineer/types`) nested by path (the hub's `buildFieldTree`). Objects and lists are branches, closed at first; a list shows its item count (`12 items`) and its children are one item's fields (`standings[]` → `name`, `position`, …). Leaves show the name with the live value under it: numbers to 3 decimals, strings quoted, `null`, and a list's first item. The full path is the row's `title`; the description is muted under the value.
- Clicks: a leaf inserts `{{ path }}`; a field inside a list inserts a loop over the list (`{% for d in standings %}{{ d.name }}{% endfor %}`; the item is `d` for `standings` and `b` otherwise, as the hub); a list's own row has a small **loop** button inserting the loop with an empty body.
- Search above the tree filters by path or description; matching branches open, other rows hide.
- Values come from `/o/_data` (§4), following the preview's Live | Sample. Live without a session (`503 pipeline not started`): names and descriptions still show, with `No live data: start a session or switch the preview to Sample.` The server unreachable: the last values stay.

## 3. Metrics

- The list: `GET /api/v1/metrics`, the metrics with `exposed: true` and a `slug`, in the server's order (built-ins first: `avg_lap`, `best_lap`, `stint_avg`, `pit_time`). Each shows its name and slug (`best_lap`), `series` when it is one, and a row per alias with the live value from `/o/_data`'s `metrics.<slug>.<alias>`: a value metric's number to 3 decimals or its status (`no data`); a series' point count (`12 pts`).
- Aliases: the car aliases `player`, `camera`, `ahead`, `behind`, `leader`, `classLeader`, then the driver aliases `current`, `cameraDriver`. A metric read from telemetry samples (no car) offers only `player` and `current`, as the hub. Car-based metrics also offer `teammates`, the plural alias.
- Clicks: an alias inserts `{{ metrics.<slug>.<alias>.value }}` (`.points` for a series); `teammates` inserts `{% for t in metrics.<slug>.teammates %}{{ t.driver.name }}: {{ t.value }}\n{% endfor %}` (`t.points` for a series); **Insert comparison** (value metrics) inserts the hub's null-safe difference between `player` and `ahead`, which prints `—` rather than a wrong number when either has no data.
- None exposed: `No metric is offered to overlays yet. Built-in metrics are exposed by default; a metric of your own needs Expose to overlays.` The list failing: the reason and **Retry**.
- `CAR_ALIASES`, `DRIVER_ALIASES` and `TEAMMATES` (with their types) move to `@iracing-engineer/types`; the server's `aliases.ts` re-exports them and keeps its server-only parts.

## 4. Structure

| Where | Holds |
| --- | --- |
| `packages/types/src/overlays.ts` | `CAR_ALIASES`, `DRIVER_ALIASES`, `TEAMMATES`, `CarAlias`, `DriverAlias`, `Alias` |
| `services/overlays.service.ts` | `readOverlayData(source, since)`: `GET /o/_data?since=&source=` → `{ kind: 'data', data, version }`, `{ kind: 'unchanged' }` (204) or `{ kind: 'no-live' }` (503) |
| `services/metrics.service.ts` | `listExposedMetrics()`: `GET /api/v1/metrics` → `{ slug, name, series, playerOnly }[]` for the exposed ones, checked at the boundary (the full metric types stay in `apps/server`) |
| `overlay-editor/use-overlay-data.ts` | `useOverlayData(source, active)`: polls every 2 s while `active` with `since`; starts over when `source` changes; keeps the last values when offline; state `loading`, `ready`, `no-live`, `offline` |
| `overlay-editor/references.utils.ts` | pure, ported from the hub: `buildFieldTree`, `valueAt`, `formatValue`, `fieldSnippet`, `loopSnippet`, `filterTree`, `aliasesFor`, `metricSnippet`, `teammatesSnippet`, `comparisonSnippet` |
| `overlay-editor/side-tabs.tsx` | Files, Fields, Metrics as tabs, remembered |
| `overlay-editor/fields-panel.tsx`, `metrics-panel.tsx` | the two tabs |
| `overlay-editor/overlay-editor.tsx` | Live \| Sample moves up from `EditorPanel` and is shared; `insert(text)` (switch to Editor, open the entry when needed, wait for the handle) |

## 5. Testing

Frontend (Vitest):

- Utils: the tree's nesting; values (a list's first item); each snippet; search; aliases for a telemetry-only metric.
- `useOverlayData` (fake timers, stubbed request): polls every 2 s with `since`; `204`, `503` (`no-live`), a network failure (last values kept); stops when inactive; starts over on a source change.
- Tabs: click, arrow keys, remembered.
- Fields: expand, search, values, inserting a leaf and a loop, the no-live line.
- Metrics: the exposed filter; aliases (telemetry-only too); values (series, no data); inserting an alias, a series, teammates, the comparison; empty; an error and Retry.
- Page: an insert from Preview switches to Editor and calls the handle's `insert`; with an image open it opens the entry first.

Browser (headless Chrome), the overlay editor's harness plus the server's metrics routes (built-ins listed): Fields shows sample values with Sample; a click inserts at the CodeMirror cursor and the preview shows the value; Metrics lists the four built-ins; an alias inserts its snippet; no `/o/_data` request while Files shows. Screenshots at 1440 and 375 px.

Gates: the frontend's typecheck, tests and build; the server's typecheck and tests; the root lint.

## 6. Rollout

Branch `feat/stream-control-overlay-references`, one commit per step, each green:

1. The shared aliases, the two service calls, the pure utils.
2. `useOverlayData`, the tabs, inserting (Live | Sample moved up).
3. The Fields tab.
4. The Metrics tab.
5. Docs: this spec's status and results.
