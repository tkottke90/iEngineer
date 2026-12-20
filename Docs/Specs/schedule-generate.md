# Design: plan generation (sub-project 3)

**Status:** implemented 2026-12-20 as three stacked PRs (`feat/schedule-generate-1-engine`, `-2-server`, `-3-page`) on `feat/endurance-schedule`.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` G1–G4, G6–G13 (and G5, SU7, S1–S3, Z4 as they bear on it).
**Mockup:** `Docs/Product/endurance-schedule-mockups/schedule-generate.html`.
**Builds on:** `Docs/Specs/schedule-signup.md` (`checkPlan`, positions, the rules) and `Docs/Specs/schedule-undo-live.md` (change groups, undo, the live room).
**Scope:** `packages/types` (the engine and contract types), `apps/server` (permissions, a migration, applying a plan), `apps/frontend` (the Generate page).

## Intent

A team fills the signup by hand today. Generation proposes three complete plans from the roster, availability, preferences, names already set and the rules: one that evens out laps, one with the fewest warnings, and one that meets the most preferences (G1, G2). A member previews them, picks one and applies it as one recorded change that can be undone (G13).

## Non-goals

- **Pins** (A2) arrive with sub-project 5. Until then "regenerate everything except pins" protects nothing; the engine's input gains a pinned set then.
- **In-race suggestions** (A3, A12) are sub-project 5. They reuse this engine on the remaining slots.
- **Generation once Live** (G11): it is off from Live on.

## Decisions

| Question                         | Decision                                                                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Which positions it fills         | Drivers and spotters. Spotting never counts toward laps or the fair share.                                                                                                                                               |
| Regenerate and names already set | The owner's regenerate replaces named positions too, as the mockup says: the preview lists every name it replaces and Apply asks first. Undo puts them back. Fill-open, for anyone, never touches a name (SU7, G9, G10). |
| Where the screen lives           | Its own page, `/schedule/:id/generate`, as in the mockup.                                                                                                                                                                |
| Where the engine runs            | A pure function in `packages/types`, beside `checkPlan`, run in the browser. The server validates and records the Apply.                                                                                                 |
| The algorithm                    | A deterministic greedy fill and local search, scored through `checkPlan`, with three weightings for the three candidates. No solver library.                                                                             |

## 1. The engine (`packages/types/src/schedule-generate.ts`)

### Interface

```ts
export type GenerateMode = 'fill' | 'regenerate';
export const CANDIDATE_KINDS = ['even', 'warnings', 'preferences'] as const;
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];

export interface CandidateStats {
  /** Laps between the most and the fewest driven, among drivers who drive. */
  lapSpread: number;
  /** Warnings `checkPlan` gives the candidate, by rule. */
  warnings: number;
  /** Members whose target stints are met, of those who set one. */
  targetsMet: { met: number; of: number };
  /** Whether every driver reaches the fair share; null without one. */
  aboveFairShare: boolean | null;
}

export interface Candidate {
  kind: CandidateKind;
  /** Every position of the plan, kept and filled. */
  positions: SchedulePosition[];
  /** In regenerate mode, the named positions it gives to someone else, with the name they had. */
  replaced: SchedulePosition[];
  stats: CandidateStats;
}

export type GenerateResult =
  | { ok: true; candidates: Candidate[] } // three, in CANDIDATE_KINDS order
  | { ok: false; impossible: { slotNo: number; role: PositionRole }[] }; // G6

export function generatePlans(input: PlanInput, mode: GenerateMode): GenerateResult;
```

`PlanInput` is `checkPlan`'s input, unchanged. The engine never reads or writes storage, so sub-project 5 can call it on the server.

### Constraints

- **Hard (never broken):**
  - a member is never placed in a slot that overlaps an hour they marked hard (G3);
  - a slot's spotter is never its driver;
  - kept positions stay as they are. In `fill` mode every named position is kept; in `regenerate` mode none is (until pins).
- **Impossible (G6):** when an open position has nobody who satisfies the hard constraints, the result is `ok: false`, listing each such position. The page names the slot and its hours. When a kept position itself breaks hard availability or a rule, it is kept and reported as a warning, as G10 asks; that is not impossible.
- **Soft (scored):** everything else `checkPlan` warns about (rather-not hours, the enabled rules RL1–RL3), the lap spread, the fair share, preferred hours and target stints.

### Score

One function, lower is better, over `checkPlan(candidate)` and its totals:

```
score = w.spread × lapSpread
      + w.fair   × Σ laps short of the fair share, per driver
      + w.rules  × rule warnings
      + w.soft   × rather-not slots used
      + w.pref   × (slots outside preferred hours + |stints − target| per member with a target)
