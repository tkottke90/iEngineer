# Design: repair alerts in Discord (sub-project 7d)

**Status:** approved 2027-01-01. Issue #88.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md`: N11–N15, A6c, A6d, RT3, RT4, RT8.
**Builds on:** `discord-schedule-alerts.md`, `discord-plan-alerts.md`, `schedule-actuals.md`, `schedule-corrections.md`.
**Scope:** `apps/server`, `apps/frontend`, `packages/types`, `apps/docs`, one additive migration. Stacked on part 2.

## Intent

A repair is guessed from how long a stop runs, or read from the game. The people watching know which it was. The channel is asked, and told when the car is back.

## Goals

- When the schedule is off plan with a repair behind it, the channel is asked whether it is one.
- Any team member can answer from Discord, once; the answer shows in the web app, where it can be changed.
- The team hears when the repair ends.
- The **Repair alerts** switch turns all of it off.

## Non-goals

Pinging anyone, chasing an unanswered question (N9), merging with the plan update, detecting penalties.

## Anti-goals

- A question about a stop too small to matter.
- Two different answers showing in Discord and the web app.

## Approaches

| Approach                                           | Trade-off                                                               |            |
| -------------------------------------------------- | ----------------------------------------------------------------------- | ---------- |
| A. Check the recorded stops on part 1's 15 s check | One truth with the web app, survives restarts; up to 15 s late          | **picked** |
| B. React to pit events                             | Instant, but a stop becomes a repair later, and a restart misses events | rejected   |
| C. Ask on the off-plan switch                      | Misses a repair that starts while already off plan                      | rejected   |

Combining the question with the plan update's off-plan line was also considered and rejected: two messages are clearer, and only one of them has buttons.

## 1. When it asks

A Live schedule with a channel, a usable bot and **Repair alerts** on. A stop of the linked race is asked about when all of:

- it is classed as a repair, by the game or by its length, including one with a driver change;
- nobody has already set it by hand;
- the schedule is off plan (A6c);
- the incident it belongs to has cost more than the off-plan threshold, even if something else put the schedule off plan first;
- it is still open, or ended within the last 15 minutes, so switching alerts on mid-race does not post a backlog (builder's-check call).

Each stop is asked about once. With the default thresholds (repair 3 min, off plan 10 min) a short repair is never asked about.

**One stop, one identity (a fix this needs first).** A stop under way takes its entry time from the pit-entry event, and the finished record takes it from the telemetry frame. Corrections match that time exactly, so one made while the car is in the pits is very likely lost when it leaves. Corrections and alert state will instead match a stop whose entry time is within 60 s. This also fixes the web app.

## 2. The messages

Neither pings anyone.

```
The car has been stopped 11 min with a suspected repair. Is it one?
[ Repair ]  [ Not a repair ]
   → (buttons gone) Marked a repair by Sam at <t:…:t>

Repair finished: 23 min in the pits.
```

- An answer removes both buttons. The message shows the current answer and who gave it, whether given in Discord or the web app. To change it, use the web app; the message follows.
- **Finished** is a new message, sent when the car leaves the pits, if the stop was asked about and still counts as a repair.
- A stop first seen after it ended gets one message, in the past tense with the buttons, and no finished message.
- After a plan update for going off plan, the question is posted second.

**Found in review:**

- The stop under way takes the entry time from the client's own record when there is one, so it matches the finished record to the instant. The 60 s rule covers the rest.
- The "already answered" check is made under the schedule's lock.
- A failed edit is tried again at each check.

## 3. Answering

- Only a schedule member who has connected Discord. Anyone else gets a private note saying how to connect.
- **Repair** marks the stop a confirmed repair and keeps its kind, so a driver change stays one. **Not a repair** clears it (N13). Both are the existing correction on the stop, by the presser, shown as manual. A stop already set by hand, in either place, cannot be answered again from Discord.
- This needs one change to corrections: the `repair` field accepts `true` (confirmed) as well as `false`. Today a repair guessed from its length stays "probable" after being marked by hand.
- The change log keeps each change of answer. A second press that arrives before the buttons are gone gets a private note saying who answered.
- A Completed schedule refuses, as the web app does.

## 4. State

One additive `jsonb` column on `schedules`: per stop asked about, its message, what the message shows, and whether the finish was posted. Saved before posting, so a restart cannot post twice. A failed post is tried 3 times.

## 5. Testing

- Unit: which stops to ask about, and what each message should now show, as pure functions; the correction's `true`.
- Orchestration with Discord stubbed and signed presses: ask, answer, change, a web answer updating the message, finish, restart, failed post, an unlinked presser.

Also: the Repair alerts help text, `contracts/discord.md`, the plan's table, `apps/server/AGENTS.md`, the Scheduler docs and screenshots. Additive, so a minor release.

## Left to the builder

Module layout, the state's shape, `custom_id` data, wording.

## Found in a simulated race

- Corrections apply to a stop still under way, not only once it is recorded, so an answer given from the pits shows at once.
- A repair marked by hand before anyone was asked posts no question, and still reports its end (N14).
