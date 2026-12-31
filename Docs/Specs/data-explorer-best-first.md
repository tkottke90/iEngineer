# Design: Data Explorer ranks best first, and positions read the right way up

**Status:** Implemented. **Size:** small change, in the Data Explorer docs pull request.

## Why

A new user reads rank 1 as the fastest and a rising line as doing well. Today a lap time table ranks the slowest first, and a position chart draws 1st at the bottom. The same order also decides which lines survive the cap, so a lap time chart with over 10 cars shows the 10 slowest.

## Goals

- With no explicit choice, rows and lines are ranked best first, including which ones the cap keeps.
- Position and class position charts have 1st at the top.
- The docs drop the two workaround notes.

## Non-goals

- Lap time charts: slower stays higher.
- Overlay charts (already labelled "faster"), and the metric field page's own order switch.
- A new control. Choosing **highest** or **lowest** works as today.

## Rule

Lowest first when the aggregation is `avg`, `min`, `max`, `percentile`, `first` or `last` of `lap_time`, `duration_s` (pit stop), `position`, `class_position` or `gap_to_leader`, and for `stddev` of `lap_time`. Highest first for everything else, including every `count` and `sum`.

## Approaches

1. **The server ranks best first (chosen).** Tables, bars and the cap are all right.
2. The web app reorders. No contract change, but the cap still keeps the slowest lines.

## Changes

- The rule is one pure function; `explore-query.utils.ts` uses it when there is no `topK`.
- `lines-view.tsx` reverses the y axis for `position` and `class_position`.
- `contracts/explore-api.md`: "else descending" becomes the rule above.
- Docs: remove the notes, correct the diagrams' row order, retake the screenshots.

## Versioning

`AGENTS.md` counts a non-additive contract change as breaking. **This one is released as a minor:** the only consumer is the web app, which ships in the same image as the server, so nothing older can meet the new order. The contract says so.

## Left to the builder

Where the function lives, and its tests.
