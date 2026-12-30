---
title: Overview
section: Scheduler
sectionOrder: 6
order: 1
---

A schedule plans who drives and spots, and when, in a timed endurance race. It then records what
really happened and helps you adjust. Open it from **Schedule** at the top of the web app.

## Words used here

| Word     | Meaning                                                                   |
| -------- | ------------------------------------------------------------------------- |
| Slot     | One stint-sized piece of the plan, with a driver and optionally a spotter |
| Stint    | What actually happened between one pit stop and the next                  |
| Turn     | Slots in a row held by the same driver                                    |
| Plan     | Who should drive when                                                     |
| Actuals  | What the car really did, from telemetry or your corrections               |
| Forecast | The plan re-projected from what has happened so far                       |

## The five statuses

| Status      | Meaning                                        | Set by       |
| ----------- | ---------------------------------------------- | ------------ |
| Draft       | Still being built. The team link already works | The owner    |
| Signup open | The team is filling in slots                   | The owner    |
| Final       | Signup is closed. The plan can still be edited | The owner    |
| Live        | The race is running                            | **Go Live**  |
| Completed   | Over. Nothing in it can change                 | **End race** |

Draft, Signup open and Final are labels. They don't lock anything.

## Your schedules

{% shot "schedule-list", "The schedule list, with one schedule in each status" %}

The list shows the schedules you own or have joined, live ones first. **Where it stands** counts the
positions still open and the warnings. The buttons above the list filter by status.

## Who can do what

The person who creates a schedule is its **owner**. Everyone who joins is a **member**.

| Action                                               | Owner | Member |
| ---------------------------------------------------- | ----- | ------ |
| See the plan and share the team link                 | Yes   | Yes    |
| Set or clear any driver or spotter, and pin slots    | Yes   | Yes    |
| Set their own availability and preferences           | Yes   | Yes    |
| Generate a plan that fills only open positions       | Yes   | Yes    |
| Correct the race record                              | Yes   | Yes    |
| Regenerate everything, replacing names               | Yes   | No     |
| Change settings, rules or status, and remove members | Yes   | No     |
| Link a session, go live and end the race             | Yes   | No     |
| Copy or delete the schedule                          | Yes   | No     |

Nobody can change another member's availability or preferences. Ownership can't be handed over.
