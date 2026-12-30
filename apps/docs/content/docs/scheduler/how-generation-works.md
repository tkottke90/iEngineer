---
title: How the generator decides
group: Planning
order: 9
---

## What it never does

- Put anyone in an hour they marked **Can't**.
- Make someone spot their own slot.
- Change a pinned slot, or a named position unless you chose **Regenerate everything**.

A name you set that breaks a rule is kept, and reported as a warning.

## What it trades off

Everything else is weighed against each other:

- how evenly the laps are shared;
- whether each driver reaches fair share;
- your [rules](/docs/scheduler/settings-and-rules/);
- **Rather not** hours;
- preferred hours and target stints.

The three candidates weigh these differently:

| Candidate            | Cares most about                       |
| -------------------- | -------------------------------------- |
| Most even laps       | A small gap between the most and least |
| Fewest warnings      | Rules first, then Rather not hours     |
| Most preferences met | Preferred hours and target stints      |

Two candidates can come out the same. That means there was no real trade to make.

## Good to know

- The same inputs always give the same plans. Running it again won't roll new ones.
- It is a quick search, not proof of the best possible plan. Check it, and edit it.
- Spotting never counts toward laps or fair share.
