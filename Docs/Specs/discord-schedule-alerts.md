# Design: schedule turn alerts in Discord (sub-project 7b, part 1)

**Status:** approved 2027-01-01. Issue #88.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` section 16: N1–N4, N8, N10 (turn alerts), N16, R2, R5.
**Builds on:** `discord-core.md`, `contracts/discord.md`, `schedule-forecast.md`, `schedule-live-view.md`, `pit-plan-next-stop.md`.
**Scope:** `apps/server`, `apps/frontend`, `packages/types`, `apps/docs`, one additive migration, one optional config block.

## Intent

The web app offers a lead time for alerts and nothing sends them. A driver who trusts the screen can miss their turn. After this, the schedule owner's bot pings each driver before their turn, and again at the handover if they have not answered.

## Split of sub-project 7b

1. **This spec:** channel per schedule, account linking, turn and handover alerts, acknowledge.
2. Later: assignment changes (N5), off plan and fair share (N6, A15).
3. Later: repair confirmation and repair ended (N11–N15).

## Goals

- The owner chooses the server and channel a schedule posts to. With none, the schedule page says it sends no alerts.
- A member links their Discord account once, for every schedule.
- The driver is alerted their own lead time before their turn, and at the handover unless they acknowledged.
- A restart neither loses nor repeats an alert.

## Non-goals

Part 2 and 3 alerts, spotter alerts, direct messages, escalation (N9), slash commands.

## Anti-goals

- A driver who has not answered getting no second ping.
- Silence because a racing PC or its connection died.
- Telling a driver a time the server has good reason to know is wrong.
- The channel filling with a new message each time the forecast moves a few minutes.

## Approaches

### Linking an account

| Approach                     | Trade-off                                                          |            |
| ---------------------------- | ------------------------------------------------------------------ | ---------- |
| A. Connect Discord (OAuth)   | Verified, one click. The server admin configures one Discord app.  | **picked** |
| B. Paste a code into the bot | No new config, but clunky, and needs a posted message first        | rejected   |
| C. Owner picks members       | Needs the privileged members intent; a wrong pick pings a stranger | rejected   |

### Timing the alerts

| Approach            | Trade-off                                            |                                        |
| ------------------- | ---------------------------------------------------- | -------------------------------------- |
| A. Check every 15 s | Nothing to reschedule; up to 15 s late; repeats work | **picked**: turn times move constantly |
| B. Stored job queue | Exact, but every source of change must update it     | rejected                               |
| C. In-memory timers | As B, and still needs a sent record                  | rejected                               |

## 1. Linking (R2)

- Config: `discord.oauth.clientId` and `discord.oauth.clientSecret`. One app per server; it may be an owner's bot application. The redirect URL registered with Discord is `<api.publicUrl>/api/v1/discord/link/callback`.
- Without `discord.secretKey`, `api.publicUrl` or the OAuth block there is no Connect button, and the page says why.
- **Connect Discord** and **Disconnect** live on Preferences → Discord, above the bot setup, so a member with no bot finds it.
- OAuth2 authorization code, scope `identify`, with a `state` bound to the signed-in user. Stored: the Discord user id and display name. No tokens are kept.
- One Discord account belongs to one iEngineer user; a second claim is refused.
- The schedule's team panel shows who has not connected. A member with no link or no channel setup sees it in My settings.

## 2. Channel per schedule (N16)

- The owner picks server and channel in the schedule setup, from their own bot (the existing guild and channel calls). It may be cleared.
- Owner only, and not once Completed (`editSetup` in `can`). A copy keeps the channel.
- With no channel, no usable bot, or Discord off, the schedule page says "This schedule sends no alerts" with the reason.
- A failed post is recorded on the bot as today, and the schedule page tells the owner.

## 3. Who is alerted, and when

A schedule is checked while its status is **Final** or **Live**, it has a channel, and the owner's bot has a usable token. The check runs every 15 s.

**Turn:** consecutive slots with one driver (`turnsOf`). A double stint is one turn. Empty positions and spotters get nothing.

**Times:**

- A linked Race session that has started: the race forecast, whether or not the owner has pressed Go Live (builder's-check call).
- "Telemetry" means any data about the team's car from any client in the session, not only one in the car. This needs a last-seen time per car (builder's-check call).
- **Held:** while the car has sent no telemetry for 2 minutes, or is stopped, towing, in the pits or in the garage, alerts use the last good forecast: the one from when it was last running normally. A repair time reported by the game is added. The live forecast must not be used then: with no laps arriving, its running slot slides with the clock. Alerts still come due on the held times, and no "moved" ping is sent until the car runs again.
- A message built on held times because telemetry is missing says "based on data from <time>".
- Planned times are used before the race, and when the car never sent any data.
- A schedule with no start time and no tracked race sends nothing.

