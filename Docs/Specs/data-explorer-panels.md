# Design: Data Explorer panels

**Status:** Implemented 2026-12-24 (see Results).
**Scope:** `apps/frontend`: the Data Explorer's Metrics page (`routes/data-explorer/metrics-page.tsx`) and Reference page (`reference-page.tsx`).

**Builds on:** `data-reference.md` (the Reference page), `metric-builder.md` §4 (the Metrics page). The panel style is the schedule pages' (`routes/schedule/setup-panels.tsx`).

## Intent

On both pages the content sits directly on the textured page background: headings, tables, prose and the index. The light text is hard to read there. Put the content in `ht-plate` panels, which have a solid fill, as the schedule pages do.

## Non-goals

- The Explore page and the metric field page (`/metrics/:id`).
- A new shared `Panel` component or a second panel style. The schedule pages use the `ht-plate` and `ht-plate-title` classes directly, and these pages do the same.
- New CSS.

## Metrics page

- "My metrics · N of 25" and "Built-in · read-only" are each a `<section class="ht-plate p-4">`. The `<h2>` becomes an `ht-plate-title`; the table or the empty-state text is inside the panel.
- The alias footnote ("Aliases: … | \* the open stint, still changing") is a slim panel of its own.
- The loading text and the error and alert lines stay unpaneled; they are short and transient.
- Phone (below `md`): each metric is already an `ht-plate` card. A plate inside a plate is too heavy, so below `md` the section panel is a title over the cards without its own fill (`max-md:` utilities on the section). The final look is settled when seen in the browser.

## Reference page

One panel per entry:

| Entry                                                | Panel                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Index nav                                            | one plate, still sticky from `md`                                                     |
| Source                                               | one plate: title, description, written/kept text, field table (phone cards unchanged) |
| Building a query: Groups, Axes, Aggregations, Layers | one plate each, with its title                                                        |
| Concept                                              | one plate each; the `border-l-2` quote style is dropped                               |
| Overlay group (`metrics`, …)                         | one plate each, with its table; the metrics alias note stays inside                   |

- The search input is unchanged (it has its own surface).
- Each section's heading (Sources, Building a query, Concepts, Overlay fields) stays on the background as a small label above its panels.
- Anchor ids (`sourceAnchor`, `fieldAnchor`, `conceptAnchor`, `building-*`, `overlay-*`) move onto the panel element and keep their values, so links and `scrollIntoView` work as before.
- "Try it" links and the phone field cards are unchanged, except that a card inside a source panel follows the same no-nested-plate rule as on the Metrics page.

## Testing

- The existing `metrics-page.test.tsx` and `reference-page.test.tsx` query by role and label and should pass unchanged; run them.
- Add a check that the sections render as panels and that anchor ids still resolve to an element.
- Check both pages in the browser at desktop and phone width, in the real theme.

## Results

Both pages use `ht-plate` panels as specified, with a local `PANEL` constant in each file.

- **Phone:** the spec left "no fill below `md`" open. `ht-plate` draws its fill in pseudo-elements, so it cannot be turned off per breakpoint without new CSS. The phone cards (metrics, and fields in a source) drop `ht-plate` instead and become divided rows inside their section's panel, so no plate nests in another.
- Tests added: the Metrics lists, and the Reference index, sources, building-a-query groups, concepts and overlay groups, render as `ht-plate` elements that keep their anchor ids.
- Not yet checked by eye in the browser at desktop and phone width.
