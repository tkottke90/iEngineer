---
title: Charts
group: Overlays
order: 11
---

Three chart types, drawn by the server. Add one with a single line.

{% shot "overlay-charts", "Compare, stint and line charts with sample data" %}

{% raw %}

```njk
{{ compare_chart(metric="average-lap", who="player,ahead,behind,leader") }}
{{ stint_chart(metric="average-lap") }}
{{ line_chart(metric="lap-time", who="player,ahead", last=20) }}
```

{% endraw %}

| Chart           | Shows                              | `metric` must be                     |
| --------------- | ---------------------------------- | ------------------------------------ |
| `compare_chart` | One figure for several cars        | A lap time figure                    |
| `stint_chart`   | Lap time for each stint, by driver | A lap time by stint                  |
| `line_chart`    | Up to four lines over laps         | A series, one value per lap or stint |

Options: `width`, `height`, `title`; `legend` (`above`, `below`, `left`, `right`) on stint and line
charts; `last` (2 to 60, default 20) on line charts.

A chart is drawn when the page loads and stays until it reloads. If it can't be drawn, it says why in
its place, for example that there is no session or no laps yet.
