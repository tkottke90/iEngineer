---
title: Show race data
group: Overlays
order: 9
---

An overlay reads race data by name, such as `player.lastLapTime`. You don't have to remember the
names.

## Fields

Open the **Fields** tab. Select a field to insert it where your cursor is. Each shows its value and
meaning.

{% shot "overlay-fields", "The Fields tab", width=360 %}

| Group                       | Holds                                   |
| --------------------------- | --------------------------------------- |
| `player`                    | Your car and its driver                 |
| `camera`                    | The car on camera                       |
| `standings`                 | Every car, in order                     |
| `battles`                   | Cars close to each other                |
| `session`                   | Track, session type, time and laps left |
| `fuel`, `laps`, `telemetry` | Your car's figures                      |
| `meta`                      | Whether the data is current             |

**Full reference** lists every field. A value the car doesn't send is empty, and shows as `—` through
a filter. It is never shown as zero.

## Metrics

A **metric** is a figure calculated from your laps and stints, such as average lap. The **Metrics**
tab lists the built-in ones for each target: your car, the car ahead, the leader, each teammate and
so on. **Insert comparison** adds several side by side.

{% shot "overlay-metrics", "The Metrics tab", width=360 %}

Metrics you make in the Data Explorer appear under **Fields**. An overlay uses its **owner's**
metrics, even when someone else shows it.
