# Design: Stream Control overlay utilities

**Status:** Approved 2026-12-16; to be built on `feat/stream-control-overlay-utilities`.
**Scope:** `packages/types` (a catalogue of template utilities), `apps/server` (a new `hms` filter and a drift test), `apps/frontend` (a Utility tab in the overlay editor, context-aware inserting, autocomplete from the catalogue).
**Builds on:** `Docs/Specs/stream-control-overlay-references.md` (the Fields and Metrics tabs, inserting), `Docs/Specs/stream-control-overlay-editor.md` (the editor), `Docs/Specs/overlays.md` §5.3 (template filters).

## Intent

Users who do not know Nunjucks need its tags, filters, tests and functions, and the app's own filters, within reach: a Utility tab beside Metrics lists them by group, each with a tooltip, and a click inserts a working snippet at the cursor. The app also gains an `HH:mm:ss` filter, `hms`.

## Non-goals

- A search box in the tab (groups collapse instead).
- Changing the hub's (`apps/hub-server`) filters: it is being replaced.
- Teaching Nunjucks beyond a one-line description and an example per entry.

## 1. The Utility tab

A fourth side tab: **Files | Fields | Metrics | Utility** (remembered like the others). Entries come from the shared catalogue (§3): no server data, no polling.

Groups, each a collapsible section (a heading button with ▸/▾ and its count; closed at first; open sections remembered in this browser, `iengineer.overlayEditor.utilityGroups`), in this order:

| Group | Entries |
| --- | --- |
| App filters | `laptime`, `duration`, `hms`, `gap`, `fixed`, `ordinal`, `pos`, `initials` |
| Tags | `if` / `elif` / `else`, `for` (with `else`), `set` (and its block form), `macro`, `call`, `include`, `import`, `from … import`, `extends`, `block`, `filter`, `raw`, `verbatim`, `{# comment #}`, `{%- -%}` (whitespace control) |
| Loop variables | `loop.index`, `loop.index0`, `loop.revindex`, `loop.revindex0`, `loop.first`, `loop.last`, `loop.length` |
| Tests (`is …`) | `defined`, `undefined`, `none`, `number`, `string`, `odd`, `even`, `divisibleby`, `equalto`, `sameas`, `lower`, `upper`, `iterable`, `mapping`, `callable`, `truthy`, `falsy` |
| Filters | Nunjucks' built-ins: `abs`, `batch`, `capitalize`, `center`, `default`, `dictsort`, `dump`, `escape`, `first`, `float`, `forceescape`, `groupby`, `indent`, `int`, `join`, `last`, `length`, `list`, `lower`, `nl2br`, `random`, `reject`, `rejectattr`, `replace`, `reverse`, `round`, `safe`, `select`, `selectattr`, `slice`, `sort`, `string`, `striptags`, `sum`, `title`, `trim`, `truncate`, `upper`, `urlencode`, `urlize`, `wordcount` |
| Functions | `range`, `cycler`, `joiner` |

Each entry is a button showing its name and a short signature (`round(precision, method)`); its `title` tooltip is a one-line description and an example (`Rounds a number. 3.4567 | round(2) → 3.46`). A line at the top: `Click to insert at the cursor; hover for what it does.`

## 2. Inserting

