# Design: Data Explorer driver stint axis

**Status:** Proposed, awaiting approval.

## Intent

Compare drivers stint for stint: average lap time per stint, one line per driver, with every driver's first stint at x = 1. The `stint` axis uses the car's stint number, so drivers who take turns never line up.

## Goals

- A `driverStint` axis ("Driver stint") on the `laps` and `stints` sources: a driver's 1st, 2nd, 3rd stint in the session.

## Non-goals

- A new chart type, or the wider Data Explorer usability work.
- Changing what a stint is. Each pit exit starts one, so a double stint counts as two, as does the run after a drive-through.

## Approaches

- **A. A server-side axis (chosen).** Numbers come from the full `stints` table, so filters cannot shift them, and the query stays in the URL.
- **B. Renumber in the browser.** Smaller, but the browser only sees stints that returned data. A stint with no valid laps would silently renumber the later ones.

## Design

- **Numbering:** per session and driver, over all their stints in start order, computed before any query filter. A driver who changes cars within a session keeps counting.
- **Meaning:** the axis works with any group. Without a driver group, x = 1 pools every driver's first stint.
- **Unchanged:** the `stint` axis, the `stint` group and the stint filter still use the car's stint number.
- **Gaps:** a stint with no matching laps keeps its number, and the line breaks there instead of running through it.
- **Live:** the query reads `stints`, so a live result refreshes when stints change.
- **Saved metrics:** a `driverStint` query cannot be saved as a metric, like `lapInStint`.
- **Contract:** an added axis value in `explore-api.md`; nothing existing changes.

### Line layers in the same change

The page stops offering `count` and `sum` as a line layer, and does not draw one from an old link. Neither is on the field's scale: lap counts on a lap-time axis flattened the chart that prompted this. The API still accepts them.

## Left to the builder

SQL shape, labels and reference-page wording, and tests.
