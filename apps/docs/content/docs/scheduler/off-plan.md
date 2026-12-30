---
title: When the race goes off plan
group: Race day
order: 13
---

{% shot "off-plan-banner", "The banner on the schedule page", width=640 %}

A schedule goes **off plan** when either:

- an incident still in progress has cost more than the off-plan threshold, or
- the forecast has drifted from the plan by more than it.

A smaller incident is recorded, but nothing changes. The schedule comes back **on plan** when the
incident is over and the forecast is within the threshold again.

The race end doesn't move. If you fall behind, the last slot is shortened or dropped. If you get
ahead, a slot with no driver is added.

## Protect what matters

{% shot "slot-pinned", "Driven slots, the current one, and a pinned slot", width=480 %}

Slots already driven or under way are locked. **Pin** any later slot you don't want moved, such as
the finishing stint.

## Adjust

The live view offers **Ways to adjust**: keep the driver in, change driver in the garage, or also
move people to clear the clashes. See
[Follow the endurance plan live](/docs/race-control/endurance-live/). Nothing changes until someone
applies one, and it can be undone.

{% future %}
Nobody is told when a schedule goes off plan, or when their start time moves. Someone has to be
watching. Follow [issue 88](https://github.com/tkottke90/iEngineer/issues/88).
{% endfuture %}
