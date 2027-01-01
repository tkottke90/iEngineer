# Plan: Discord plan updates (#88, part 2)

## Context

Part 1 (PR #96) alerts drivers about their turns. Nothing tells the team that the plan changed, that the schedule went off plan, or that a driver is short of fair share. The approved design is `Docs/Specs/discord-plan-alerts.md`: one "Plan update" message, from a comparison with a snapshot of what the team was last told.

Work goes on `claude/laughing-ride-80pjb4-plan-alerts`, stacked on part 1: one commit per task, tests first. Its PR, when asked for, targets part 1's branch.

Paths are under `apps/server/src/`.

## Tasks

### 1. Snapshot column

`prisma/contract.prisma`: `Schedules.announced Json(storage: jsonb)?`. `npm run contract:emit`, `npx prisma migration plan --name plan_updates`, move `migrations/app/refs/db.json`. `dao/schedules.dao.ts`: `saveAnnounced(id, value)`, like `saveAlertTimes` (leaves `updatedAt`). Integration case in `test/integration/schedule-alerts.test.ts`.

### 2. The comparison (pure)

`utils/plan-updates.utils.ts`:

```ts
interface Announced {
  at: string | null;          // last update posted
  retryAfter: string | null;  // after a failed post
  slots: Record<number, { driver: number | null; spotter: number | null; start: string | null }>;
  offTold: boolean;
  onSince: string | null;     // back on plan since
  fairPlan: number[];         // told short before the race
  fairRace: number[];         // told short during it
  shortSince: Record<number, string>;
}
planUpdate(input): { news: News | null; next: Announced }
```

Input: the snapshot (or null), positions, times and source, slot states, off-plan state, drift, how long the car has been stopped, whether telemetry is gone, fair share rows, `offPlanMin`, the last edit time, part 1's alert rows and lead times, now.

Rules, one test each:

- No snapshot: record the plan, announce nothing but drivers already short.
- A member gains or loses a slot (driver or spotter); an edit undone before sending is no news.
- A start moved more than `offPlanMin` from the announced one. Smaller moves leave the baseline, so they add up. None while times are held. Left out when part 1 has a sent turn alert for it, or is about to (inside the lead time).
- Started slots are never reported.
- Off plan: Live only, once; not while telemetry is gone; again only after 10 minutes back on plan. Car stopped: "stopped for N min" in place of the drift.
- Fair share before the race: `checkPlan`'s `totals.projectedLaps` against `fairShare.laps`, skipping `fairShareOptOut` members (`checkPlan` does not).
- Fair share in the race: a forecast row with `warning`, 10 minutes without a break, only while times are live; once.
- Sends when there is news, 2 minutes after the last edit, 10 minutes after the last update and past `retryAfter`. Off plan skips the first two waits and takes the rest with it.
- `next` is returned on every call (the fair share and on-plan clocks); told items move only when `news` is set.

### 3. What the times source must also say

`entities/schedules/alert-times.ts`: add to `ScheduleTimes` the forecast already read (drift, fair share rows) and `heldSince` (set whenever times are held). `staleSince` stays "telemetry gone".

### 4. Message and sending

- `entities/discord/features/plan-update.ts`: the body. One line per affected member, `allowed_mentions.users` listing only them, no components, cut at 2,000 characters with "and N more, see the schedule page".
- `entities/schedules/plan-updater.ts`: run from `AlertRunner`'s pass, after the turn alerts so their rows are current, and ahead of its "plan times without a start time" return. Save `next` before posting; on failure restore the old snapshot with `retryAfter` 10 minutes on, and report with `bots.report`.
- `discord.ts`: `app.scheduleOffPlan.onTransition((t) => alerts.run(t.id))`.
- Orchestration tests in `alert-runner.test.ts`'s style: quiet period, spacing, off plan jumping the queue, a restart, a failed post.

### 5. Docs

`Docs/Specs/contracts/discord.md`, `Docs/plans/endurance-schedule-plan.md` (row 7c), `apps/server/AGENTS.md`, and `apps/docs/content/docs/scheduler/turn-alerts.md` (replace the "Not yet" note; repairs remain). No web app change, so no screenshots change.

## Verification

- `npm run build && npm run typecheck && npm run lint && npm run format:check && npm test`, with `DATABASE_TEST_URL` for the integration suites and the migration.
- Boot the server with Discord on and confirm a check runs without errors.
- **Needs you:** real Discord. Make a schedule Final, reshuffle two drivers, and check that one message arrives after two quiet minutes.

## Risk

Slot numbers are how the plan is compared. Re-timing a plan renumbers what follows, so one re-plan can list more changes than it feels like. It is still one message.
