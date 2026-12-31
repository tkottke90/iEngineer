---
title: Choose what to measure
group: Build a query
order: 5
---

Select **from**. Choose a **Source**, which decides what one row is, then a **Field**.

{% shot "explore-source", "The source and the field", width=420 %}

| Source            | One row is                        | Use it for                         |
| ----------------- | --------------------------------- | ---------------------------------- |
| Laps              | One lap of one car                | Pace and fuel                      |
| Stints            | One stint of one car              | Stint length                       |
| Pit stops         | One stop                          | Time in the pits, fuel added       |
| Car samples       | Where a car stood at an instant   | Positions and gaps                 |
| Telemetry samples | Your car's readings at an instant | Speed, throttle, brake, fuel level |

The source also decides what you can filter, group and plot by. If an option is missing, the source
can't do it. Changing the source can remove choices you had made.

The **Reference** tab describes every field and its unit.
