---
title: Your first query
group: Learn the ideas
order: 3
---

You need one finished or running session.

## 1. Start from an example

Open the **Examples** list and pick **Average pace**. It runs at once.

{% shot "explore-examples", "The built-in examples", width=360 %}

The answer is one number: the average of every clean lap by **every car** in your newest session.
That is rarely what you want.

## 2. Narrow it to your car

Select **+ filter**, and under **Cars** tick **Your car**. Then select **Run**.

**Nothing changes until you select Run.** Editing a button only edits the query.

{% shot "explore-value", "Your car's average: 2:18.735 over 21 laps" %}

## 3. Split it by driver

Select **+ group**, tick **driver**, and **Run**. The one number becomes a row for each driver.

{% shot "explore-by-driver", "The same 21 laps, by driver" %}

Jordan's 10 laps and Priya's 11 are the 21 from before. The table ranks **highest first**, so with lap
times the **slowest driver is on top**.

## 4. See it over the race

Set **axis** to **lap** and **Run**.

{% shot "explore-over-laps", "Each lap, one line per driver" %}

Now there is a point for every lap. The gap in the middle is the pit stop: those laps don't count for
pace. With one lap per point there is nothing to average, so **aggregate** reads **each lap**.

The address of the page holds the query. Bookmark it, or send it to a teammate, who sees it run on
sessions they are allowed to see. **Back** returns to your previous query.