```

| Candidate     | Favours              | Weights (spread, fair, rules, soft, pref) |
| ------------- | -------------------- | ----------------------------------------- |
| `even`        | Most even laps       | 10, 5, 2, 1, 1                            |
| `warnings`    | Fewest warnings      | 1, 2, 10, 8, 3                            |
| `preferences` | Most preferences met | 1, 2, 2, 1, 10                            |

The weights are a starting point; tests pin each candidate's claim (below), not the numbers. Hard availability and kept positions are constraints, not weights, so they always win (G4, G8, G10). Among the soft inputs each candidate favours its own measure, as G2 asks; the `warnings` candidate follows G8's order (rules, then rather-not hours, then preferences, then fairness).

### Search

1. **Drivers, greedy:** walk the open driver positions in slot order. Place the eligible member (hard-available, not the slot's spotter if kept) with the best score delta; ties go to the member with fewer laps, then the lower `userId`.
2. **Drivers, local search:** repeatedly try every move (one open driver slot to another eligible member) and every swap (two open driver slots exchange members); take the best improvement; stop when none improves or after a fixed number of rounds (200).
3. **Spotters:** walk the open spotter positions in slot order; place an eligible member who is not driving that slot, preferring one not driving the slot before or after, then the fewest spotting stints, then the lower `userId`.
4. **Stats:** from `checkPlan` on the result.

No randomness: the same input gives the same candidates. Two kinds may produce the same plan; both are still shown, each with its own title.

### Speed (G7)

A worst case of 60 slots and 12 members, every position open, runs well under a second in Node: each round costs (slots × members) score evaluations, each a `checkPlan` of O(slots × members). A test fixes this case and fails above one second.

### Trade-off lines

Each candidate's one-line summary is written from its stats by `candidateSummary(candidate, input)` (in `schedule.utils.ts`): for example "Everyone drives within one stint of each other. Uses two rather-not hours." It names the lap spread in stints, the warnings, and the targets met, in that order, as the mockup's lines do.

## 2. Server (`apps/server`)

### Permissions (Z4)

`schedule-access.utils.ts` gains two actions, exposed in `ScheduleCan`:

| Action       | Who          | Not when                   |
| ------------ | ------------ | -------------------------- |
| `generate`   | every member | Live, Completed (G11)      |
| `regenerate` | the owner    | Live, Completed (G11, G12) |

### Migration

- `schedule_change_groups.action`'s check gains `'generate'`.
- `schedule_change_groups.candidate`: nullable text, checked to `even`, `warnings`, `preferences`, set only on `generate` groups.

### Route

`POST /api/v1/schedules/:id/plan`, body (zod, at the router):

```ts
{
  mode: 'fill' | 'regenerate';
  candidate: 'even' | 'warnings' | 'preferences';
  /** The schedule's `lastGroupId` the candidates were generated from. */
  basedOn: string | null;
  /** The positions the candidate changes from the plan it was based on: slot, role and member. Kept ones are left out. */
  positions: {
    slotNo: number;
    role: 'driver' | 'spotter';
    userId: number;
  }
  [];
}
```

Answers the `ScheduleDetail`, as the other writes do.

### `ScheduleService.applyPlan(id, userId, body)`

Inside `#write`, so it is locked, logged and pushed like any write (`restore` is the model):

1. **Permission:** `generate` for `fill`, `regenerate` for `regenerate`; otherwise `forbidden`.
2. **Stale:** `basedOn` must equal the schedule's newest group id; otherwise `conflict` ("The plan changed since these candidates were made").
3. **Valid:** every slot exists, every member is on the roster, no slot's spotter is its driver; otherwise `invalid`.
4. **Fill mode:** every position it sets must be open now; otherwise `conflict`.
5. **Write:** set each position whose member differs from now, and log one group: `scope: 'plan'`, `action: 'generate'`, `candidate`, one `position` entry per change with `before` and `after`.

Undo and Restore treat it as any plan group (S3): undo writes the `before` values back and is refused when a later change touched one of its positions.

