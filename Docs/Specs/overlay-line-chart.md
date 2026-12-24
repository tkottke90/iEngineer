# Design: `line_chart` in overlays

**Status:** Implemented (2026-12-24).
**Extends:** `overlay-charts.md`. Everything there holds unless this says otherwise (server-drawn SVG, `_chart/` route behind the URL key, drawn once per page load, placeholders, sample data).

## Intent

A user builds a series metric and draws it on their overlay as a line graph.

## Non-goals and anti-goals

- No live updating, no grouped queries (they cannot be saved as metrics), no value metrics, no `teammates` lines.
- Never a line across laps that have no data.

## Approaches

|                                         | How                                          | Trade-off                                                           |
| --------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------- |
| **A. `line_chart` (chosen)**            | A third template function on the same route. | Small; each function keeps arguments that fit it.                   |
| B. One `chart(type=…)`                  | One function for all types.                  | Arguments differ by type, and two ways to draw the existing charts. |
| C. A Nunjucks macro over `data.metrics` | The template writes the SVG.                 | Updates live, but OBS's browser draws it, which was ruled out.      |

The user chose A.

## Template function

```njk
{{ line_chart(metric='my_lap_trend', who=['player', 'classAhead'], last=20) }}
```

- `metric`: any **series** metric, built-in or the overlay owner's, by lap or by stint.
- `who`: one to four car or driver aliases. Default `['player']`.
- `last`: how many of the newest laps or stints along the x axis, 2 to 60, default 20. The metric's own `limit` applies first.
- `legend`: `above` (default), `below`, `left` or `right`. `stint_chart` takes it too.
- `width`, `height`, `title` as the others. The title defaults to the metric's name. Default size 800 by 360.

## The graph

```
MY LAP TREND                   ● P2 Rivera   ● P1 Rossi
1:33 ┤  •
     │    •─•        •─•
1:32 ┤  ○───○─○──○       ○─○                  ▼ faster
     └──────────────────────────
       L10      L15        L20
```

- One line per entry, in its own colour, labelled in the legend by position and name as `compare_chart` does. An entry with no points says "no data" there; if all have none, a placeholder.
- X is the lap (`L12`) or stint (`S3`) number. All lines share the axis: the newest `last` numbers up to the highest any entry has. A lapped car's line ends earlier.
- A missing number breaks the line. A point with no neighbour is a dot.
- The newest point is hollow when it comes from the lap or stint in progress.
- Y is in the field's unit: lap times as `1:32.450`, other seconds as seconds (stint duration as `h:mm:ss`), fuel in litres, speed in km/h, anything else as a number. Larger is higher. It does not start at zero. Lap times are marked "▼ faster".

## Data

- Each entry is evaluated as its series when the image is requested, one at a time on the overlay metrics pool.
- The holder's per-field car restriction applies: another car's fuel, speed or pedal data reads as no data unless they may see it.
- A telemetry metric has no rivals' data at all; only `player` and `current` can have points.
- The common lap rule applies to `lap_time` metrics only. Other fields use the metric's own filters, so the graph matches the number the user built.

## Also

- Utility tab (Charts group), autocomplete and the References page list it, from the same catalogue.
- Sample data for `?source=sample`.
- Additive: update `contracts/overlays.md`.

## Left to the builder

Tick spacing, legend layout, colours (reuse the driver colours), and how sample series look.
