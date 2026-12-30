---
title: What gets recorded
group: Race day
order: 12
---

Once linked, iEngineer keeps the record from telemetry.

{% shot "race-record", "Laps per driver and pit stops", width=420 %}

- **The driver in the car**, and laps per driver. It says **unconfirmed** when it doesn't know.
- **Stints**, one per trip out of the pits.
- **Pit stops**, each with its duration and kind.

| Stop kind     | Meaning                              |
| ------------- | ------------------------------------ |
| Ordinary      | No driver change                     |
| Driver change | A different driver left than arrived |
| Repair        | Longer than the repair threshold     |
| Tow           | The car was towed in                 |

A repair is **confirmed** when the game reported repair time, and **probable** when only the length
of the stop suggests it, for example with nobody in the car.

{% shot "race-incident", "A tow and repair in progress", width=420 %}

An **incident** joins a tow or contact with the repair that follows, and runs until the car is back
at race pace.

## Gaps and several drivers

If telemetry stops and resumes, the record carries on and marks the gap, so you can
[correct](/docs/scheduler/correct-the-record/) the affected stint. Several members' apps can feed one
race, together or in turn, without counting laps twice.

A spotter can't be detected. The planned spotter is recorded unless you correct it.

{% future %}
The team should be asked in Discord to confirm each detected repair. No such message is sent yet.
Confirm or clear repairs on the schedule page. Follow
[issue 88](https://github.com/tkottke90/iEngineer/issues/88).
{% endfuture %}
