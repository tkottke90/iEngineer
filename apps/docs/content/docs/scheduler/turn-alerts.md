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

## Plan updates

Once the schedule is Final, the same channel gets a **Plan update** when:

- you gain or lose a slot, driving or spotting;
- your slot's start moves by more than the [off-plan threshold](/docs/scheduler/off-plan/), unless a
  new turn alert already says so;
- the schedule goes off plan (Live only);
- a driver is short of the fair share, in the plan or for 10 minutes during the race. Opted-out
  drivers are left out.

It is one message, sent after two minutes without an edit and at most every ten minutes, so a round of
changes doesn't flood the channel. Going off plan is sent at once. While the car is stopped it says
for how long, and the new turn times follow once it is running.

## Repairs

While a Live schedule is off plan because of a repair, the channel is asked **Repair** or
**Not a repair**. Anyone on the schedule who has connected Discord can answer, once. The answer is
the same correction as on the stop in the web app, which is where to change it. When the car leaves
the pits the channel is told the repair is finished.

A repair that costs less than the off-plan threshold is never asked about. Nobody is pinged, and an
unanswered question changes nothing. **Repair alerts** in the schedule's setup turns this off.
