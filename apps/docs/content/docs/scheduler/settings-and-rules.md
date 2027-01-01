---
title: Settings and rules
group: Set up a schedule
order: 3
---

## Rules

{% shot "schedule-rules", "The rules in the setup drawer", width=360 %}

Rules describe what your team wants the plan to respect. **A broken rule warns. It never blocks.**

| Rule                      | Meaning                                                     | Off when  |
| ------------------------- | ----------------------------------------------------------- | --------- |
| Max stints in a row       | No driver drives more than this many back to back           | Not set   |
| Min rest between turns    | Time a driver gets between the end of one turn and the next | Not set   |
| Min stints per driver     | Every driver drives at least this many                      | Not set   |
| Spotter is not the driver | Nobody spots their own slot                                 | Always on |

Rules apply to every driver. There are no per-driver rules.

## Off-plan threshold

How far the race may drift before iEngineer calls it
[off plan](/docs/scheduler/off-plan/). The default is 10 minutes. The drawer shows it as a share of
your stint length: with long stints, a small value will trip on normal variation.

## Repair threshold

A stop longer than this counts as a repair. The default is 3 minutes.

{% shot "schedule-thresholds", "The thresholds and the repair alert switch", width=360 %}

## Repair alerts

When the schedule is [off plan](/docs/scheduler/off-plan/) because of a repair, the channel is asked
whether it is one, and told when the car is back. Turn this off here. See
[Turn alerts](/docs/scheduler/turn-alerts/).

## Alert channel

The owner picks the Discord server and channel that the schedule's
[turn alerts](/docs/scheduler/turn-alerts/) post to, at the foot of the setup drawer. It saves as soon
as you pick it.

Then select **Send test** and press **Confirm** on the message in Discord. It shows that the bot may
post in that channel and that its buttons reach your server. If the server cannot be reached by
Discord, the schedule's page says the alert buttons will not work.

{% shot "schedule-alert-channel", "Choosing where alerts post", width=360 %}
