---
title: Warnings and fair share
group: Planning
order: 7
---

## Warnings

{% shot "schedule-warnings", "A warning", width=420 %}

| Warning         | Raised when                                       |
| --------------- | ------------------------------------------------- |
| Availability    | Someone is on a slot in an hour they marked Can't |
| Spotter         | Someone drives and spots the same slot            |
| Stints in a row | A driver goes over the limit                      |
| Rest            | A turn starts too soon after the last one         |
| Minimum stints  | A driver has fewer than the minimum               |

Nothing is ever blocked. Fix a warning or accept it.

## Fair share

iRacing requires each registered driver to do a minimum share of the laps. iEngineer works it out as:

**fair share = team laps ÷ number of drivers × 0.25, rounded up**

While planning, team laps are the race duration divided by your planned lap time, and the driver
count is the number of members on the schedule. Both are estimates. During the race the projected lap
total is used.

The roster stands in for the drivers your team registered in iRacing, which the game doesn't tell
iEngineer. If your roster holds spotters who won't drive, the real figure is **higher** than shown.

## Accept that a driver won't make it

The team should be able to opt a driver out, which stops the fair-share warning for them.

{% future %}
There is no control for this in the web app yet. The server supports it, but you can't set it.
Follow [issue 89](https://github.com/tkottke90/iEngineer/issues/89).
{% endfuture %}