### Contract (`packages/types/src/schedules.ts`)

- `ScheduleChangeAction` gains `'generate'`.
- `ScheduleChangeGroup` gains `candidate: CandidateKind | null`.
- `ScheduleCan` gains `generate` and `regenerate`.

## 3. Frontend (`apps/frontend`)

### Entry

On the schedule page, a **Generate a plan** button above the signup list, shown when `can.generate`. It links to `/schedule/:id/generate`.

### The Generate page (`routes/schedule/generate-page.tsx`)

In `ScheduleLayout`, breadcrumb "Schedules / {name} / Generate". It loads through `ScheduleSetup` (detail, positions, `watch`) and runs `generatePlans` in the browser.

- **Header:** "26 stints of 55 min · 728 laps planned · fair share 31 laps".
- **Mode** (a segmented control, the owner only; a member sees only fill):
  - **Fill open positions:** "Fills only the 19 open positions. The 7 named positions are kept as they are. Nothing changes until you apply one."
  - **Regenerate everything:** "Owner only. This replaces named positions too, so it asks first and shows what it would replace."
- **Candidates:** three cards, each with its title, `candidateSummary`, a mini timeline, the four figures (lap spread, warnings, target stints met, everyone above the fair share), **Preview** and **Apply**. The first is previewed on load.
- **Preview** of the selected candidate:
  - a full timeline of the slots in local time, each coloured by its driver, named positions marked "kept", slots with a warning outlined;
  - a table per driver: stints, laps, the fair share, the target;
  - its warnings, written by `warningText`;
  - in regenerate mode, "Replaces N names" with each slot, role and name.
- **Nothing open:** in fill mode with no open position, "Every position is named. Nothing to fill." (the owner can still switch to regenerate).
- **Impossible:** "No plan can fill every position", listing each slot with its hours and role ("Slot 9, Sat 22:00–23:00, driver: nobody is available"), instead of the cards.
- **Live:** a `schedule:changed` from someone else re-runs the engine and shows "The plan changed. The candidates are updated."
- **Not allowed:** Live or Completed, or no `can.generate`: "Generation is off while the schedule is Live. From here the plan changes through the in-race suggestions and manual edits." with a link back.

### Apply

