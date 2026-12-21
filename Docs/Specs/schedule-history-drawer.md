# Design: the schedule's history, the newest 3 in the panel and the rest in a drawer

**Status:** implemented 2026-12-20 on `feat/schedule-history-drawer`, merged into `feat/endurance-schedule`.
**Scope:** `apps/frontend` only: the History panel on the schedule page (`/schedule/:id`). The server, the API and the `ScheduleSetup` model are unchanged.
**Amends:** `Docs/Specs/schedule-undo-live.md` §3 (History panel).
**Follows:** `Docs/Specs/schedule-my-settings.md` and `schedule-setup-drawer.md`, whose `Drawer` this reuses.

## Intent

The History panel lists every change group it has loaded, each with Undo and Restore to here, and "Show more" adds older pages into the panel itself. On a busy schedule it grows taller than the rest of the page. The panel shrinks to the newest 3 changes, with Undo kept for a quick race-day fix, and the full history moves into a drawer.

## Decisions

| Question                       | Decision                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| What the panel's 3 lines carry | Who, what and when, the tags, and Undo. Restore to here is only in the drawer.                                                 |
| What the drawer lists          | Every loaded group, the newest 3 included, with Undo, Restore to here, and Show more. It is the whole history, not "the rest". |
| How the drawer closes          | ✕, Escape and the backdrop close it at once: it edits nothing, so there is nothing to discard and no footer.                   |
| How the lines are built        | One `HistoryLine` with a `compact` form for the panel, so a change is rendered the same way in both places.                    |

## 1. The panel (`HistoryPanel` in `routes/schedule/history-panel.tsx`)

"History", in the right column as now.

- **Lines:** the newest 3 groups (`setup.groups` sliced to 3), as `HistoryLine` in its compact form:
  - the sentence, who and when, as today (`groupText`, `updatedLabel`);
  - the "Undone by" and "Overwritten by" tags, as today;
  - Undo, on a group that can ever be undone (`canEverUndo`), disabled with `undo.reason` under it when the server says no. It never asks first.
  - No Restore to here.
- **All history:** a button in the title row (`Panel`'s `action`), shown when more than 3 groups are loaded or the server has older ones (`setup.hasMoreChanges`). It opens the drawer.
- **Show more** leaves the panel.
- **Live:** the panel reads `setup.groups`, so a change arriving takes the top line and the oldest of the 3 drops off the panel (it stays in the drawer).
- **Errors:** a refused Undo shows the server's message at the top of the panel, as now.

## 2. The drawer (`HistoryDrawer` in `routes/schedule/history-panel.tsx`)

Opened by All history; a `Drawer` (`components/drawer.tsx`) titled "History".

- **Lines:** every loaded group, newest first, as `HistoryLine` in its full form: the sentence, the tags, Undo and, for a member until the schedule is Completed (`can.setPosition`), Restore to here.
- **Show more** at the end of the list while `setup.hasMoreChanges`, paging back with `loadMoreChanges` as the panel does today. Pages land through `mergeGroups`, so a group is listed once.
- **Restore to here** asks first, from inside the drawer, as today: "Restore the signup?", "Put every driver and spotter position back to how it was after this change? You can undo this." Confirming restores; the drawer stays open and shows the new restore group at the top.
- **Undo** acts at once, as in the panel; a refusal shows the server's message at the top of the drawer.
- **Closing:** ✕, Escape and a backdrop click close it at once. No footer.
- **Live:** the drawer reads `setup.groups`, so changes keep arriving at the top while it is open.

## 3. Code

- `history-panel.tsx`:
  - `HistoryLine` gains `compact?: boolean`; compact leaves out Restore to here (its `onRestore` becomes optional).
  - `HistoryPanel` renders the 3 compact lines and the All history button, and `HistoryDrawer` while it is open.
  - `HistoryDrawer({ setup, d, onClose })` renders the full lines, Show more, its own Undo error line and the restore `ConfirmDialog`.
  - `useUndo(setup)` returns `{ undo, error }`: the panel and the drawer each call it, so each reports its own refusal the same way.
- `setup-page.tsx`: unchanged; it still renders `HistoryPanel`.

## 4. Testing (Vitest)

`history-panel.test.tsx` (new), mounting `HistoryPanel` with `ScheduleSetup` and a stub API, as the other panel tests do:

- **Panel:**
  - with 5 groups, only the newest 3 lines show;
  - no Restore to here in the panel;
  - Undo sends the undo for its group, and a refusal shows the message;
  - All history is hidden with 3 groups or fewer and no older page, and shown with 4, or with 3 and an older page.
- **Drawer:**
  - All history opens it with every loaded group, each with Restore to here;
  - Show more fetches the older page and lists it once;
  - Restore asks first, and confirming calls the restore;
  - a group arriving while it is open shows at the top;
  - ✕ closes it.

The history cases in `setup-page.test.tsx` that click Restore to here or Show more in the panel move to the drawer tests.

## 5. Rollout

One branch, `feat/schedule-history-drawer`, from `feat/endurance-schedule`, merged back into it with `--no-ff` so it lands in #40. It also:

- adds a Deviations note to `Docs/Specs/schedule-undo-live.md`: §3's History panel listed every group with Show more and Restore to here; it now shows the newest 3 with Undo, and the full history is in a drawer;
- adds a line to the Schedules notes in `apps/frontend/AGENTS.md`: the History panel shows the newest 3, and `HistoryDrawer` holds the full history with Restore and Show more.

## Results

- `history-panel.tsx`: `HistoryPanel` shows the newest 3 groups as compact `HistoryLine`s (Undo, no Restore) with All history in the title row; `HistoryDrawer` lists every group with Undo, Restore to here (and its confirmation) and Show more. `useUndo` gives each surface its own refusal line.
- The drawer's list is labelled "All history", so the panel's `ul[aria-label="History"]` stays unique on the page.
- Tests: `history-panel.test.tsx` (the panel and the drawer); the page test that restored from the panel now checks that a join line has no buttons there.
