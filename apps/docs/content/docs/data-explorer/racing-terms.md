---
title: Racing terms that change your numbers
group: Learn the ideas
order: 4
---

Get these wrong and the numbers look wrong.

## Stints, in laps and out laps

A **stint** is a car's run between stops. The **in lap** is the one that ends in the pits, and belongs
to the stint it ends. The **out lap** starts the next one.

[![Laps around a pit stop: the in lap ends one stint and the out lap starts the next](/img/stint-anatomy.svg)](/img/stint-anatomy.svg)

## Valid for pace

**Valid for pace** leaves out in laps and out laps. For your own car it also leaves out laps on pit
road, under caution, with missing data, cut short, or far slower than your usual pace.

Lap time queries use **only** these laps unless you change the filter to **any**. Here the filter is
off, and the slow laps show as hollow points.

{% shot "explore-flagged-laps", "The first lap, the in lap and the out lap" %}

There is also **valid for fuel**: your own laps whose fuel use was measured cleanly.

## "No data" is not zero

Something nobody recorded shows as **No data**: a blank in a table, a gap in a line. It is never
counted as 0, so one missing lap can't drag an average down.

## Your data and everyone's

| Kind           | What                                      | Which cars     |
| -------------- | ----------------------------------------- | -------------- |
| **Field data** | Lap times, positions, gaps, pit stop time | Every car      |
| **Car data**   | Fuel, pedals, pit service                 | **Yours only** |

iRacing doesn't share a rival's fuel, so no query can show it.
