---
title: When a result is empty or odd
group: Use it
order: 13
---

## "No data"

{% shot "explore-no-data", "The leader's fuel: never available" %}

Check, in this order:

1. **Is it someone else's car data?** Fuel and pedals are only yours.
2. **Do your filters leave any rows?** In and out laps are never valid for pace, and a short stint may
   have nothing else.
3. **Is the session right?** With none chosen it is your newest, which may be a short practice.
4. **Is it an old session?** Sessions recorded before car classes were stored have none, so a class
   filter finds nothing.

## Numbers that look wrong

| What you see                      | Why                                                         |
| --------------------------------- | ----------------------------------------------------------- |
| An average slower than you expect | The query covers **every car**. Filter to yours             |
| The slowest is ranked first       | Tables rank highest first. Choose **lowest** under **Rows** |
| Very slow laps in a chart         | **Valid for pace** is set to **any**                        |
| Gaps in a line                    | No data there, or a pit stop                                |
| Nothing changed after an edit     | Select **Run**                                              |

## Errors

| Message or problem  | What to do                                                    |
| ------------------- | ------------------------------------------------------------- |
| No sessions yet     | Race with the desktop app signed in                           |
| Session not found   | It isn't one of yours. A shared link only shows your sessions |
| The query timed out | Ask for less: fewer sessions, or a shorter window             |
| A choice is missing | The source doesn't support it. See the **Reference** tab      |
| Pick cars by number | That only works with one session                              |