Each entry has two templates (§3): `inTag`, used when the cursor is inside `{{ … }}` or `{% … %}` (the editor's `inNunjucksTag` on the text before the cursor), and `outside`, used elsewhere. Placeholders are `[[name]]`; `[[selection]]` is the selected text.

| Entry | `inTag` | `outside` |
| --- | --- | --- |
| filter `round` | ` \| round([[2]])` | `{{ [[value]] \| round(2) }}` |
| app filter `hms` | ` \| hms` | `{{ [[value]] \| hms }}` |
| tag `if` | none (tags go outside) | `{% if [[condition]] %}[[selection]]{% endif %}` |
| test `number` | ` is number` | `{% if [[value]] is number %}[[selection]]{% endif %}` |
| `loop.index` | `loop.index` | `{{ loop.index }}` |
| function `range` | `range([[0]], 10)` | `{% for i in range([[0]], 10) %}[[selection]]{% endfor %}` |

Expanding: `[[selection]]` becomes the selected text (selecting markup and clicking `if` wraps it), or an empty line with none; the first other placeholder ends up selected, so typing replaces it; with none, the cursor goes after the insert. An `inTag` template starting with a space drops it when the text before the cursor already ends in one.

The editor handle gains `insertTemplate(choose)`: it reads the cursor's context, takes the template `choose` returns, expands it and selects the placeholder, in one change (one undo step). The expansion is a pure function, `expandTemplate(template, selection)`. The rest is as in 3b: from Preview it switches to the editor, with an image open it opens the entry first, it waits for CodeMirror, and the file becomes unsaved.

## 3. The catalogue, `hms`, and the drift test

`packages/types/src/overlay-utilities.ts`, beside `overlay-fields.ts`:

```ts
export type UtilityGroup = 'app-filters' | 'tags' | 'loop' | 'tests' | 'filters' | 'functions';
export const UTILITY_GROUPS: readonly { id: UtilityGroup; label: string }[]; // display order
export interface OverlayUtility {
  group: UtilityGroup;
  name: string; // round, if, loop.index
  signature: string; // round(precision, method)
  description: string; // the tooltip's first line
  example: string; // 3.4567 | round(2) → 3.46
  inTag: string | null; // inside {{ }} / {% %}; null: tags only go outside
  outside: string;
  /** App filters only: run by the drift test. */
  check?: { input: unknown; args?: unknown[]; output: string };
}
export const OVERLAY_UTILITIES: readonly OverlayUtility[];
```

The `hms` filter, in `apps/server/src/entities/overlays/browser/filters.js` (the one implementation, served to browsers as `/o/_filters.js`): `3725` → `01:02:05`, `59.9` → `00:00:59`; hours always shown, at least two digits, past 99 rather than wrapping; missing or negative → `—`. Added to `FILTERS`; typed in `filters.d.ts`; documented in `Docs/Specs/overlays.md` §5.3.

The drift test (the server's filter tests): the App filters group names exactly the filters in `FILTERS`; each app filter's `check` runs (`hms(3725)` is `01:02:05`), so its example is true.

The editor's autocomplete (`cm.ts`): its hard-coded `FILTERS` list goes; completion after `|` offers every filter in the catalogue (the app's and Nunjucks'), each with its description.

## 4. Testing

- Server (Mocha): `hms` (hours/minutes/seconds, under a minute, past 99 hours, zero, negative, `null`, a string); the drift test.
- Shared types: the catalogue's shape (names unique within a group, every `[[` closed, every group labelled).
- Frontend (Vitest): `expandTemplate` (placeholder selected, selection filled or an empty line, no placeholder, the space before a filter); `insertTemplate` on a real CodeMirror view (inside `{{ x }}` uses `inTag`, outside uses `outside`, a selection wrapped, the placeholder selected, one undo); autocomplete from the catalogue (`hms` offered); the Utility tab (groups closed then opened and remembered, name and signature, the tooltip in `title`, a click inserts that entry); the page (the fourth tab; an insert from Preview switches to the editor).
- Browser (headless Chrome, the harness): `hms` with no selection inserts `{{ value | hms }}` with `value` selected, typed over with a field; the cursor inside `{{ meta.dataVersion }}`, `round` gives ` | round(2)`; a selected line wrapped by `if`; the preview (Sample) renders the `hms` output; a tooltip read from `title`. Screenshots at 1440 and 375 px.

Gates: the frontend's typecheck, tests and build; the server's typecheck and tests; the root lint.

## 5. Rollout

Branch `feat/stream-control-overlay-utilities`, one commit per step, each green:

1. The `hms` filter, the catalogue, the drift and catalogue tests.
2. `expandTemplate`, `insertTemplate`, autocomplete from the catalogue.
3. The Utility tab and its wiring.
4. Docs: `overlays.md` §5.3 (`hms`); this spec's status and results.