- **Fill:** at once.
- **Regenerate:** a `ConfirmDialog`, "Replace N names?", listing them.
- The request carries `basedOn: d.lastGroupId`. On success the page goes back to `/schedule/:id` with a notice "Plan applied: Most even laps." and Undo (the group's Undo). On `conflict` it re-runs the engine and says "The plan changed while you were choosing. The candidates are updated." Other errors show the server's message.

### History

`groupText` for a `generate` group: "Tom applied a generated plan: Most even laps (19 positions)". Its Undo and Restore work as for any plan group.

### Phone (M6)

The cards stack; the timeline scrolls sideways inside its own box; Apply and Preview stay at least 40 px tall.

## 4. Testing

### Engine (`packages/types/test/schedule-generate.test.ts`, Mocha, as `schedule-check`'s tests are)

- Never places a member in a hard hour; never makes a slot's spotter its driver.
- Fill mode keeps every named position; regenerate lists what it replaces.
- An open position nobody can take gives `ok: false` naming it; a kept position that breaks hard availability is kept and warned, not impossible.
- Each candidate is best on its own measure among the three: `even` has the smallest lap spread, `warnings` the fewest warnings, `preferences` the most targets met and preferred hours (ties allowed).
- Deterministic: the same input twice gives equal results.
- The worst case (60 slots, 12 members, all open) finishes under one second.

### Server (Mocha, by the developer-testing guidelines)

- `can`: `generate` and `regenerate` per role and status.
- `applyPlan`: forbidden without the permission; `conflict` on a stale `basedOn`; fill mode refuses a named position; `invalid` for an unknown slot, member or a spotter who drives; one `generate` group with the candidate and one entry per changed position; undo of it restores the `before` values.
- The router validates the body; the DAO stores `candidate`. Integration cases are written for `DATABASE_TEST_URL`.

### Frontend (Vitest)

- The page: three cards with their figures; Preview switches the preview; the mode switch for the owner only; the nothing-open, impossible and not-allowed states.
- Apply in fill mode sends one request and returns to the schedule; regenerate asks first and lists the names; a `conflict` re-runs and says so.
- The schedule page shows Generate a plan only with `can.generate`; the history line for a `generate` group.

## 5. Rollout

Three PRs, stacked on `feat/endurance-schedule`, as sub-project 2 was:

1. `feat/schedule-generate-1-engine`: this spec, the engine and its tests, the contract types.
2. `feat/schedule-generate-2-server`: the migration, permissions, `applyPlan`, the route, `apps/server/AGENTS.md` notes.
3. `feat/schedule-generate-3-page`: the Generate page, the button, the history line, `apps/frontend/AGENTS.md` notes.

`Docs/plans/endurance-schedule-plan.md` links this spec from row 3.

## Results

- `packages/types/src/schedule-generate.ts`: `generatePlans`, `evaluatePlan` (for the tests), the candidate types; `ApplyPlanRequest` and the contract additions in `schedules.ts`; `fairShareOf` and `outsidePreferred` shared from `schedule-check.ts`. Tests in `packages/types/test/schedule-generate.test.ts`.
- `apps/server`: `generate` and `regenerate` in `schedule-access.utils.ts`; `ScheduleService.applyPlan`; `POST /api/v1/schedules/:id/plan`; `ScheduleWriter.lastGroupId`; the `candidate` column and widened action check (`migrations/app/20261220T1457_schedule_change_generate`). Service, router, DAO and integration tests.
- `apps/frontend`: `routes/schedule/generate-page.tsx` and its route; Generate a plan in the Signup panel's title row; `AppliedNotice` on the schedule page; `CANDIDATE_TITLES`, `candidateSummary` and the history line for a `generate` group. Tests for each.

## Deviations

- **The search scores with its own tables** (PR 1). `checkPlan` reads local clocks on every call, and the limits allow up to 576 slots (2880 min of 5 min stints), so scoring every move through it would miss G7. The engine builds per-member, per-slot tables once (availability level, outside preferred hours) and counts warnings and rather-not positions itself; `evaluatePlan` exposes that count and a test checks it equals `checkPlan`'s across rules and plans. `checkPlan` still gives each candidate's figures. `fairShareOf` and `outsidePreferred` are shared out of `schedule-check.ts` so both use one formula.
- **A budget of evaluations, not a clock** (PR 1). Each candidate's local search stops when nothing improves, after 200 rounds, or after `maxEvaluations` score evaluations (60,000 by default). A count keeps the same input giving the same candidates on any machine. The worst case the limits allow (576 slots, 20 members, every position open) takes about 1.6 s for all three; ordinary races take milliseconds. The worst-case test uses the limits' maximum rather than 60 slots.
- **Balance is measured over the members who can drive**: those free for at least one slot. A member who can only spot does not hold the lap spread open or fall short of the fair share. The search measures in stints, so it works without a lap time; `lapSpread` and `aboveFairShare` are null without one.
- **More on each candidate**: `stats.ratherNot` (rather-not positions used, which the mockup counts as warnings) and `check` (the candidate's `checkPlan`, which the preview reads).
- **Spotters avoid rather-not hours first** (G3), then driving either side of the slot, then go to the fewest spotting stints.
- **Apply does not refuse a spotter who drives the slot** (PR 2). Rules only warn and no write refuses one (`apps/server/AGENTS.md`, Schedules); the engine never produces that plan. `applyPlan` checks only that the plan fits: slots that exist, members on the roster, no position twice. `basedOn` is a group id, never null: `ScheduleDetail.lastGroupId` is `'0'` before any change. The request type is `ApplyPlanRequest` in `packages/types`.
- **The migration is written by hand** (`20261220T1457_schedule_change_generate`): the planner cannot alter a check, as in 2b. It widens the action check, adds `candidate` and its check.
- **The entry is a link in the Signup panel's title row** (PR 3), where the other panels put Edit and Details, rather than a button above the list.
- **Any refused Apply refetches** (PR 3). The page cannot tell a conflict from another refusal (the outcome carries only the message), so it shows the server's message ("The plan changed since these candidates were made. Generate again." for a conflict) and fetches the schedule, which makes the candidates again.
- **The applied notice rides on the address** (PR 3): Apply goes to `/schedule/:id?applied=<candidate>`, since the two pages hold separate `ScheduleSetup`s. Undo uses the newest `generate` group in the history; Undo and Dismiss drop the query.
