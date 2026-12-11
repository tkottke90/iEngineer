# Endurance Race Schedule: Requirements

Status: draft. This document states what the system must do. It does not say how.

## 1. Purpose

A team shares one car in a timed endurance race (6 to 24 hours). The system lets the team plan who drives and spots when, records who actually did, shows progress against the plan, and helps the team adjust when the race departs from it.

## 2. Definitions

- **Stint**: the period between one pit entry and the next, or between session start and the first pit entry. A drive-through, repair stop or driver change each end a stint. This is the stint definition already used by `Docs/Specs/multi-driver-tracking.md`.
- **Turn**: one or more consecutive stints by the same driver.
- **Plan**: the baseline schedule, a sequence of turns with a driver, optional spotters and a planned time window each.
- **Actual**: what telemetry or a manual correction records as having happened.
- **Forecast**: the plan re-projected forward from the latest actual.
- **Spotter**: a team member assisting the current driver. A turn can have zero, one or several.
- **DC requirement**: the iRacing team-event driver-change requirement, as exposed by `DCDriversSoFar` and `DCLapStatus`.
- **Availability**: when a member can drive or spot. It is **hard** (cannot) or **soft** (prefers not).

## 3. Roster

- R1. The system must hold a roster of team members, each identified by iRacing ID.
- R2. Each member must be able to be linked to a Discord identity.
- R3. A member's hard and soft availability windows must be recordable and editable at any time, including during the race.
- R4. Availability must apply to both driving and spotting.

## 4. Planning

- P1. The user must be able to create a schedule from: the roster, an estimated stint length, an estimated lap time, a race duration and an estimated start time.
- P2. The system must preview the resulting plan as a list of turns with planned start and end times.
- P3. The user must be able to create and keep more than one plan variant for the same event (for example, different start times or driver counts).
- P4. The user must be able to edit any turn's driver, spotters and time window by hand.
- P5. The planned finish time must be derived from the race duration, not entered. The final turn is whatever remains.
- P6. A spotter must never be the driver of the same turn. No other spotter rule is enforced.
- P7. A turn's spotter slot may be empty.
- P8. Fairness must be measured in laps. The system must convert planned time to laps using the estimated lap time.

## 5. Generating and checking plans

- G1. The system must generate candidate plans from the roster, availability, the estimated stint and lap time, and the rules in G3.
- G2. The system must present several candidates ranked, each with its trade-offs stated, not a single answer.
- G3. The rules are:
  - hard availability is never assigned;
  - soft availability is avoided where possible;
  - driving load is balanced across drivers, measured in laps;
  - a driver's consecutive time in the car and rest between turns stay within limits the team sets;
  - the DC requirement is met where possible.
- G4. Where availability and the DC requirement conflict, availability wins.
- G5. The system must warn, and never block, when a plan or an edit breaks any rule. The user can always proceed.
- G6. When no plan can satisfy the hard rules, the system must say so and name the availability window or rule that prevents it.
- G7. Generation and re-planning must return within a few seconds.

## 6. Linking to a session

- L1. A plan must be linkable to an iRacing session after the plan exists, and before the session exists.
- L2. The system must identify the team's own car among the cars in the session.
- L3. A plan must be unlinkable and relinkable.

## 7. Tracking actuals

- T1. Once linked, the system must record each stint's start and end, and which driver was in the car, from telemetry.
- T2. The system must show the car's current driver, and must show "unconfirmed" when the driver is not yet known.
- T3. The system must record, per driver, laps driven.
- T4. The system must determine, from `DCDriversSoFar` and `DCLapStatus`, how each driver stands against the DC requirement.
- T5. Spotters must be recorded by manual confirmation. The confirmation must be quick enough to make during a race.
- T6. Any stint boundary, driver or spotter must be correctable by hand. A correction must override telemetry and be marked as manual.
- T7. Recorded actuals must be kept as facts. They must not be changed by undo or by restoring a snapshot.

## 8. Forecasting and answering questions

- F1. The system must forecast the start time and driver of the next turn.
- F2. The system must answer, for any member, when their next turn and next spotting duty are.
- F3. The system must show the forecast against the plan for every remaining turn, with the difference.
- F4. The system must show, per driver, laps still needed for the DC requirement, laps the remaining race can plausibly give them, and their remaining availability.
- F5. The system must warn when a driver is not on course to meet the DC requirement. The team can accept the warning or opt that driver out of the requirement. An opted-out driver stops generating that warning.

## 9. Re-planning

- A1. The system must let the team change the remaining plan at any time during the race. Turns already completed or in progress are locked.
- A2. The user must be able to pin any future turn so that generation and suggestions leave it alone.
- A3. The system must suggest several ways to adjust the remaining plan after a departure from it, such as a crash or an extended stop. Each suggestion states its effect on availability and on the DC requirement.
- A4. Availability must win over the clock when suggesting changes. The clock times are for planning, and are not a thing to be protected.
- A5. The system must show the effect of any manual change on every later turn before it is applied.

## 10. Snapshots and undo

- S1. The system must record a snapshot of the plan on every change.
- S2. Each snapshot must say who changed it and when. Identity is a name chosen by the user on their device.
- S3. Any member must be able to undo a change and restore an earlier snapshot.
- S4. Undo and restore apply to the plan and to manual corrections only. They never alter turns already completed.
- S5. When two people edit at once, the later save wins. The earlier user must be able to see that it was overwritten and undo it.

## 11. Monitoring

- M1. Every team member must be able to view, live, the plan, the actuals, the forecast, the current driver and the next handover.
- M2. Changes to the plan must appear for all viewers without a reload.
- M3. Each member must be able to view the plan in their own local time.
- M4. A member's own upcoming duties must be easy to find.

## 12. Alerts

- N1. Alerts must be delivered through Discord.
- N2. Alerts must address the affected member by their Discord identity.
- N3. The system must alert a member before their turn as driver, with a lead time the member can set.
- N4. The system must alert the next driver when the car is about to enter the pits for a handover.
- N5. The system must alert every affected member when a change to the plan alters their assignment.
- N6. The system must alert when a driver is not on course to meet the DC requirement.
- N7. The system must alert when a turn has no spotter, if the team has asked for spotters on that turn.
- N8. A forecast that moves by a small amount must not generate a new alert. The threshold for "small" is a setting.
- N9. The system does not escalate an unanswered alert. The team handles that itself.

## 13. Time

- X1. All times must be stored in UTC.
- X2. All times must be displayed in the viewer's local time.
- X3. The system must distinguish the race clock from wall-clock time and show both where it helps.

## 14. Access

- Z1. The system is for a trusted LAN. There are no accounts, roles or permissions.
- Z2. Any person who can reach it can view and edit everything.

## 15. Open items

These are unresolved. Each needs an answer before this document is final.

1. **What the DC requirement is.** The statement that `DCDriversSoFar` and `DCLapStatus` carry the requirement has not been verified here. It is not confirmed whether the rule is a minimum laps per driver, a minimum number of drivers, or something else, or where the threshold comes from. Check a recorded team session.
2. **Lap time estimate.** Is it one value for the race, or one per driver?
3. **Fatigue limits.** The maximum consecutive turn and the minimum rest are team settings with no defaults. Defaults are needed.
4. **Race restarts and sub-session changes.** How a plan follows a restarted or replaced session is not defined.
5. **Discord delivery.** Channel message, direct message, or both, and how a member is matched to their Discord account.
6. **Alert triggers N3 to N8** were proposed in discussion and not yet confirmed.
7. **Overlap with existing work.** `multi-driver-tracking.md` mentions future issues #9 and #10 that compare stints with a schedule. Confirm whether they cover part of this.
