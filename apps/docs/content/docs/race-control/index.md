---
title: Overview
section: Race Control
sectionOrder: 4
order: 1
---

Race Control shows your race as it happens. It has three views, and you switch between them at the
top of the page.

{% shot "rc-header", "The controls at the top of Race Control, as an admin in two live schedules sees them" %}

| View     | For                                                                                  |
| -------- | ------------------------------------------------------------------------------------ |
| Driver   | [Reading a few numbers at a glance while you drive](/docs/race-control/driver-view/) |
| Spotter  | [Watching the race and planning stops](/docs/race-control/spotter-view/)             |
| Schedule | [Following your team's endurance plan](/docs/race-control/endurance-live/)           |

## Switch views automatically

Tick **Auto** to move to the Driver view when you get in the car, and to the Spotter view when you
get out. A view you pick by hand stays until you next get in or out.

Auto needs your [iRacing account linked](/docs/user-preferences/iracing-account/). It is off until
you turn it on, and each browser remembers its own choice.

## Which car you see

You see your own car. Two more pickers appear only when they apply:

- **Car**, for admins, who can follow any car. A car marked **full telemetry** is the one with fuel,
  inputs and a pit plan. Others show only what the whole field shows.
- **Schedule**, if you are in two or more live schedules.

## If you see "No live session"

{% shot "rc-no-session", "What someone with no car in the live session sees" %}

iEngineer does not know a car in the live session is yours. Sign in on the
[desktop app](/docs/installation-setup/desktop-app/) on the racing PC, or
[link your iRacing account](/docs/user-preferences/iracing-account/). The page updates by itself.

## Is it live?

The tag at the top right says **Live** while data is arriving, **Stale** when it has stopped coming,
and **Idle** when there is nothing to show. The numbers dim while they are stale.
