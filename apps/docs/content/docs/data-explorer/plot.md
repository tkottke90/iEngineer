---
title: Plot over a race
group: Build a query
order: 8
---

An **axis** turns one answer into a line over time.

{% shot "explore-axis", "The axis editor", width=420 %}

| Axis             | One point per                      | Use it to                       |
| ---------------- | ---------------------------------- | ------------------------------- |
| **lap**          | Lap number                         | Follow the race                 |
| **stint**        | Stint                              | Compare stints as totals        |
| **lap in stint** | Lap counted from the stint's start | Lay stints on top of each other |
| **driver stint** | A driver's 1st, 2nd … stint        | Compare a driver with themself  |
| **lap distance** | A tenth of a lap                   | See where on track, in samples  |

{% shot "explore-stints", "Two stints laid over each other, each with its average" %}

Here **lap in stint** with **group: stint** shows whether the second stint faded more than the first.

## Smooth it or add it up

Both are under **aggregate**, once there is an axis.

- **Rolling** averages the last few laps at each point. It smooths out traffic.
- **Running total** adds up as the race goes on, such as fuel burned.

{% shot "explore-cumulative", "Fuel used so far, lap by lap" %}

You can use one or the other, not both.
