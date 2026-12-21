# Design: the schedule's setup and rules, summarised and edited in a drawer

**Status:** implemented 2026-12-19 on `feat/schedule-setup-drawer`, merged into `feat/endurance-schedule`.
**Scope:** `apps/frontend` only: the schedule page (`/schedule/:id`) and the `ScheduleSetup` model. The server and the API are unchanged.
**Amends:** `Docs/Specs/schedule-core.md` §3 (Setup panel, Rules panel, fields that save as you go) and `Docs/Specs/schedule-signup.md` §4 (the Rules panel's breaks).
**Follows:** `Docs/Specs/schedule-my-settings.md`, whose `Drawer` and draft pattern this reuses.

## Intent

The schedule's setup and rules are set once and rarely change, but today they take two tall panels of controls: Setup in the left column and Rules in the right. They become one compact summary panel, with an Edit button that opens a drawer holding the controls. Edits are a draft, saved together. The space goes to what changes often: the signup list, the team panels and the history.

## Decisions

| Question                      | Decision                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| What moves into the drawer    | The setup fields and the three rule values, in one drawer.                                                                                  |
| How changes are saved         | A draft with Save and Cancel, as in the My availability drawer. Save sends one `PATCH /schedules/:id` with only the changed fields.         |
| Where each rule's breaks show | In the Setup summary, under each rule. The Rules panel goes, and the team panels' warning links point at the rule rows in Setup.            |
| How rules read in the summary | One sentence per rule with its value in it. It is the rule's plain-language description, which must appear wherever the rule appears (RL4). |
| How the drawer is built       | The existing field components (`setup-fields.tsx`), whose `onCommit` writes to the draft instead of saving. No second set of controls.      |

## 1. The summary panel (`SetupPanel` in `routes/schedule/setup-panels.tsx`)

"Setup", in the left column where it is now, above Share and Roster. **Edit** sits in the title row (`Panel`'s `action`) and shows only when `can.editSetup` (the owner, and not a Completed schedule). Everyone sees the summary.

**Setup rows**, as a definition list:

| Row      | Shows                                                                                       |
| -------- | ------------------------------------------------------------------------------------------- |
| Event    | The event, or "None".                                                                       |
| Starts   | The start in local time (`startText`), or "Not set".                                        |
| Duration | `durationText`, or "Not set".                                                               |
| Stints   | "90 min · 16 stints cover the race"; "90 min" alone while there are no slots; or "Not set". |
| Lap time | `lapTimeText`, or "Not set".                                                                |
| Off plan | "15 min from the plan (17% of a stint)", or "15 min from the plan" without a stint length.  |
| Repairs  | "Stops over 3 min · alerts on" or "· alerts off".                                           |

The name is not a row: the sub-header's breadcrumb shows it. It is edited in the drawer.

**Rules**, under a small "Rules" heading. Each rule is a block with its anchor id (`ruleAnchor`), a sentence, and what breaks it now (`Breaks`, moved from `RulesPanel`):

| Rule              | On                                                      | Off                                                    |
| ----------------- | ------------------------------------------------------- | ------------------------------------------------------ |
| `maxStintsInRow`  | "No driver drives more than **3** stints back to back." | "Drivers may drive any number of stints back to back." |
| `minRest`         | "Each driver rests at least **2 h** between turns."     | "No minimum rest between turns."                       |
| `minStints`       | "Every driver drives at least **2** stints."            | "No minimum stints per driver."                        |
| `spotterIsDriver` | "A slot’s spotter is never its driver." (always on)     | –                                                      |

- The breaks line shows as today (RL7): "Nothing in the plan breaks it.", "Broken on slots 4, **5**" with the caller's slots in bold, or "Short of it: …" for minimum stints. A rule that is off has no breaks line.
- The team panels' warnings link to `#rule-…` (`team-panels.tsx`); those ids now live on these blocks, so the links still land on the rule.

## 2. The drawer (`routes/schedule/setup-drawer.tsx`)

`SetupDrawer({ setup, d, onDone })`, opened by Edit, titled "Setup", built on `Drawer` (`components/drawer.tsx`).

**Draft:** on opening, a draft is copied from the schedule: name, event, start, duration, stint length, lap time, off-plan threshold, repair threshold, repair alerts, and the three rule values. Every control edits the draft only.

**Body**, top to bottom:

- The setup fields as today: Schedule name, Event, Start, Duration, Stint length, Lap time, Off-plan threshold, Repair threshold, Repair alerts. The notes are computed from the draft, so "N stints cover the race" and "That is P% of a M min stint" follow the values being edited.
- A "Rules" heading, the line "A fixed set. Breaking a rule shows a warning and never blocks a signup.", the three rule steppers with their descriptions, and "Spotter is not the driver: always on. A slot’s spotter is never its driver." The drawer does not show breaks; the summary does.
- Steppers use `delayMs={0}`, so a quick Save never misses the last tap (as in `MySettingsDrawer`).

**Save** (footer, primary):

1. A blank name is refused in the drawer, with "The schedule needs a name." above the footer, and nothing is sent.
2. The patch is the draft fields that differ from the copy taken on opening (`changedFields`). A setting someone else changed while the drawer was open is kept unless this draft changed the same field. An empty patch closes the drawer without a request.
3. If the patch changes the duration or stint length and leaves fewer slots, and positions sit on the slots that go (`slotsLost`), a `ConfirmDialog` asks first, as today: "Clear names on removed slots?", the `clearsText` body, "Clear them". Confirming saves; cancelling returns to the drawer with the draft as it was.
4. The patch goes through `ScheduleSetup.save`. On success the drawer closes and the page shows the saved schedule. A refused save keeps the drawer open with the draft and the server's message in a `role="alert"` line above the footer.

While a save is in flight, Save shows "Saving…" and both footer buttons are disabled.

**Cancel** (footer), ✕, Escape and a backdrop click close without saving. If the draft differs from the copy, a `ConfirmDialog` asks first: "Discard your changes?" with Keep editing and Discard. While a save is in flight they do nothing.

## 3. Code

- `setup-panels.tsx`:
  - `SetupPanel({ setup, d })` becomes the summary (§1). Its `editing` state renders `SetupDrawer`.
  - `RulesPanel` is removed. `Breaks` stays here, used by the summary.
- `setup-drawer.tsx` (new): `SetupDrawer`, and the `RULES` table moved from `setup-panels.tsx` with a `sentence(value)` per rule, which the summary imports.
- `schedule.utils.ts`:
  - `changedFields(initial, draft)`: the keys whose values differ, as a `ScheduleSettingsPatch`.
  - `slotsLost(d, patch, positions)`: the positions on slots that `{ ...d, ...patch }` no longer has (today's check in `saveSlots`, made pure).
- `setup-page.tsx`: the right column loses `RulesPanel`; it holds `MySettingsPanel`, `TeamPanels` and `HistoryPanel`.
- `models/schedule-setup.model.ts`: `save(patch)` keeps returning its outcome. `fieldErrors`, `failures` and `resetField` are removed: only the per-field Setup and Rules controls read them, and the drawer reports a refused save in its footer.

## 4. Testing (Vitest)

- **Helpers** (`schedule.utils.test.ts`): `changedFields` gives an empty patch for no changes, one key for one change, and handles a value set to or from null; `slotsLost` finds the positions past the new slot count and none when the race grows.
- **Panel** (`setup-drawer.test.tsx`, with the drawer):
  - the rows for a complete setup and for an empty one ("None", "Not set");
  - each rule's sentence on and off;
  - the breaks under a rule, the caller's slot in bold, and no breaks line for a rule that is off;
  - the `rule-…` anchors are present;
  - no Edit for a member, or on a Completed schedule.
- **Drawer:**
  - edits send nothing until Save;
  - Save sends one patch with only the changed fields and closes;
  - Save with no changes closes without a request;
  - a blank name is refused without a request;
  - a shorter race that loses positions asks first; cancelling keeps the drawer and draft, and confirming saves;
  - a refused save stays open with the server's message;
  - Cancel with changes asks; Keep editing keeps the draft and Discard closes; Cancel without changes closes at once;
  - the stint note and off-plan percentage follow the draft.
- **Page** (`setup-page.test.tsx`): there is no Rules panel, and the target of a team panel's warning link is in the Setup panel. The tests that edited fields on the page move to the drawer tests.
- **Model** (`schedule-setup.model.test.ts`): the `fieldErrors`, `failures` and `resetField` cases go; `save` still returns the outcome and updates the detail on success.

## 5. Rollout

One branch, `feat/schedule-setup-drawer`, from `feat/endurance-schedule`, merged back into it with `--no-ff` so it lands in #40. It also:

- adds Deviations notes to `Docs/Specs/schedule-core.md` (§3's Setup and Rules panels with fields that save as you go are now a summary and a drawer saved with Save; the note on keying setup fields by saved value no longer applies) and to `Docs/Specs/schedule-signup.md` (§4's Rules panel breaks now show under each rule in the Setup summary), both linking this spec;
- updates the Schedules notes in `apps/frontend/AGENTS.md`: the schedule's setup and rules are edited as a draft in `SetupDrawer` and saved with one `PATCH` of the changed fields.

## Results

- `routes/schedule/setup-drawer.tsx`: `SetupDrawer`, and `RULES` with each rule's summary sentence.
- `setup-panels.tsx`: `SetupPanel` is the summary, with the rule sentences, their breaks and anchors; `RulesPanel` is removed. The summary's `Row` moved here from `my-settings-panel.tsx`, which shares it.
- `schedule.utils.ts`: `settingsOf`, `changedFields`, `slotsLost`, and the row texts `stintsText`, `offPlanText` and `repairsText`.
- `ScheduleSetup`: `save` returns its outcome; `fieldErrors`, `failures` and `resetField` are gone.
- Tests: `setup-drawer.test.tsx` (the summary and the drawer), the helpers, and the page and model tests updated.

## Deviations

- **A blank name is put back, not refused.** The name field already puts back the last name when it is emptied and never commits a blank one, so no blank name reaches Save and the "needs a name" message (§2, Save step 1) is not needed.
