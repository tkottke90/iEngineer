---
title: Turn alerts
group: Your team
order: 6
---

iEngineer can tell each driver in Discord that their turn is coming. The alerts are posted by the
schedule owner's [Discord bot](/docs/user-preferences/discord-bot/).

## What has to be set

- The owner has connected a bot and picked an [alert channel](/docs/scheduler/settings-and-rules/).
- The schedule is **Final** or **Live**, and has a start time.
- Each driver has [connected their Discord account](/docs/user-preferences/discord-account/). A driver
  who hasn't is named without being pinged, and gets no button.

While anything is missing, the schedule's page says that it sends no alerts, and why.

## What you get

1. **Before your turn**, by your [alert lead time](/docs/scheduler/availability/): when you drive.
2. **At the handover**, about two laps before the car is due to stop, **only if you haven't answered
   the first one**.

Press **I'm ready** to answer. Only the driver the alert is for can, and the schedule page shows who
has. If the car enters the pits in the stint before yours and you haven't answered, you are told it
may be your turn.

Two or more stints in a row are one turn, with one alert. Spotters get none.

## When times change

- A small change updates the time in the message, without pinging you again.
- A change of more than the [off-plan threshold](/docs/scheduler/off-plan/) sends a new alert, which
  you have to answer again.
- While the car is in the pits or garage, or its telemetry stops, alerts keep the last times worked
  out while it was running. With telemetry missing the message says how old they are.
- Before the race, alerts follow the planned times.

Handover timing is an estimate from your stint length and fuel. Don't treat "box in about 2 laps" as
a pit call.

## Not yet

{% future %}
No alerts are sent about changes to who drives, going off plan, the fair share or repairs.
{% endfuture %}
