# Endurance Race Schedule: Requirements

Status: draft. This document states what the system must do. It does not say how.

This work supersedes the schedule-comparison items (#9, #10) mentioned in `Docs/Specs/multi-driver-tracking.md`.

## 1. Purpose

A team shares one car in a timed endurance race (6 to 24 hours). The system lets the team plan who drives and spots when, records who actually did, shows progress against the plan, and helps the team adjust when the race departs from it.

## 2. Definitions

- **Stint**: the period between one pit entry and the next, or between session start and the first pit entry. A drive-through, repair stop or driver change each end a stint. This is the stint definition already used by `Docs/Specs/multi-driver-tracking.md`.
- **Slot**: one stint-sized period of the plan, with a planned start and end. It has one driver position and one spotter position. Every slot is the estimated stint length, except the last, which is whatever remains.
- **Turn**: one or more consecutive slots held by the same driver. Turns are derived from slots.
- **Plan**: the baseline schedule, a sequence of slots, each with a driver, an optional spotter and a planned time window. Slots are grouped into turns for display.
- **Actual**: what telemetry or a manual correction records as having happened.
- **Forecast**: the plan re-projected forward from the latest actual.
- **Team**: the owner and the invited drivers of one schedule. There is no team entity above a schedule. Every setting in this document belongs to a schedule, and "team-wide" means across that schedule.
- **Spotter**: a team member assisting the current driver. A slot's spotter position can be empty.
- **Fair share**: the minimum laps a driver must drive to meet the iRacing driver-change requirement:
  `Fair Share = CEILING((Total Team Laps / Driver Count) * 0.25)`.
  Total Team Laps is the laps the team's car completes by the end of the race, so it is not known until then. During the race the system uses the projected lap total.
  Driver Count is the number of drivers the team has registered in the session, because that is what the game measures the team against. Until the schedule is linked to a session and the session shows its registered drivers, Driver Count is the number of members on the schedule's roster, and the system must say that this is a stand-in. Once the session's count is known it replaces the roster count.
- **Projected lap total**: `current lap count + (remaining session time / average lap time)`. The average lap time is the overall average: elapsed session time divided by laps completed, including time spent in the pits. Before any laps are completed, the planned lap time stands in for it.
- **Planned lap time**: the single estimated lap time entered when planning. One value per race.
- **Working lap time**: the lap time the system derives from observed laps during the race.
- **Pit stop**: the car's time in the pits, from pit entry to pit exit. It is **ordinary** (no driver change), a **driver change**, or a **repair**.
- **Repair threshold**: the stop duration above which a stop counts as a repair. Below it, a stop is a pit stop. The default is 3 minutes.
- **Repair time remaining**: the repair time, mandatory or optional, that the game reports while the car is being repaired.
- **Availability**: when a member can drive or spot in one schedule. It is **hard** (cannot) or **soft** (prefers not). It belongs to that schedule (R3, SU10).
- **Preference**: how a member would like to drive, from a fixed set (section 6). Preferences are always soft.
- **Rule**: a schedule limit chosen from a fixed catalogue, with one value (section 5). A rule set to its default value is off. An **enabled rule** is one set above its default.
- **Assignment**: a member's name set on the driver position or the spotter position of one slot during signup (section 7). Any invited driver can set any driver's name there.
- **Schedule status**: Draft, Signup open, Final, Live or Completed. The owner sets the first three by hand, as a label for where the schedule stands. Live and Completed are set only by Go Live and End race (L5, L6). Completed makes the schedule read-only (P17).

## 3. Roster

- R1. Each member has an iRacing ID, held with their account. A schedule's roster is its owner and invited drivers (SU16). There is no roster outside a schedule.
- R2. Each member must be able to be linked to a Discord identity, so alerts can address them in the schedule's Discord server (N16).
- R3. A member's hard and soft availability must be recordable and editable at any time, including during the race, separately for each schedule they have joined. Availability is not saved across schedules, and is not carried over when a schedule is copied.
- R4. Availability must apply to both driving and spotting.
- R5. Each member must be able to set their own alert lead time, in the same place they set their availability. The default is 10 minutes.
- R6. Each member signs in with their own account (section 18). An account belongs to exactly one roster member. Accounts and sign-in are provided by the hub's authentication, which is specified separately.

## 4. Planning

- P1. The owner must be able to create a schedule from: an estimated stint length, a planned lap time, a race duration, an estimated start time and the rules to apply. The roster is built afterwards by inviting drivers (SU12, SU16).
- P2. The system must preview the resulting plan as a list of slots, grouped into turns, with planned start and end times, and must show the number of slots before the schedule is saved.
- P3. A plan variant for the same event (for example a different start time or driver count) is a separate schedule made with Copy (P11). It has its own roster, link, signup and status, and the list (P12) shows it like any other schedule. The system does not link variants to each other or compare them.
- P4. Any invited driver must be able to edit any slot's driver and spotter by hand (section 7). The owner can too.
- P5. The planned finish time must be derived from the race duration, not entered. The final slot is whatever remains.
- P6. A spotter must never be the driver of the same slot. No other spotter rule is enforced.
- P7. A slot's spotter position may be empty.
- P9. Every schedule has a status: Draft, Signup open, Final, Live or Completed. The owner sets Draft, Signup open and Final by hand, and only while the schedule is neither Live nor Completed. Live and Completed are set only by Go Live and End race (L5, L6). Once a schedule is Live, it does not go back to Draft, Signup open or Final. Only the owner can change the status.
- P10. Draft, Signup open, Final and Live never lock or gate editing. In those statuses any invited driver can set names on positions (section 7) and edit slot assignments. Only Completed locks a schedule (P17). Status is shown to the team, on the schedule page and in the schedule list.
- P11. The owner must be able to copy a schedule. The copy is a new Draft owned by the person who copied it. It keeps the schedule's settings, rules and slot structure. It does not keep invited drivers, names set on positions, availability, preferences, actuals or the change history, and it has its own link. The copy's roster starts with its owner only.
- P12. A member's schedule list shows the schedules they own or have joined. It never shows a schedule the member has not joined.
- P13. Each row of the list shows: the schedule's name; its event and stint count and length; its status; the race date and duration; the roster as colour chips; where it stands; who last edited it and when; and its actions.
- P14. Where it stands is: for a Live schedule, the current stint and the shift against plan (A6); for Signup open, Final and Draft, the number of positions still open and the number of warnings; for a Completed schedule, the laps completed and the final shift against plan.
- P15. The list is ordered by status: Live, Signup open, Final, Draft, then Completed. Within a status, the most recently edited comes first. The member can filter by status, and each filter shows how many schedules it holds.
- P16. Each row has one main action, chosen by status: open the live view for a Live schedule; manage the schedule for Draft, Signup open and Final; view it for Completed. Copy (P11) is shown only on schedules the member owns. The list also has a New schedule action. A new or copied schedule appears at the top as a Draft, and the list tells the member what to do next.
- P17. A Completed schedule is fully read-only. Nothing in it can change, including the plan, rules, assignments and the record of actuals. It can still be viewed, copied by its owner (P11) and deleted by its owner (Z5).
- P8. Fairness must be measured in laps. The system must convert planned time to laps using the planned lap time. For planning, the projected lap total is the race duration divided by the planned lap time. The fair share used in planning (SU5, G3, the generation candidates) is computed from that total and the roster count, as set out in section 2. In planning the fair share, the lap total and the session length are estimates that help balance the plan. They do not enforce the game's rule, which is measured on the actual race (T4).

## 5. Rules

- RL1. The system must provide a fixed catalogue of rule types. The owner sets each rule's value. A rule at its default value is off, so there is no separate switch. Teams cannot add new rule types or write their own expressions.
- RL2. The catalogue is:
  - maximum stints in a row for a driver (default: unlimited);
  - minimum rest between a driver's turns, in hours (default: zero);
  - minimum stints per driver (default: none);
  - a spotter is never the driver of the same slot (always on, has no value).
- RL3. A rule applies to every driver in the schedule. There are no per-driver values in the first version.
- RL4. Every rule must have a plain-language description of what it does and how the system checks it. The description appears wherever the rule appears.
- RL5. A broken rule only warns (G5). The warning must name the rule and link to it. Generation respects enabled rules where it can (G3).
- RL6. Any invited driver must be able to view the rules, their values and which ones are enabled.
- RL7. When a member views a rule, the system must show which slots currently break it, with the member's own slots highlighted.
- RL8. Only the owner can change a rule's value. Each change is recorded with who made it and when (S1, S2).

## 6. Preferences

- PF1. Each member must be able to set and edit their own preferences at any time, including during the race.
- PF6. Each member has one saved set of preferences, which they can set before any schedule exists.
- PF7. When a member signs up to a schedule, the system copies their saved preferences into that schedule. Later edits to the saved set do not change the copy. A member can edit the copy for that schedule alone.
- PF2. The preferences are a fixed set of two. Turn length is not a preference, because a turn is one stint, from pit stop to pit stop. Spotting is not a preference, because everyone takes turns spotting:
  - target number of stints across the race;
  - preferred times of day, in the member's local time.
- PF3. Preferences are soft. They never block anything and never produce a warning.
- PF4. The system must show each member which of their preferences the current plan does not meet. This is information only.
- PF5. A member can edit only their own preferences. Each change is recorded with who made it and when (S1, S2).

## 7. Signup

- SU0. The spotter position is a planning aid. It lets the team see ahead of time who is committed and when they are expected to be available. It is not official, and a slot has at most one spotter.
- SU1. In every status except Completed (P17), any invited driver can set a name on the driver position and the spotter position of any slot, with one tap per position. The two positions are set separately. A driver can set their own name or another driver's.
- SU2. A position holds one name. Setting a different name replaces the earlier one, and the last change wins. The system must show the member that they are replacing someone, and the replaced name stays in the record (SU9).
- SU3. A member must be able to clear a position by tapping the name that is set. Any invited driver can clear any position (Z2). The change is recorded with who made it and when.
- SU4. An assignment that breaks a member's hard availability or an enabled rule is accepted, and shows a warning (G5).
- SU5. While assigning positions, the system must show the member their running totals: the positions they hold, and their projected laps against the fair share.
- SU6. The system must show which positions are still open. An empty spotter position is allowed (P7) and the system sends no alert for it.
- SU7. A name set during signup is a commitment, not a pin. Generation never changes it (G9, G10). During the race, a suggestion may propose changing a named position only when that resolves a conflict (A12). It must list each such position, and it never changes a pinned slot (A2).
- SU8. Moving the status to Final tells the team that signup is finished. It changes nothing else: names already set stay, and the plan can still be edited.
- SU9. Every change to a position, whether set, replaced or cleared, is recorded as a snapshot entry with who made it and when (S1, S2).
- SU10. Each member sets their own availability for the schedule, hour by hour from the race start, as open, soft or hard (R3). The signup list must mark every position whose name conflicts with that member's availability.
- SU11. A member acts as the signed-in account, and the signup page offers no way to switch to another member. Their own availability and preferences are always the signed-in member's. Setting another driver's signup position is still allowed (Z2).
- SU12. Each schedule has a stable link that opens it directly, in any status. The schedule page must show the link with a control that copies it. The link is how the owner invites drivers (SU16).
- SU13. A person who opens the link must sign in (Z1). Once signed in, they join the schedule as an invited driver. A signed-in person who has not opened the link is not invited and cannot see the schedule.
- SU14. The schedule page must show a progress list with one row per roster member, giving the member's name and colour chip and whether they have set their availability and their preferences for this schedule. It shows no counts of positions. Each row reads Done, Partly or Not started. A member is Done when they hold at least one position and have set both.
- SU15. The progress list is information only. It never blocks or changes anything.
- SU16. Sharing the link is the only way to invite a driver. The owner can remove an invited driver from the schedule. A removed driver can rejoin by opening the link again.

## 8. Generating and checking plans

- G1. The system must generate candidate plans from the roster, availability, preferences, assignments, the enabled rules, the estimated stint length and the planned lap time.
- G2. The system must present three candidates, each named for what it favours, with its trade-offs stated, not a single answer. The three are: most even laps, fewest warnings, and most preferences met.
- G3. The rules are:
  - hard availability is never assigned;
  - soft availability is avoided where possible;
  - preferences are met where possible;
  - driving load is balanced across drivers, measured in laps;
  - every driver reaches the fair share where possible;
  - the enabled rules (section 5) are respected where possible. With the defaults, the system imposes no limit unless the team sets one.
- G4. Where availability and the fair share conflict, availability wins.
- G5. The system must warn, and never block, when a plan or an edit breaks any rule. The user can always proceed.
- G6. When no plan can satisfy the hard rules, the system must say so and name the availability window or rule that prevents it.
- G7. Generation and re-planning must return within a few seconds.
- G8. Where inputs conflict, they take precedence in this order: hard availability, enabled rules, assignments, preferences, then fairness and the fair share.
- G9. Generation must fill only positions that have no assignment and are not pinned. The user can also ask it to regenerate everything except pins.
- G10. An assignment is never changed by generation. When an assignment breaks hard availability or an enabled rule, generation keeps it and reports the conflict.
- G11. Generation is available while the schedule is Draft, Signup open or Final. It is not available once the schedule is Live or Completed. From then on the plan changes only through the in-race suggestions (A3) and manual edits.
- G12. Any invited driver can run generation that fills only unnamed positions. Regenerating everything except pins is for the owner (Z4, G9). The result is shown as the three candidates (G2) and changes nothing until one is applied.
- G13. Each candidate can be previewed, showing the effect on every slot, the projected laps per driver and the warnings (A5, A13). Applying one fills the positions as assignments, records a snapshot with who applied it and when, and can be undone (S1 to S3).

## 9. Linking to a session

Assumptions. These come from other work that happens before this feature. This document relies on them and does not define them.

- AS1. One Tauri client feeds one race session at a time. Several clients can feed the hub at once, so the hub can hold several sessions together, and several clients can feed the same session.
- AS2. Telemetry sessions are scoped to a user. That scoping is specified and built separately, before this work. "Team" in this document always means the members of one schedule (section 2), not a group that owns sessions.
- AS3. A schedule can be linked only to a session its owner is allowed to see under that scoping (L1, L5).
- AS4. Linking a schedule to a session lets every member of the schedule see that session's live data for the schedule, even though the session belongs to the owner, and lets each member's client contribute to that session (T10). The member sees and contributes through the schedule only. This access ends when the schedule is unlinked or deleted. The session scoping work must allow this.
- AS5. Because of AS1 and AS2, several schedules can be Live at once (L7), each linked to its own session and fed by its own client.

- L1. A plan must be linkable to an iRacing session after the plan exists, and before the session exists.
- L2. The system must identify the team's own car among the cars in the session.
- L3. A plan must be unlinkable and relinkable, but not while it is Live (L5) or Completed (P17).
- L4. Replacing a session with a different one while a plan is linked is not supported.
- L5. The owner links the schedule to the iRacing session they have joined (L1) and then marks the schedule Live with a Go Live control. Go Live is available from Draft, Signup open or Final, and only when a session is linked. Live schedules appear in race control and the live Schedule view.
- L6. The owner ends a live schedule with an End race control, which marks it Completed (P17). Ending cannot be undone, and nothing in a Completed schedule can be corrected afterwards, so the control must ask for confirmation first. The confirmation must say what freezes (the plan, the assignments and the record of actuals), must warn when the linked session is still running, and must ask the owner to type the schedule's name to confirm.
- L7. Several schedules can be Live at once, each linked to its own session. Race control and the live Schedule view must let a member choose between the live schedules they have joined, and open directly when there is only one.

## 10. Tracking actuals

- T1. Once linked, the system must record each stint's start and end, and which driver was in the car, from telemetry.
- T2. The system must show the car's current driver, and must show "unconfirmed" when the driver is not yet known.
- T3. The system must record, per driver, laps driven.
- T4. The system must compute the fair share itself, using the formula in section 2, the session's registered driver count and the projected lap total. The result must match how the game measures the team. The system must show, for each driver, how their laps driven stand against it, both now and as projected for the end of the race.
- T5. Spotters must be recorded by manual confirmation. The confirmation must be quick enough to make during a race.
- T6. While the schedule is not Completed, any stint boundary, driver or spotter must be correctable by hand. A correction must override telemetry and be marked as manual.
- T7. Recorded actuals must be kept as facts. They must not be changed by undo or by restoring a snapshot.
- T8. During the race the system must keep a working lap time, derived from observed laps. It must exclude laps that do not represent race pace, such as in-laps, out-laps and laps under caution. The planned lap time is the baseline and must not be overwritten.
- T9. When telemetry for a linked session stops and then resumes, the system must continue from the last recorded state. It must show the interruption and mark any stint it affected, so the team can correct it by hand.
- T10. The clients of several members of a schedule can feed the schedule's linked session, together or in turn. For example, each driver's client contributes while that driver is in the car. The system must treat everything fed to the session as one session: it must not double-count laps or stints (T1, T3), and it must keep the record continuous when the feeding client changes at a driver change.
- T11. A member's client can contribute only while the member belongs to the schedule, the schedule is linked to the session, and the schedule is not Completed (P17). Removing a member or unlinking the schedule stops their client's contribution to that session.
- T12. A slot is a planned, stint-sized period. A stint is what actually happened. After an incident the stints no longer line up with the slots, and the plan is what changes to catch up (A9). The record of stints is never edited to fit the plan.
- T13. The system matches what actually happened to slots by order: the nth completed running period is slot n, whoever drove it. A running period is a recorded stint, except that a repair stop after which the same driver carries on does not end it, so the stints either side of that repair count as one. An ordinary stop, a drive-through, or a repair that ends in a driver change does end it. A different driver in a slot shows as a difference from the plan, not as a different slot.
- T14. Any invited driver can correct which slot a stint belongs to, while the schedule is not Completed (T6). The correction is marked manual and recorded with who made it and when. Where it stands (P14) and the forecast per slot (F3) use this matching.

## 11. Pit stop and repair tracking

- RT1. While a session is ongoing, the system must detect every pit stop and record it as an actual: entry, exit, duration, whether the driver changed (and from whom to whom), and its kind (ordinary, driver change or repair). Pit stops must stay available for review after the race.
- RT2. A stop shorter than the repair threshold is a pit stop. A stop longer than the repair threshold is a repair. The threshold is a setting of the schedule, set in the schedule setup, and its default is 3 minutes.
- RT3. A stop must also be classed as a repair as soon as the game reports repair time remaining that exceeds the repair threshold, without waiting for the threshold to pass.
- RT4. A repair must be marked confirmed when the game reports repair time remaining, or when a person has confirmed it. It must be marked probable when the duration is the only evidence.
- RT5. Detection must still work when the game's repair time is not available, for example when nobody is in the car. In that case the repair is probable.
- RT6. The timeline must show every pit stop in place of the driver, and must distinguish an ordinary stop, a stop with a driver change, and a repair. It must show the stop's duration so far, and for a repair the remaining mandatory and optional repair time when known.
- RT7. The forecast must include the repair time remaining when it is known. When it is not known, the forecast must move with the time elapsed in the pits.
- RT8. While the schedule is not Completed, any invited driver must be able to change the kind of a stop, or clear a repair, by hand. A manual change overrides detection and is shown as manual.
- RT9. A pit stop ends the stint, whatever its kind. A stint is a recorded fact. It is not the same as a slot, which is a planned period (T12, T13).
- RT10. A tow must be detected and recorded as part of an incident, with its duration. A tow is confirmed when the game data shows it. A tow, a repair and the track time between them are shown together as one incident (A6).

## 12. Forecasting and answering questions

- F1. The system must forecast the start time and driver of the next turn.
- F2. The system must answer, for any member, when their next turn and next spotting duty are.
- F3. The system must show the forecast against the plan for every remaining slot, with the difference.
- F4. The system must show, per driver, laps still needed to reach the fair share, laps the remaining race can plausibly give them, and their remaining availability.
- F5. The system must warn when a driver is not on course to reach the fair share. The team can accept the warning or opt that driver out of the requirement. An opted-out driver stops generating that warning.
- F6. Forecasts of turn timing, alerts and plan suggestions during the race must use the working lap time, not the planned lap time. The projected lap total uses the overall average lap time, as defined in section 2.

## 13. Re-planning

- A1. The system must let the team change the remaining plan at any time during the race. Slots already completed or in progress are locked.
- A2. The user must be able to pin any future slot. A pinned slot is never changed by generation or by suggestions.
- A3. The system must suggest several ways to adjust the remaining plan after a departure from it, such as a crash or an extended stop. Each suggestion states its effect on availability and on the fair share.
- A4. Availability must win over the clock when suggesting changes. The clock times are for planning, and are not a thing to be protected.
- A5. The system must show the effect of any manual change on every later slot before it is applied.
- A6. The system must mark the schedule **off plan** when the time an incident has cost passes the schedule's off-plan threshold (A16), or when the forecast drifts from the plan by more than that threshold. An incident below the threshold is recorded (A7) but leaves the schedule on plan and sends no alert (N8). Time cost is counted from the incident's start and keeps growing while the car is stopped, so a long repair goes off plan as soon as it passes the threshold, without waiting for the car to return. While off plan, the schedule view must show the forecast's shift against the plan.
- A6a. An incident is detected when either of these holds. (1) The game reports a tow or a repair directly (RT3, RT10). (2) The car's incident count rises and, soon after, the car is slow or has left the track surface. A rise in the count alone is not an incident, and neither is slow running alone. The slow-speed limit and the time window are fixed in the design, not by the team. A detected accident that never becomes a tow or repair is still an incident, and its duration is the time the car was slow or off the track.
- A6b. An incident's time cost is counted from its start. It grows while the car is slow, off the track, towed or in the pits, and stops growing when the car is back at race pace. When the game gives no repair time, the forecast moves with the time elapsed (RT7), so the cost and the forecast shift grow together.
- A6c. While an incident's cost is below the threshold, the schedule view must show the incident, its cost against the threshold, and the forecast shift. The schedule stays on plan: the plan is not changed, no ways to adjust (A3) are offered and no off-plan or incident alert is sent. Scheduled alerts such as a driver's turn (N3, N4) are unaffected. Detection still runs: a stop that passes the repair threshold (RT2) is recorded as a repair, probable until confirmed (RT4), but the repair alerts (N11, N14) are held until the schedule is off plan. If the incident ends below the threshold, they are never sent.
- A6d. When the cost passes the threshold, the system must at once mark the schedule off plan, send the off-plan alert (A15), offer the ways to adjust and send any held repair alert (N11). The cost keeps updating after that, and the forecast and the ways to adjust follow it.
- A6e. An off-plan schedule returns to on plan when both hold: no incident is still running (the car is back at race pace, A6b), and the forecast is within the off-plan threshold of the current plan. Applying a suggestion (A14) replaces the plan, so the forecast then matches it and the schedule returns to on plan, unless the incident is still running. If nobody applies a suggestion and the forecast stays further from the plan than the threshold, the schedule stays off plan. Undoing the change (A14) restores the plan before it and so also the off-plan state it had. The return is recorded in the change log. It sends no alert. The incident stays on record with its final cost, and the view keeps showing it, after the return.
- A7. For an incident, the system must show: when it happened and how far into which stint; the tow duration; the repair duration and the repair time still left (confirmed from the game's repair time where available, RT4); when the car is expected back on track; the total time off track; and the laps of running lost.
- A8. The system must show the plan and the forecast on one time-proportional view across the whole race, with the incident period marked, each position's driver, conflicts with availability, and positions that are open.
- A9. The race end is fixed. When the forecast shifts later, the final slot is shortened or dropped. When it shifts earlier, an extra slot is added at the end with no driver. Any end-of-race slack in the plan is used up before laps are lost, and the system must say so when it states the laps lost.
- A10. Each suggestion (A3) must state: the new start of every later slot; any slot added, shortened or dropped; any position left without a driver; each availability conflict and rule break it causes; and the change to projected team laps and to the fair share. The fair share must be recomputed from the new projected team laps (T4).
- A11. The suggestions must include at least: keep the current driver in the car after the repair; and change driver in the garage. When the current driver's turn was already due to end with a driver change, the system must offer to use the repair for that change.
- A12. The suggestions must also include one that resolves the conflicts the others cause where it can, by changing other positions. Positions it changes are listed. It may change a named position only to resolve a conflict, and never a pinned slot (SU7). The suggestion that results from doing nothing is shown as the default and the other suggestions are marked as such.
- A13. The user must be able to preview any suggestion before applying it. The preview must update the plan-and-forecast view, the projected laps per driver and the warnings (A5). Nothing changes until a suggestion is applied.
- A14. Applying a suggestion is recorded as a snapshot with who applied it and when, and can be undone (S1 to S3).
- A15. When the system marks the schedule off plan, it must alert the team that suggestions are ready, and must alert any driver whose start time moves (N5).
- A16. The off-plan threshold is a single value in minutes, set per schedule in the schedule setup. The default is 10 minutes. The setup must show, next to the value, what percentage of the stint length it is, and must update that as either value changes, so a team with long stints can see when the threshold is too small for them. Only the owner can change it (Z2).

## 14. Snapshots and undo

- S1. The system must record a snapshot of the plan on every change, including changes to rules, preferences and assignments (set, replaced or cleared).
- S2. Each snapshot must say who changed it and when. Identity is the signed-in account (Z3).
- S3. Any invited driver must be able to undo a change to positions, pins or plan edits, and restore an earlier snapshot of them. Only the owner can undo or restore changes to setup, rules, status or settings (Z4).
- S4. Undo and restore apply to the plan and to manual corrections only. They never alter turns already completed.
- S5. When two people edit at once, the later save wins. The earlier user must be able to see that it was overwritten and undo it.

## 15. Monitoring

- M1. Every team member must be able to view, live, the plan, the actuals, the forecast, the current driver and the next handover.
- M2. Changes to the plan must appear for all viewers without a reload.
- M3. Each member must be able to view the plan in their own local time.
- M4. A member's own upcoming duties must be easy to find.
- M5. The owner is treated like any other member when the plan changes during the race. There is no approval step and no extra notification for the owner: they see changes live (M2), find who made them and when in the change log (S1, S2), and are alerted only when their own assignment moves (N5).
- M6. These must be fully usable on a phone, by touch, at a width of 390 px: the schedule list (P12 to P16); the live Schedule view with the plan, forecast, current driver and next handover (M1); a member's upcoming duties (M4); a member's own availability and preferences (R3, PF1); signup, setting and clearing a position (SU1, SU3); and every race-day action an invited driver has in Z4, namely previewing and applying a suggestion, pinning, correcting actuals, changing a stop's kind, answering the repair confirmation, and undo.
- M7. The owner's setup actions (schedule details, rules, thresholds, Discord, session link, Go Live, End race, generation, removing drivers, copy and delete) need not be designed for a phone. They must still be reachable there and must not break the page, but the team can expect to do them on a larger screen.

## 16. Alerts

- N1. The system must integrate with Discord as a bot, and deliver alerts as messages in a Discord channel. This is the only Discord use. The bot sends alerts and takes the repair confirmation buttons (N11), and nothing else: no voice, no commands and no conversation. `AGENTS.md` records this as the one Discord feature in scope.
- N2. Alerts must address the affected member by their Discord identity.
- N3. The system must alert a member before their turn as driver. The lead time is each member's own setting (R5), 10 minutes by default.
- N4. The system must alert the next driver when the car is about to enter the pits for a handover.
- N5. The system must alert every affected member when a change to the plan alters their assignment.
- N6. The system must alert when a driver is not on course to reach the fair share.
- N8. A forecast change smaller than the schedule's off-plan threshold (A16) must not generate a new alert. This is the same setting as A16: below it the schedule stays on plan and sends no new alerts, and above it the schedule goes off plan (A6).
- N9. The system does not escalate an unanswered alert. The team handles that itself.
- N10. An alert that asks someone to act must carry an acknowledge button. The system must record who pressed it and when, and show the acknowledgement to the team. Only the addressed member's press counts as an acknowledgement, except for the repair confirmation (N12).
- N11. When a repair is detected, the system must send an alert that asks the channel to confirm it, with a button to confirm the repair and a button to say it is not a repair.
- N12. Any team member can answer the repair confirmation. The system must record who answered and when. If answers differ, the latest answer decides the repair's state, and earlier answers stay in the record.
- N13. Confirming marks the repair as confirmed. Saying it is not a repair changes the stop to an ordinary stop or a driver change, and marks it as manual. A confirmation left unanswered does not change the repair's state and is not escalated (N9).
- N14. The system must send an alert when a repair ends.
- N15. The repair alerts (N11 and N14) must be switchable off with one setting on the schedule. The default is on.
- N16. The owner can configure Discord for a schedule by choosing the Discord server, and the channel in it, that the schedule's alerts post to. A schedule with no Discord configuration sends no Discord alerts, and the system must say so on the schedule page. Different schedules can use different servers.

## 17. Time

- X1. All times must be stored in UTC.
- X2. All times must be displayed in the viewer's local time.
- X3. The system must distinguish the race clock from wall-clock time and show both where it helps.

## 18. Access

- Z1. Every person signs in with an account. The system is not limited to a LAN. Nobody can view or edit anything without signing in.
- Z2. Each schedule has one **owner**, who creates it and is its first invited driver. Ownership cannot be handed over in v1. Roles apply per schedule.
  - The owner edits the schedule's setup, rules, status and settings and removes drivers (Z4). The owner can also do everything an invited driver can.
  - An invited driver sets their own availability and preferences for the schedule, and can set or clear any slot's driver and spotter for any invited driver (section 7).
  - A driver cannot edit another driver's availability or preferences.
  - Every change to a schedule is recorded with who made it, and when (S1, S2).
- Z3. The signed-in account identifies the member. The system uses it to show a member's own preferences and duties, and which signup positions are theirs. A member cannot act as another member's account.
- Z4. The table below is the complete list of who can do what in one schedule. Where another requirement names who can do something, it must agree with this table. The owner can do everything an invited driver can. A person who is neither cannot see the schedule (SU13). In a Completed schedule nobody can change anything (P17).

  | Action                                                                                 | Owner | Invited driver |
  | -------------------------------------------------------------------------------------- | ----- | -------------- |
  | View the plan, forecast, actuals, rules, progress list and alerts                      | Yes   | Yes            |
  | See and copy the schedule link (SU12)                                                  | Yes   | Yes            |
  | Change name, event, start, duration, stint length, planned lap time (P1)               | Yes   | No             |
  | Change a rule's value (RL8)                                                            | Yes   | No             |
  | Change the status to Draft, Signup open or Final, before it is Live (P9)               | Yes   | No             |
  | Go Live and End race (L5, L6)                                                          | Yes   | No             |
  | Change the off-plan threshold, repair threshold or repair alert switch (A16, RT2, N15) | Yes   | No             |
  | Configure Discord for the schedule (N16)                                               | Yes   | No             |
  | Link or unlink an iRacing session (L1, L3)                                             | Yes   | No             |
  | Remove an invited driver (SU16)                                                        | Yes   | No             |
  | Copy or delete the schedule (P11, Z5)                                                  | Yes   | No             |
  | Contribute telemetry to the linked session from their own client (T10)                 | Yes   | Yes            |
  | Set or clear any position's driver or spotter, for any driver (SU1, SU3)               | Yes   | Yes            |
  | Set their own availability and preferences (R3, PF1)                                   | Yes   | Yes            |
  | Edit another member's availability or preferences                                      | No    | No             |
  | Generate candidates that fill only unnamed positions (G9)                              | Yes   | Yes            |
  | Regenerate everything except pins, replacing named positions (G9)                      | Yes   | No             |
  | Pin or unpin a slot (A2)                                                               | Yes   | Yes            |
  | Preview and apply a suggestion (A13, A14)                                              | Yes   | Yes            |
  | Opt a driver out of the fair-share warning (F5)                                        | Yes   | Yes            |
  | Correct actuals: stint boundaries, driver, spotter (T5, T6)                            | Yes   | Yes            |
  | Change a stop's kind, clear a repair, answer the repair confirmation (RT8, N12)        | Yes   | Yes            |
  | Undo or restore changes to positions, pins and plan edits (S3)                         | Yes   | Yes            |
  | Undo or restore changes to setup, rules, status and settings (S3)                      | Yes   | No             |
  | Acknowledge an alert addressed to them (N10)                                           | Yes   | Yes            |

- Z5. Only the owner can delete a schedule. Deleting removes it for everyone, and the system must ask the owner to confirm first.

## 19. Open items

- Dependencies built elsewhere: hub authentication and accounts (Z1, R6), and user-scoped sessions (AS2).

Ownership: a schedule has exactly one owner, and the owner cannot be handed over in the first version. The fair-share formula is taken as given. If it proves wrong against the game, it will be revisited in a later iteration.
