# Design: one Team panel in place of Roster, Team totals and Progress

**Status:** implemented 2026-12-20 on `feat/schedule-team-panel`, merged into `feat/endurance-schedule`.
**Scope:** `apps/frontend` only: the schedule page (`/schedule/:id`). The server, the API, `checkPlan` and the `ScheduleSetup` model are unchanged.
**Amends:** `Docs/Specs/schedule-core.md` §3 (Roster panel) and `Docs/Specs/schedule-signup.md` §4 (the totals and progress panels).
**Follows:** the other schedule drawers (`schedule-my-settings.md`, `schedule-setup-drawer.md`, `schedule-history-drawer.md`), whose `Drawer` this reuses.

## Intent

Three panels list every member who has joined: Roster (left column), Team totals and Progress (right column). On a page with little room to spare that is the same list three times. They become one compact Team panel, where Team totals is now, with a drawer for the detail and the owner's Remove.

## Decisions

| Question                     | Decision                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| What a member's line shows   | Chip and name, stints driven and spotted, and the progress tag.                         |
| Where the caller's laps go   | One line under the table: the caller's projected laps against the fair share (SU5).     |
| What moves to the drawer     | Laps and target per member, the owner's Remove, and the notes the three panels carried. |
| How the drawer lists members | One card per member, not a table: seven columns do not fit a phone (M6).                |
| Warnings                     | Stays its own panel: it lists problems, not members.                                    |

## 1. The panel (`TeamPanel` in `routes/schedule/team-panels.tsx`)

"Team", in the right column after "My availability & preferences" and before Warnings. **Details** sits in the title row (`Panel`'s `action`) for everyone and opens the drawer.

**Table** (`aria-label="Team"`), the caller first and then the roster in join order (`youFirst`, as today):

| Column   | Shows                                                                      |
| -------- | -------------------------------------------------------------------------- |
| Member   | The colour chip and name, "(you)" for the caller, "Owner" for the owner.   |
| Drive    | Stints driven (`totals[].driving`).                                        |
| Spot     | Stints spotted (`totals[].spotting`).                                      |
| Progress | The tag: Done, Partly or Not started (`PROGRESS_LABELS`, `progressState`). |

**The caller's line** (SU5), under the table:

- with a fair share: "You: 126 laps · fair share 42 each", from the caller's `projectedLaps` (`lapsText`) and `fairShare.laps`;
- without one: "Set the duration and planned lap time to see the fair share."

Everything reads `setup.check` (`checkPlan`), so it follows every tap.

## 2. The drawer (`TeamDrawer` in `routes/schedule/team-panels.tsx`)

A `Drawer` (`components/drawer.tsx`) titled "Team". ✕, Escape and a backdrop click close it at once; it edits nothing, so there is no footer.

**One card per member** (`ul aria-label="Members"`), the caller first:

- chip, name, "(you)" and "Owner";
- **Remove** at the right for the owner (`can.removeMember`), on every member but the owner, labelled `Remove {name}`;
- "Drives 3 · Spots 1 · 126 laps · Target 3", with "No target" when unset and laps as `lapsText` gives them;
- the progress tag.

**Remove** asks first in a `ConfirmDialog`, with today's wording (`removalText`): "Remove Ben?", "This clears the 2 positions Ben holds. Their availability and preferences for this schedule go too. They can rejoin with the link." Confirming removes (`setup.removeMember`); the drawer stays open without that member.

**Notes** at the foot, moved from the three panels:

- the fair share: "Fair share: 42 laps each. The roster count (3) stands in until the session reports its drivers.", or the sentence above without one;
- "Done is a position held, with availability and preferences set.";
- "Drivers join by opening the team link. A removed driver can rejoin with it."

**Live:** the cards read `setup.check` and `d`, so they change while the drawer is open.

## 3. Code

- `team-panels.tsx`:
  - `TeamPanels({ setup, d })` renders `TeamPanel`, then `WarningsPanel` (unchanged).
  - `TeamPanel` and `TeamDrawer` as above; `Chip` gains the "Owner" mark.
  - `TotalsPanel` and `ProgressPanel` are removed.
- `setup-panels.tsx`: `RosterPanel` is removed; its remove confirmation and `removalText` move to `TeamDrawer`.
- `setup-page.tsx`: the left column is Setup, then Share.

## 4. Testing (Vitest)

`team-panels.test.tsx` (new), mounting `TeamPanels` with `ScheduleSetup` and a stub API, as the other panel tests do:

- **Panel:**
  - rows the caller first, with drive and spot counts and the progress tags;
  - "(you)" and "Owner" on the right rows;
  - the caller's laps against the fair share, and the sentence without a fair share;
  - Details for a member too.
- **Drawer:**
  - a card per member with laps and target, "No target" when unset;
  - Remove for the owner only, never on the owner's own card;
  - Remove asks, and confirming calls `removeScheduleMember(4, userId)`;
  - ✕ closes it.
- **Warnings:** still rendered after Team, with their rule links.

`setup-page.test.tsx`:

- the left column holds Setup, then Share;
- the owner's Remove is found in the Team drawer; a member sees none;
- "says how many positions removing a driver clears" opens the drawer first.

## 5. Rollout

One branch, `feat/schedule-team-panel`, from `feat/endurance-schedule`, merged back into it with `--no-ff` so it lands in #40. It also adds:

- a Deviations note to `Docs/Specs/schedule-core.md`: §3's Roster panel is now the Team panel's drawer, where the owner removes members;
- a Deviations note to `Docs/Specs/schedule-signup.md`: §4's Team totals and Progress panels are one Team panel. Its rows show stint counts beside the progress tag. SU14's "no counts of positions" defines what progress measures, and the totals already showed every member's counts, so nothing new is shown;
- a line to the Schedules notes in `apps/frontend/AGENTS.md`: the Team panel (`TeamPanel`) summarises members, and `TeamDrawer` holds laps, targets, the notes and the owner's Remove.

## Results

- `team-panels.tsx`: `TeamPanel` (the table and the caller's laps line, with Details) and `TeamDrawer` (the member cards, Remove with its confirmation, the notes), then `WarningsPanel`, unchanged. `TotalsPanel` and `ProgressPanel` are gone.
- `setup-panels.tsx`: `RosterPanel` is gone; `removalText` moved to `team-panels.tsx`.
- `setup-page.tsx`: the left column is Setup, then Share.
- Tests: `team-panels.test.tsx` (the panel, the drawer, Remove, the warnings after Team); the page and signup tests read the Team table and open the drawer for Remove. The page's column test now reads the page grid's own columns: it had been matching every grid's children, so its right-column check passed on an empty list.
