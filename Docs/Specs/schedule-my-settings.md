# Design: one panel for a member's own settings, edited in a drawer

**Status:** implemented 2026-12-19 on `feat/schedule-my-settings`, merged into `feat/endurance-schedule`.
**Scope:** `apps/frontend` only: the schedule page (`/schedule/:id`) and a new shared `Drawer` component. The server, the API and `/preferences/driving` are unchanged.
**Amends:** `Docs/Specs/schedule-signup.md` §4 (Member panels).

## Intent

The schedule page's right column is dense. "My availability" and "My preferences" are two tall panels of controls that a member sets once and then rarely touches. They become one compact panel that summarises the member's choices, with an Edit button. Edit opens a drawer holding today's controls, where changes are made as a draft and saved together.

## Decisions

| Question                | Decision                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| How the drawer behaves  | Modal: it slides in from the right, the page behind is dimmed and inert, focus stays in it. Full width on a phone.                                |
| How changes are saved   | A draft with Save and Cancel. Save sends one `PATCH /me` and closes; Cancel, ✕ or Escape close without saving, asking first if the draft changed. |
| What the summary shows  | Marked hours as local-time ranges, preferred hours as ranges, target stints, the alert lead, and what the plan misses (PF4).                      |
| How the drawer is built | A reusable `Drawer` in `components/drawer.tsx`, separate from `Modal`, which stays the small centred dialog for confirmations.                    |

## 1. `Drawer` (`components/drawer.tsx`)

```ts
interface DrawerProps {
  title: string;
  /** Asked to close: by ✕, Escape or a click on the backdrop. The caller decides whether it closes. */
  onClose: () => void;
  /** Buttons at the foot, such as Cancel and Save. */
  footer?: ComponentChildren;
  children: ComponentChildren;
}
```

- A `<dialog>` opened with `showModal()` while mounted (as `Modal` in `components/dialog.tsx` does), so the page behind is inert and focus stays in it. It closes when unmounted.
- Fixed to the right edge, full height, `w-[min(32rem,100%)]` (full width on a phone), with the `ht-plate` look and a dimmed backdrop.
- A header with the title (`h2`) and a ✕ button (`aria-label="Close"`); the body scrolls; the footer stays at the foot.
- Escape (the dialog's `cancel` event) and a click on the backdrop call `onClose` instead of closing the dialog themselves, so the caller can ask before discarding a draft.

## 2. The panel (`routes/schedule/my-settings-panel.tsx`)

"My availability & preferences", in the right column where the two panels were, with **Edit** in its header row. Edit is shown only when `can.editOwn` (not for a Completed schedule). The summary, as a definition list:

| Row        | Shows                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Can't      | The hours marked hard, merged into ranges in the viewer's local time: "Sat 02:00–05:00, Sun 09:00–10:00". A range ends where its last hour ends. |
| Rather not | The hours marked soft, the same way.                                                                                                             |
| Prefers    | The preferred hours as ranges, wrapping past midnight ("22:00–02:00"), with the time zone named only when it differs from the browser's.         |
| Target     | "N stints", or "No target".                                                                                                                      |
| Alerts     | "N min before your turn".                                                                                                                        |

- **Not set:** Can't and Rather not are replaced by one "Availability: not set yet" row while `availabilitySet` is false, and Prefers and Target by "Preferences: not set yet" while `preferencesSet` is false. Set but empty reads "None" (no hours marked, no preferred hours).
- **No race window:** without a start time and duration, the availability rows read "Availability: waits for the owner to set the start time and duration".
- **What the plan misses** (PF4): the lines `unmetText` gives today, under the rows.

## 3. The drawer (`routes/schedule/my-settings-drawer.tsx`)

Opened by Edit; titled "My availability & preferences".

- **Draft:** on opening, a draft is copied from the caller's member row: availability (limited to the race window's hours), the driving preferences, and the alert lead. Every control edits the draft only.
- **Body**, top to bottom:
  - Hours: `HourGrid`, cycling open → rather not → can't. Without a race window, the sentence above instead of the grid.
  - Alert lead time: the existing stepper.
  - Preferred hours and target stints: `DrivingForm`, with the time-zone line.
