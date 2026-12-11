# Endurance Race Schedule: Requirements

Status: draft. This document states what the system must do. It does not say how.

This work supersedes the schedule-comparison items (#9, #10) mentioned in `Docs/Specs/multi-driver-tracking.md`.

## 1. Purpose

A team shares one car in a timed endurance race (6 to 24 hours). The system lets the team plan who drives and spots when, records who actually did, shows progress against the plan, and helps the team adjust when the race departs from it.

## 2. Definitions

- **Stint**: the period between one pit entry and the next, or between session start and the first pit entry. A drive-through, repair stop or driver change each end a stint. This is the stint definition already used by `Docs/Specs/multi-driver-tracking.md`.
- **Turn**: one or more consecutive stints by the same driver.
- **Plan**: the baseline schedule, a sequence of turns with a driver, optional spotters and a planned time window each.
- **Actual**: what telemetry or a manual correction records as having happened.
- **Forecast**: the plan re-projected forward from the latest actual.
- **Spotter**: a team member assisting the current driver. A turn can have zero, one or several.
- **Fair share**: the minimum laps a driver must drive to meet the iRacing driver-change requirement:
  `Fair Share = CEILING((Total Team Laps / Driver Count) * 0.25)`.
  Total Team Laps is the laps the team's car completes by the end of the race, so it is not known until then. During the race the system uses the projected lap total.
  Driver Count is the number of drivers the team has registered in the session, because that is what the game measures the team against.
- **Projected lap total**: `current lap count + (remaining session time / average lap time)`. The average lap time is the overall average: elapsed session time divided by laps completed, including time spent in the pits. Before any laps are completed, the planned lap time stands in for it.
- **Planned lap time**: the single estimated lap time entered when planning. One value per race.
- **Working lap time**: the lap time the system derives from observed laps during the race.
- **Under repair**: the car is in the pits and repair is under way. Two indicators show it: the game reports repair time remaining (mandatory or optional), and the car has been stationary in the pits for longer than the extended-stop threshold.
- **Extended-stop threshold**: how long the car must be stationary in the pits before that counts as an indicator of repair. The default is 3 minutes.
- **Availability**: when a member can drive or spot. It is **hard** (cannot) or **soft** (prefers not).

## 3. Roster

- R1. The system must hold a roster of team members, each identified by iRacing ID.
- R2. Each member must be able to be linked to a Discord identity.
- R3. A member's hard and soft availability windows must be recordable and editable at any time, including during the race.
- R4. Availability must apply to both driving and spotting.
- R5. Each member must be able to set their own alert lead time, in the same place they set their availability. The default is 10 minutes.

## 4. Planning

- P1. The user must be able to create a schedule from: the roster, an estimated stint length, a planned lap time, a race duration and an estimated start time.
- P2. The system must preview the resulting plan as a list of turns with planned start and end times.
- P3. The user must be able to create and keep more than one plan variant for the same event (for example, different start times or driver counts).
- P4. The user must be able to edit any turn's driver, spotters and time window by hand.
- P5. The planned finish time must be derived from the race duration, not entered. The final turn is whatever remains.
- P6. A spotter must never be the driver of the same turn. No other spotter rule is enforced.
- P7. A turn's spotter slot may be empty.
- P8. Fairness must be measured in laps. The system must convert planned time to laps using the planned lap time. For planning, the projected lap total is the race duration divided by the planned lap time.

## 5. Generating and checking plans

- G1. The system must generate candidate plans from the roster, availability, the estimated stint length, the planned lap time, and the rules in G3.
- G2. The system must present several candidates ranked, each with its trade-offs stated, not a single answer.
- G3. The rules are:
  - hard availability is never assigned;
  - soft availability is avoided where possible;
  - driving load is balanced across drivers, measured in laps;
  - every driver reaches the fair share where possible;
  - a maximum consecutive time in the car and a minimum rest between turns can be set by the team. The defaults are unlimited maximum and zero minimum, so the system imposes no limit unless the team sets one.
- G4. Where availability and the fair share conflict, availability wins.
- G5. The system must warn, and never block, when a plan or an edit breaks any rule. The user can always proceed.
- G6. When no plan can satisfy the hard rules, the system must say so and name the availability window or rule that prevents it.
- G7. Generation and re-planning must return within a few seconds.

## 6. Linking to a session

- L1. A plan must be linkable to an iRacing session after the plan exists, and before the session exists.
- L2. The system must identify the team's own car among the cars in the session.
- L3. A plan must be unlinkable and relinkable.
- L4. Replacing a session with a different one while a plan is linked is not supported.

## 7. Tracking actuals

- T1. Once linked, the system must record each stint's start and end, and which driver was in the car, from telemetry.
- T2. The system must show the car's current driver, and must show "unconfirmed" when the driver is not yet known.
- T3. The system must record, per driver, laps driven.
- T4. The system must compute the fair share itself, using the formula in section 2, the session's registered driver count and the projected lap total. The result must match how the game measures the team. The system must show, for each driver, how their laps driven stand against it, both now and as projected for the end of the race.
- T5. Spotters must be recorded by manual confirmation. The confirmation must be quick enough to make during a race.
- T6. Any stint boundary, driver or spotter must be correctable by hand. A correction must override telemetry and be marked as manual.
- T7. Recorded actuals must be kept as facts. They must not be changed by undo or by restoring a snapshot.
- T8. During the race the system must keep a working lap time, derived from observed laps. It must exclude laps that do not represent race pace, such as in-laps, out-laps and laps under caution. The planned lap time is the baseline and must not be overwritten.
- T9. When telemetry for a linked session stops and then resumes, the system must continue from the last recorded state. It must show the interruption and mark any stint it affected, so the team can correct it by hand.

## 8. Repair tracking

- RT1. While a session is ongoing, the system must detect when the car is under repair.
- RT2. The system must treat the car as under repair when either indicator is present: the game reports repair time remaining, or the car has been stationary in the pits for longer than the extended-stop threshold. The threshold is a setting, and its default is 3 minutes.
- RT3. The system must mark a repair as confirmed when both indicators are present, and as probable when only one is.
- RT4. Detection must still work when the game's repair time is not available, for example when nobody is in the car.
- RT5. While the car is under repair, the timeline must show it as in the pits, under repair, in place of the driver. It must show when the repair started and how long it has lasted, and the remaining mandatory and optional repair time when known.
- RT6. The forecast must include the repair time remaining when it is known. When it is not known, the forecast must move with the time elapsed in the pits.
- RT7. Each repair must be recorded as an actual, with its start, end, duration and whether it was confirmed or probable. Repairs must stay available for review after the race.
- RT8. Any member must be able to mark or clear a repair period by hand. A manual mark overrides detection and is shown as manual.
- RT9. A repair stop ends the stint, like any other pit stop.

## 9. Forecasting and answering questions

- F1. The system must forecast the start time and driver of the next turn.
- F2. The system must answer, for any member, when their next turn and next spotting duty are.
- F3. The system must show the forecast against the plan for every remaining turn, with the difference.
- F4. The system must show, per driver, laps still needed to reach the fair share, laps the remaining race can plausibly give them, and their remaining availability.
- F5. The system must warn when a driver is not on course to reach the fair share. The team can accept the warning or opt that driver out of the requirement. An opted-out driver stops generating that warning.
- F6. Forecasts of turn timing, alerts and plan suggestions during the race must use the working lap time, not the planned lap time. The projected lap total uses the overall average lap time, as defined in section 2.

## 10. Re-planning

- A1. The system must let the team change the remaining plan at any time during the race. Turns already completed or in progress are locked.
- A2. The user must be able to pin any future turn so that generation and suggestions leave it alone.
- A3. The system must suggest several ways to adjust the remaining plan after a departure from it, such as a crash or an extended stop. Each suggestion states its effect on availability and on the fair share.
- A4. Availability must win over the clock when suggesting changes. The clock times are for planning, and are not a thing to be protected.
- A5. The system must show the effect of any manual change on every later turn before it is applied.

## 11. Snapshots and undo

- S1. The system must record a snapshot of the plan on every change.
- S2. Each snapshot must say who changed it and when. Identity is a name chosen by the user on their device.
- S3. Any member must be able to undo a change and restore an earlier snapshot.
- S4. Undo and restore apply to the plan and to manual corrections only. They never alter turns already completed.
- S5. When two people edit at once, the later save wins. The earlier user must be able to see that it was overwritten and undo it.

## 12. Monitoring

- M1. Every team member must be able to view, live, the plan, the actuals, the forecast, the current driver and the next handover.
- M2. Changes to the plan must appear for all viewers without a reload.
- M3. Each member must be able to view the plan in their own local time.
- M4. A member's own upcoming duties must be easy to find.

## 13. Alerts

- N1. The system must integrate with Discord as a bot, and deliver alerts as messages in a Discord channel.
- N2. Alerts must address the affected member by their Discord identity.
- N3. The system must alert a member before their turn as driver. The lead time is each member's own setting (R5), 10 minutes by default.
- N4. The system must alert the next driver when the car is about to enter the pits for a handover.
- N5. The system must alert every affected member when a change to the plan alters their assignment.
- N6. The system must alert when a driver is not on course to reach the fair share.
- N7. The system must alert when a turn has no spotter, if the team has asked for spotters on that turn.
- N8. A forecast change smaller than a threshold must not generate a new alert. The threshold is a setting, and its default is 10 minutes.
- N9. The system does not escalate an unanswered alert. The team handles that itself.
- N10. An alert that asks someone to act must carry an acknowledge button. The system must record who pressed it and when, and show the acknowledgement to the team. Only the addressed member's press counts as an acknowledgement.

## 14. Time

- X1. All times must be stored in UTC.
- X2. All times must be displayed in the viewer's local time.
- X3. The system must distinguish the race clock from wall-clock time and show both where it helps.

## 15. Access

- Z1. The system is for a trusted LAN. There are no accounts, roles or permissions.
- Z2. Any person who can reach it can view and edit everything.

## 16. Open items

These are unresolved. Each needs an answer before this document is final.

1. **Ordinary stops on the timeline.** Requirement RT5 shows the car as in the pits only while under repair. Should an ordinary pit stop (fuel, tires, driver change) also show as in the pits, or keep showing the driver?
2. **Repair alerts.** Should the start of a repair, or its end, send a Discord alert?
3. **Short repairs.** An optional repair of a few seconds triggers the first indicator alone and would flash on the timeline as probable. Is a minimum duration needed before it shows?
