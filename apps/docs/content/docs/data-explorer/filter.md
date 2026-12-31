---
title: Choose sessions and filter
group: Build a query
order: 6
---

## Sessions

With none chosen, a query uses your **newest session**. Choose up to three to compare races; each
becomes its own group.

{% shot "explore-sessions", "Choosing sessions", width=420 %}

## Filters

{% shot "explore-cars", "The filters for laps", width=360 %}

- **Cars.** Tick **Your car**, **Car ahead**, **Car behind**, **Leader** or **Class leader**, or
  choose cars by number (one session only). Up to 12.
- **Class**, **driver id**, **stint**: narrow to those. A stint can be a number or `last`.
- **Valid for pace** and **valid for fuel**: see
  [racing terms](/docs/data-explorer/racing-terms/).
- **Window**: **all**, the **last N** rows, or the **last stint**.

**Car ahead** and the others are worked out **every time the query runs**, from the standings then.
In a live race the chart follows whoever is ahead now, not whoever was ahead when you built it.
