---
title: Read the result
group: Build a query
order: 9
---

## Views

Under **show**, a number has one view, a table can be **table** or **bars**, and a chart is **lines**.

{% shot "explore-show", "Settings for a chart", width=420 %}

- **No data**: **break** leaves a gap, **connect** joins across it, **zero** draws it as 0. Use
  **zero** with care: it shows something that didn't happen.
- **Y scale**: automatic, or set your own limits.
- **Flagged laps**: hide in, out and invalid laps, or draw them hollow.

Point at a chart to read the values.

## Order

Tables and bars list the **best first**: the quickest times, the leading places, the steadiest driver.
Counts and totals, such as laps or fuel, list the largest first. When a chart has more lines than it
shows, the best are kept.

## Layers

With a chart of cars, **layers** adds pit stops, stint starts and driver changes as marks on the
axis, and a **reference line**: each line's own average or best, drawn flat.

{% shot "explore-markers", "Lap times by driver, with the driver change and each average" %}

## Notes under the result

- **Car data shown for your cars only**: rivals were left out of a fuel or pedal query.
- A count such as **10 of 24 lines**: the rest were cut. Use the top or bottom K to choose which.
- A car pick that matched nobody, such as **car ahead** when you lead.

{% shot "explore-car-data", "Fuel by car: only yours appears" %}

## Live sessions

A query over your live session updates by itself, within a couple of seconds for laps and pit stops
and at most every 10 seconds for samples. It pauses while the tab is hidden.
