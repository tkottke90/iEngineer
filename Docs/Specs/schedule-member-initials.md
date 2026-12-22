# Design: members as initials in the signup chips

**Status:** implemented 2026-12-22 on `feat/e2e-screenshots`.
**Builds on:** `Docs/Specs/schedule-signup.md` §4 (the signup list and its chips), `Docs/Specs/schedule-live-view.md` (Race Control's Schedule view, which shares the chips).
**Scope:** `apps/frontend` only.

## Intent

Each slot in the Signup panel has a Driver and a Spotter row with one button per member. With full names, four members already wrap each row onto two lines, and longer names overflow. Shown as initials in the member's colour, a row stays one line of equal keys and reads at a glance: the colour says who, the initials confirm it.

## Decisions

| Question                   | Decision                                                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The rule                   | First letter of the first word and of the last word, uppercase: Jordan Hayes → `JH`.                                                                                                 |
| Where it applies           | Everywhere the app shows a member as initials. `initials()` changes, so the schedule list's avatars, Race Control's member chips and the plan bars change with the signup chips.     |
| Two members, same initials | Left as they are. The member's colour and the full name on hover and to screen readers tell them apart; the Team panel is the colour key. `initials()` stays a function of one name. |
| What keeps full names      | The accessible name and tooltip of every chip, a locked slot's read-only line ("Driver Jordan Hayes"), the warning lines under a slot and the "You replaced…" notice.                |

## 1. The rule (`apps/frontend/src/routes/schedule/schedule.utils.ts`, `initials`)

Split the trimmed name on whitespace.

| Name             | Result | Why                                                                |
| ---------------- | ------ | ------------------------------------------------------------------ |
| Jordan Hayes     | `JH`   | first word's first letter + last word's first letter               |
| Mary Jane Watson | `MW`   | middle words are skipped                                           |
| D. User          | `DU`   | only each word's first character counts                            |
| ben              | `BE`   | one word: its first two characters, as today                       |
| (blank)          | `?`    | as today                                                           |
| Émile Zola       | `ÉZ`   | characters are taken by code point (`Array.from`), not UTF-16 unit |

The result is uppercased. Its doc comment changes from "the first two letters of their name" to the rule above.

Callers that pick it up with no change of their own: `routes/schedule/list-page.tsx` (the list's member avatars), `routes/race-control/schedule-view/member-chip.tsx` (Now / Next), `routes/race-control/schedule-view/plan-bars.tsx`.

## 2. The chips (`apps/frontend/src/routes/schedule/slot-actions.tsx`, `PositionChips`)

The editable chips (shown when the viewer may set positions and the slot is not locked):

- The button's text is `initials(m.name)`.
- `aria-label={m.name}`: the accessible name stays the full name, for screen readers and for tests that find a chip by name.
- `title` is unchanged: "Set Jordan Hayes" / "Clear Jordan Hayes".
- The button gains `min-w-10 text-center`, so every chip in a row is the same width whatever the initials.

The read-only line, for a locked slot or a viewer who cannot set positions, keeps the full name.

`PositionChips` is also used by Race Control's Schedule view (`routes/race-control/schedule-view/slot-list.tsx`), which changes with it.

## 3. Tests and screenshots

- `schedule.utils.test.ts`: the cases in §1's table.
- Any developer test that reads a member's name from a chip's text is changed to find the chip by its accessible name; tests that already find chips by role and name need no change.
- `apps/frontend/e2e/Screenshots/003-SchedulePlannerScreenshots.ts` checks slot 5's text for "Jordan Hayes". It instead checks that slot 5's Driver group (`group` "Driver, slot 5") has the **Jordan Hayes** button pressed.
- `npm run e2e:screenshots` retakes `Docs/screenshots/`, so the Planner images show the new chips; they are looked at before they are committed.
- Gates: `npm test -w apps/frontend`, `npm run typecheck -w apps/frontend`, `npm run lint`.

## Out of scope

Disambiguating clashing initials, and showing initials anywhere a full name is shown today.