- **Save** (footer, primary) sends one `PATCH /schedules/:id/me` through `ScheduleSetup.saveMine` with:
  - `availability`: the draft map, left out when the race has no window (the server would refuse it);
  - `preferences`: the draft, with the browser's time zone, as today;
  - `alertLeadMin`: the draft value.

  On success the drawer closes and the page shows the saved values. Saving marks availability and preferences set even if unchanged, which counts toward Done in the progress list (SU14), so the old "Save as shown" button goes. A refused save keeps the drawer open with the draft and the server's message above the footer.

- **Cancel** (footer), ✕, Escape and a backdrop click close without saving. If the draft differs from what was copied in, a `ConfirmDialog` asks first: "Discard your changes?" with Keep editing and Discard.
- While a save is in flight, Save shows "Saving…" and both buttons are disabled.

## 4. Code

- `HourGrid({ hours, value, onChange, disabled })`: the grid of hour buttons, controlled, split out of `availability-grid.tsx`. `AvailabilityGrid` (the panel) is removed.
- `DrivingForm({ value, onChange, disabled })`: the preferred-hours strip, target stints and time-zone line, controlled, split out of `my-preferences.tsx`. `MyPreferences` (the panel) is removed.
- `DrivingFields`, which the Driving preferences tab (`/preferences/driving`) uses, becomes `DrivingForm` plus the debounced save it has today, so that tab still saves as you go and its tests are unchanged.
- `schedule.utils.ts` gains `hourRanges(keys, timeZone?)` (UTC hour keys to local "Sat 02:00–05:00" ranges) and `preferredRanges(hours)` (local hours to "07:00–12:00" ranges, wrapping past midnight).
- `setup-page.tsx`: the right column renders `MySettingsPanel` in place of `AvailabilityGrid` and `MyPreferences`.

## 5. Testing (Vitest)

- **Helpers:** `hourRanges` merges consecutive hours, splits at gaps and across days, and labels in a given zone; `preferredRanges` merges, wraps past midnight, and gives one range for all 24 hours.
- **Drawer:** it opens as a modal; ✕, Escape and the backdrop call `onClose`; the footer renders.
- **Panel:** the rows for a set member; the not-set and no-window wording; the misses; Edit hidden without `editOwn`.
- **Drawer form:**
  - edits change only the draft, so nothing is sent until Save;
  - Save sends one patch with all three parts and closes;
  - Save leaves availability out without a race window;
  - a refused save stays open with the reason;
  - Cancel with changes asks first, and without changes closes at once.
- **Driving tab:** `driving-page.test.tsx` unchanged and passing.
- **Removed tests** of the two old panels' save-as-you-go behaviour are replaced by the above.

## 6. Rollout

One PR on `feat/schedule-my-settings` (from `feat/endurance-schedule`), merged back into it so it lands in #40. It adds a Deviations note to `Docs/Specs/schedule-signup.md` (§4 had two panels that saved as you go; they are now one summary panel and a drawer with Save), and updates the Schedules notes in `apps/frontend/AGENTS.md`, which describe availability as saving 500 ms after the last tap.

## Results

- `components/drawer.tsx` (`Drawer`), with its tests.
- `routes/schedule/my-settings-panel.tsx` (`MySettingsPanel`) and `my-settings-drawer.tsx` (`MySettingsDrawer`), in place of the two panels; `Panel` gained an optional title-row `action`.
- `availability-grid.tsx` is now `HourGrid`, controlled; `my-preferences.tsx` has `DrivingForm`, controlled, with `DrivingFields` (the Driving tab) built on it and unchanged in behaviour.
- `schedule.utils.ts`: `hourRanges`, `preferredRanges`, `withinRace` and `browserZone`.
- Tests: the drawer, the range helpers, the panel and drawer form (`my-settings.test.tsx`, replacing `member-panels.test.tsx`), and the page's right column.

## Deviations

- **Steppers in the drawer commit at once** (`Stepper` gained `delayMs`, 0 here). Their usual 500 ms wait could otherwise leave the last tap out of a quick Save.
