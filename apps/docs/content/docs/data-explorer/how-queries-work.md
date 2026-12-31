---
title: How a question becomes a query
group: Learn the ideas
order: 2
---

Think of your race as a spreadsheet. With laps, there is **one row for each lap of each car**, and a
column for the lap time, the fuel used, the driver and so on.

A query takes those rows and boils them down. To answer "what was each of our drivers' average lap?"
you would pick the laps, keep your car's clean ones, sort them into a pile per driver, and average
each pile. A query is those same steps.

[![The five steps of a query: from, where, group, aggregate, show](/img/query-pipeline.svg)](/img/query-pipeline.svg)

In the app, each step is a button. Read them from left to right like a sentence.

{% shot "explore-bar", "A query: your car's clean laps, averaged for each driver", width=480 %}

| Button        | The question it answers               |
| ------------- | ------------------------------------- |
| **from**      | What am I measuring?                  |
| **sessions**  | In which races?                       |
| **where**     | Which rows count?                     |
| **group**     | One answer each for whom?             |
| **aggregate** | How do many values become one?        |
| **axis**      | Do I want to see it change over time? |
| **show**      | How should it look?                   |

## What kind of answer you get

This is the part that confuses people, and it follows one rule. **The group and the axis decide the
shape.**

[![The same laps as a number, a table and a chart](/img/result-shapes.svg)](/img/result-shapes.svg)

| You set          | You get  | Because                                  |
| ---------------- | -------- | ---------------------------------------- |
| No group or axis | A number | All the rows become one value            |
| A group          | A table  | One value for each pile                  |
| An axis          | A chart  | One value at each step, such as each lap |

{% shot "explore-value", "No group, no axis: one number" %}

That 2:18.735 is the average of 21 laps of one car. Keep it in mind: the next page takes it apart.
