---
title: Save metrics
group: Use it
order: 11
---

A **metric** is a saved query. Save the ones you ask often, and show them in your overlays.

## Save one

Run a query, select **Save as metric** and name it. The **slug** is the short name overlays use.

{% shot "explore-save", "Saving a query", width=420 %}

A metric remembers what to measure, not who or when. The sessions and the car and driver filters are
left out, so it works for any car in any race.

It can't be saved if it is **grouped**, or plotted by **lap in stint**, **driver stint** or **lap
distance**. The button says why.

## The Metrics tab

{% shot "metrics-list", "Your metrics and the built-in ones, with your values" %}

The values are for the session and car chosen at the top. **Edit** opens a metric's query again; then
**Update metric** or **Save as new**. Built-in metrics can't be changed: use **Copy to mine**. You can
have 25.

## In an overlay

A metric is `metrics.<slug>.<who>`, such as `metrics.avg_lap.player`, where who is `player`, `ahead`,
`leader` and so on. See [Show race data](/docs/stream-control/race-data/). If you rename a slug,
overlays that use the old one need the new one.