**Turn alert (N3):** when the turn starts within the member's lead time. After a restart, an overdue one is still sent if the turn has not started.

**Handover alert (N4, changed):** to the incoming driver, only if they have not acknowledged the turn alert.

- About 2 laps before the predicted stop in the outgoing turn's last slot. The prediction is the car's next stop from stint length and fuel when there is one, else the forecast slot end.
- A pit entry in the outgoing turn's last slot sends at once, worded "The car is in the pits, you may be up", with the same "I'm ready" button. It can be a drive-through or a repair, so it does not use up the "box in about 2 laps" alert (builder's-check call).
- On held or planned times it is sent about 2 laps before that time, worded with the time, never "box".
- None for the first turn of the race, or once the incoming driver is recorded in the car.

**Found in review** (these narrow the rules above):

- A fuel stop counts as the handover only when it falls in the last quarter of the outgoing slot or up to half a slot after it. An earlier one is not a handover.
- If the previous driver stays in through a stop into a slot planned for someone else (a drive-through, or a change of mind), that driver's alert is left as it is, no new time is announced, and the handover goes out at the car's next fuel stop.
- Only a change to the plan's positions takes a turn away from a member. Stops and lap pace never do.
- A timed repair's expected return is remembered, so it still counts after the car goes quiet. Held times belong to one Race session.
- After a restart, the first check waits 15 s so the server has heard from the cars.

## 4. Messages

```
@Sam you're driving in 10 min: <t:…:t> (<t:…:R>) · Spa 24h
[ I'm ready ]

@Sam box in about 2 laps: you take over from Alex.
[ I'm ready ]
```

- A linked member is mentioned. An unlinked one is named, with no button, and always gets both.
- **Acknowledge (N10):** only the addressed member's press counts; anyone else gets a private "This one is for Sam". The first press records the time, edits the message to "✓ Acknowledged by Sam at …", and shows on the schedule page beside the turn. `custom_id` is `schedule:<alert id>`, so it works across restarts.

## 5. When the plan moves

- Any change to the start time edits the latest turn alert in place, silently.
- A move of more than the schedule's off-plan threshold (N8), measured from the time last **pinged**, posts a new alert. The old button then answers "This alert was replaced", and the new one needs its own acknowledgement.
- A member who loses the turn has their message edited to "This turn has changed", with no ping. Telling them properly is part 2 (N5).
- Switching from held times back to the live forecast is a move like any other, under the same threshold.
- A turn keeps its alerts when its slots shift but still overlap and the driver is the same; it is not a new turn.

## 6. State

Additive migration:

- `users`: Discord id (unique) and name.
- `schedules`: Discord guild and channel ids.
- The last good forecast's turn times per schedule, so a restart during a dropout or repair does not lose them.
- A `schedule_alerts` table: schedule, member, kind (turn, handover), slots, the time announced, message and channel ids, sent, acknowledged, replaced.

The row is claimed before posting, so a restart cannot post twice. A post that fails for a passing reason is released and tried again at the next check, at most 3 times. A 403 or 404 is not retried.

## 7. Repair alerts switch

It still does nothing until part 3. Its help text and the Scheduler docs say repair alerts are not sent yet.

## 8. Testing

- Unit: which alerts are due, as a pure function of turns, times, sent rows and now; moves at, under and over the threshold; held times during a dropout, a repair and after a restart.
- Orchestration with the Discord REST client stubbed and signed interactions: send, acknowledge, wrong presser, replaced button, restart, failed post.
- OAuth callback with Discord stubbed: bad state, account already claimed.
- Integration: the DAO against PostgreSQL.
- By hand with a real bot: link, pick a channel, run `npm run sim` through a handover.

Also: update `contracts/discord.md`, N4 in the requirements, the plan's sub-project 7 table, `apps/server/AGENTS.md`, the docs site (scheduler, server config, Discord) and its screenshots. All changes are additive, so this is a minor release.

## Left to the builder

Module layout, route names, column names, where the Connect button's return lands, how often an edit may be sent.

## Found in a simulated race

- On planned times every slot reads as upcoming, so "the next turn" is the first one not yet started, not the first listed.
- While a driver runs past their stint the forecast's later times slide with the clock. No "moved" alert or edit is made from them, in turn alerts or plan updates.
