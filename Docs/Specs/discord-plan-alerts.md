# Design: plan updates in Discord (sub-project 7c)

**Status:** approved 2027-01-01. Issue #88.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md`: N5, N6, N8, A15, F5.
**Builds on:** `discord-schedule-alerts.md` (part 1), `schedule-off-plan.md`, `schedule-forecast.md`.
**Scope:** `apps/server`, `apps/docs`, one additive migration. Stacked on part 1.

## Intent

Part 1 tells a driver their turn is coming. It does not tell the team that the plan has changed under them. This adds one message, "Plan update", for everything else the team needs to hear, without flooding the channel.

## Goals

- Members whose assignment changes are told.
- The team is told when the schedule goes off plan.
- A driver not on course for fair share is flagged, before the race and during it.
- One message carries all of it. No runs of consecutive posts.

## Non-goals

Repair alerts (part 3), acknowledge buttons on updates, a switch to turn updates off, changes to part 1's turn alerts, new web pages.

## Anti-goals

- A ping per tap while someone is editing.
- The same news twice, from an update and a turn alert.
- A warning that flickers with lap pace.

## Approaches

| Approach                                                                  | Trade-off                                                                |            |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------- |
| A. Compare the plan with a stored snapshot of what the team was last told | Undone edits cancel out, survives restarts; cannot say who edited        | **picked** |
| B. Build the message from the change log                                  | Names the editor, but must net out edits, and moved times are not logged | rejected   |
| C. Every source queues a notice                                           | Immediate, but a missed source is a silent gap                           | rejected   |

## 1. When

Checked with part 1's alerts (every 15 s, Final or Live, with a channel and a usable bot).

- **Becoming Final** records the snapshot without announcing the plan. If a driver is short of fair share in the plan, one update says so.
- The snapshot is kept if the schedule goes back to Signup open, so edits made then are announced once it is Final again.
- An update is sent when there is news, **2 minutes** have passed since the last edit, and **10 minutes** since the last update.
- **Going off plan does not wait.** It is sent at once and takes any other pending news with it. The off-plan watcher's transition triggers the check.

## 2. What counts as news

Compared with the snapshot. Slots that have started are never reported.

- **Assignment:** a member gains or loses a slot, driving or spotting.
- **Moved time:** a member's slot now starts more than the off-plan threshold (N8) from the time last announced. Times are part 1's: live, held or planned.
- A move that part 1 is about to announce with a fresh turn alert is left out.
- **Off plan:** once each time the schedule goes off plan, with how far behind or ahead it is. While the car is stopped the message says for how long instead ("car stopped for 12 min"): it is posted at once, and the moved turn times follow in a later update, under the usual spacing, once the car is running. Going back on plan is not announced (A6e). It counts as a new time off plan only after 10 minutes back on plan, so a schedule hovering at the threshold posts once (builder's-check call).
- Off plan is a state of **Live** schedules only, where the ways to adjust exist. A Final schedule whose race is running gets no off-plan notice; its fair share is still checked (builder's-check call).
- A schedule that reads off plan only because telemetry has gone is not announced (builder's-check call).
- **Fair share, before the race:** from the plan, once per driver.
- **Fair share, in the race:** from the forecast, once a driver has been short for 10 minutes without a break, once per driver. Only counted while the times are live. Opted-out drivers are never listed (F5).

A change that is undone before the update goes out is not news.

**Found in review** (these narrow the rules above):

- A slot has started once its time has passed, whether or not a race session is linked.
- A pit stop or dropout restarts the ten-minute fair share clock.
- Only a person's edit starts the two-minute wait, not the watcher's own log entries.
- A stop under 2 minutes does not replace the drift in the off-plan line.

## 3. The message

```
Plan update · Spa 24h
Off plan: 18 min behind. Ways to adjust are in the live view.

@Sam  slot 4 (<t:…:t>) → slot 6 (<t:…:t>)
@Alex no longer spotting slot 3
@Jo   short of fair share: 41 of 52 laps
```

- One line per affected member, who is mentioned if linked and named if not. Nobody else is pinged; there is no `@everyone`.
- Over Discord's 2,000 characters, it ends "and N more, see the schedule page".

## 4. State

Additive migration: one `jsonb` column on `schedules` holding the snapshot (each slot's driver, spotter and announced start), whether off plan has been told, who has been told of a fair share shortfall (before and during the race), since when each driver has been short, and when the last update went.

The snapshot is saved before the post and put back if the post fails, so a restart cannot post twice. A failed post is tried again no sooner than 10 minutes later.

## 5. Testing

- Unit: the comparison as a pure function of snapshot, current plan, times, fair share and now.
- Orchestration with Discord stubbed: quiet period, spacing, off plan jumping the queue, restart, failed post.
- Integration: the column against PostgreSQL.

Also: `contracts/discord.md`, the plan's sub-project table, `apps/server/AGENTS.md`, the Turn alerts docs page. Additive, so a minor release.

## Left to the builder

Module layout, the snapshot's shape, how the wording reads.
