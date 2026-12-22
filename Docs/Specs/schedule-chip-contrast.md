# Design: member colours meet WCAG 2.1 AA

**Status:** implemented 2026-12-22 on `feat/e2e-screenshots`.
**Builds on:** `Docs/Specs/schedule-core.md` §1 (the member palette), `Docs/Specs/schedule-member-initials.md` (initials on the chips).
**Scope:** `apps/frontend` (the chips, avatars, member chip and plan bars), and a palette test in `apps/server`.

## Intent

Every member has a colour from a 12-colour palette (`apps/server/src/utils/schedule-colours.utils.ts`), drawn behind or around their initials in four places: the signup chips, the schedule list's roster avatars, Race Control's member chip (Now / Next) and the Plan vs forecast bars. This review checks each against WCAG 2.1 AA and records the rules that keep it there.

## Criteria

- **1.4.3 Contrast (minimum):** text at least 4.5:1. The chips' initials are 12 px bold, which is not large text.
- **1.4.11 Non-text contrast:** a chip's outline, a Team panel dot, a bar's edge at least 3:1 against what is next to it.
- **1.4.1 Use of colour:** a member is never told apart by colour alone: initials are on every chip and bar, and the full name is each chip's accessible name and tooltip.

The surfaces are the theme's (`@tkottke90/theme-hexagon-tactical`): panels shade from `#1c1c1c` to `#151515`, text `#e4e4e4`, muted text `#9a9a9a`, void `#0d0d0d`.

## Findings and fixes

| Where                                            | Found                                                                                                                                                                        | Fix                                                                                                                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selected signup chip, roster avatar, member chip | `text-black` is not a class: `index.css` clears Tailwind's colours (`--color-*: initial`), so the initials inherited the light page text: **1.03–2.18:1** on all 12 colours. | `text-void`: **7.03–14.88:1** on every colour (AAA). The member chip's grey stand-in for someone off the roster (`--color-border`, `#4a4a4a`) keeps light text (`text-text`, about 7:1). |
| Plan bars' labels                                | `fill-black`, likewise not a class; the labels were dark only because SVG's default fill is black.                                                                           | `fill-void`.                                                                                                                                                                             |
| Plan bars, driven slots                          | The whole bar, label included, faded to 55 %: labels **2.92–5.14:1**, 9 of 12 colours failing. A faded fill leaves no single label colour at 4.5:1 on all 12.                | Driven bars keep their full colour with diagonal stripes (`void` at 35 %), and the label sits on a plain patch of the colour. The legend reads "Striped: driven".                        |
| Plan bars under an incident                      | Incidents (30 % `danger-500`) were drawn over the labels: as low as **4.25:1**.                                                                                              | Labels are drawn in a layer after the incidents.                                                                                                                                         |
| Your own slot's tint                             | `bg-brand-500/15` brought muted text (unselected chips, slot times, the Driver / Spotter labels) to **4.40:1**.                                                              | `bg-brand-500/10`, in the signup list and Race Control's running slot: muted text 4.94:1, every chip outline 5.03:1 or more.                                                             |
| Chip outlines, Team panel dots                   | 6.16:1 or more on the panels: passes.                                                                                                                                        | None.                                                                                                                                                                                    |
| Unselected chip initials (muted)                 | 6.06:1 on the panels: passes.                                                                                                                                                | None.                                                                                                                                                                                    |

## Keeping it

- `schedule-colours.utils.test.ts` checks every palette colour: 4.5:1 or more under `#0d0d0d` initials, and 3:1 or more against `#151515` and `#1c1c1c`. A colour added to the palette must pass both, so it must be light; the frontend relies on that by drawing initials in `void` on any member colour.
- A colour on top of a member colour (a tint, an overlay, an opacity) lowers the label's contrast: check it before adding one.

## Out of scope

The Generate page's plan bar has no text on its segments (each slot's driver is in its tooltip and the candidate's Drivers table), and the Data Explorer's chart colours are not member colours.
