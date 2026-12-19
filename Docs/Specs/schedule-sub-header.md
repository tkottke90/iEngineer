# Design: schedule pages' sub-header

**Status:** implemented 2026-12-19 on `feat/schedule-sub-header`, merged into `feat/endurance-schedule`.
**Scope:** `apps/frontend` only: `/schedule` and `/schedule/:id`.
**Amends:** `Docs/Specs/schedule-core.md` §3 (The list, Setup). The other specs are unchanged.

## Intent

The schedule pages put their title, breadcrumb and page actions in panels inside the content. The rest of the app puts them in `AppLayout`'s sub-header, the fixed row under the main header (Stream Control, Data Explorer, Race Control, Preferences, Home). Both schedule pages move them there.

## Decisions

| Question                                      | Decision                                                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Which actions go in the schedule's sub-header | The owner's Draft / Signup open / Final buttons, and Copy and Delete. The status banner and its next-step button stay in the content. |
| The schedule list                             | Same pattern: its title, count, filters and "+ New schedule" move to the sub-header.                                                  |
| Where the owner edits the name                | The first field of the Setup panel. The breadcrumb shows the name as text for everyone.                                               |
| How the sub-header is built                   | A shared `ScheduleLayout`, as Stream Control, Data Explorer and Preferences each have their own layout component.                     |

## 1. `ScheduleLayout` (`routes/schedule/schedule-layout.tsx`)

```ts
interface ScheduleLayoutProps {
  /** An item with `href` is a link; the last item without one is the current page. */
  crumbs: { label: string; href?: string }[];
  /** A status tag after the breadcrumb, as `statusState` gives it. */
  tag?: { label: string; state: 'on' | 'off' };
  /** The page's actions, at the right end. */
  actions?: ComponentChildren;
  children?: ComponentChildren;
}
```

- It renders `AppLayout` with a sub-header holding:
  - the breadcrumb: a `nav` labelled "Breadcrumb", items separated by "/". Items with `href` are links; a last item without one is plain text with `aria-current="page"`;
  - the tag, when given (`ht-tag` with `data-state`);
  - the actions, pushed right (`ml-auto`) and wrapping onto their own row when the width runs out.
- It adds an `h1` for screen readers only, naming the current item ("Schedules", or the schedule's name), as the other layouts do. The breadcrumb's text is not a heading.

## 2. The schedule page (`/schedule/:id`)

**Sub-header:**

- Breadcrumb "Schedules / {name}"; "Schedules" links to `/schedule`.
- The status tag (`STATUS_LABELS`, `statusState`).
- Actions:
  - for the owner, the Draft / Signup open / Final buttons (`aria-pressed` on the current one), shown when `can.setStatus`;
  - Copy (`can.copy`) and Delete (`can.delete`), after the status buttons, with a divider between when both groups show. Delete still asks first in a `ConfirmDialog`, and Copy still opens the copy.
- While the schedule loads, or when it cannot load: the breadcrumb is "Schedules" alone, still a link back to the list, with no tag or actions.

**Content:**

- Removed:
  - the header section (`Header` in `setup-page.tsx`);
  - the "← Schedules" link;
  - the "Schedule" panel with Copy and Delete (`OwnerPanel` in `setup-panels.tsx`).
- The **Setup panel** gains a **Name** field first, a `TextField` like Event:
  - required: an empty value puts the saved name back;
  - at most `SCHEDULE_LIMITS.nameLength` characters;
  - its save error shows under it, and it is keyed on its saved value and failed saves like the other fields;
  - read-only without `can.editSetup`.
- Unchanged at the top of the content: the status banner with its next-step button, the overwritten-change notices, and the action error line.

## 3. The schedule list (`/schedule`)

**Sub-header:**

- Breadcrumb "Schedules" (the current item, so not a link).
- The count, as now ("4 in use or planned · 2 completed").
- The status filters with their counts, kept in `?status=`.
- "+ New schedule" at the right end.

**Content:** the header section (`ht-plate`) goes. The new-Draft notice and the list stay.

## 4. Phone (M6, M7)

The sub-header wraps: the actions drop to a second row under the breadcrumb. The list's filter row scrolls sideways (`overflow-x-auto`) rather than wrapping into several rows, so the sub-header stays at most two rows tall. Buttons keep their sizes. The list must still work by touch at 390 px (M6).

## 5. Testing (Vitest)

- `schedule-layout.test.tsx`: the crumbs (links, the current item with `aria-current`, the separator), the tag, the actions, and the screen-reader `h1`.
- `setup-page.test.tsx`, updated:
  - the name is edited in the Setup panel and saves as before;
  - the status buttons, Copy and Delete are in the sub-header, and Delete still asks first;
  - a member sees the breadcrumb and tag but none of the owner's actions;
  - a schedule that fails to load shows "Schedules" alone, as a link to the list.
- `list-page.test.tsx`, updated: the filters, the count and "+ New schedule" are in the sub-header; the filter URL and counts behave as before.

## 6. Rollout

One PR on a branch from `feat/endurance-schedule`, merged back into it so it lands in #40. It also:

- adds a deviation note to `Docs/Specs/schedule-core.md` (its §3 put the name input and status buttons in a header, and Copy and Delete in a panel), linking this spec;
- adds a line to the Schedules section of `apps/frontend/AGENTS.md`: the schedule pages' title, breadcrumb and page actions live in `ScheduleLayout`'s sub-header.

## Results

- `routes/schedule/schedule-layout.tsx` (`ScheduleLayout`) and `schedule-actions.tsx` (Copy and Delete, moved from the removed Schedule panel).
- `setup-page.tsx`: the sub-header carries the breadcrumb, the status tag, the status buttons, Copy and Delete; the in-page header and "← Schedules" link are gone. A refused Copy reports through the page's action error line.
- `setup-panels.tsx`: the Setup panel's first field is the name.
- `list-page.tsx`: the count, the filters (one row that scrolls sideways) and "+ New schedule" are in the sub-header.
- Tests: `schedule-layout.test.tsx`, and sub-header cases in the setup and list page tests, whose `AppLayout` stand-in now renders the sub-header.
