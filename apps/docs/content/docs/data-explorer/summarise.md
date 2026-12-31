---
title: Summarise and group
group: Build a query
order: 7
---

## Aggregate: many values into one

{% shot "explore-aggregate", "The aggregate editor", width=420 %}

| Aggregation     | Gives                               | Good for                                      |
| --------------- | ----------------------------------- | --------------------------------------------- |
| `avg`           | The mean                            | Typical pace                                  |
| `min`, `max`    | The lowest or highest               | Best lap                                      |
| `sum`           | The total                           | Fuel used                                     |
| `count`         | How many                            | Laps done                                     |
| `percentile`    | The value below which a share falls | Typical pace without the odd bad lap: try 0.5 |
| `stddev`        | How spread out the values are       | Consistency: smaller is steadier              |
| `first`, `last` | The earliest or latest value        | Where something started or ended              |

Not every field offers every one. You can't add up positions.

## Group: one answer each

{% shot "explore-group", "Choosing groups", width=420 %}

Group by up to two of **driver**, **car**, **class**, **stint** or **session**. With more than one
session, **session** is added for you and counts as one of the two.

## Keep the top few

With a group, set **Rows** (or **Lines**) to **lowest** or **highest** and choose **K**. For the ten
fastest teams: `min` lap time, grouped by car, **lowest** 10.

{% shot "explore-bars", "Best lap by team, shown as bars" %}
