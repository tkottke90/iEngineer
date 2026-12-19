# Design: validate the session identity checkpoint

**Status:** Implemented 2026-12-13 on `fix/session-identity-checkpoint`.
**Origin:** bug #7 in `Docs/plans/pipeline-flagged-bugs.md` (a session checkpoint without `savedAt` never goes stale).
**Scope:** `apps/server` only: `CheckpointStore`, its construction in `telemetry.ts`, tests and docs. The hub is untouched.

## Intent

At startup, `AnalysisPipeline.recover()` resumes the session named by the `<prefix>:session-identity` checkpoint: its key, its strategy and its car state. `CheckpointStore.loadIdentity` (`apps/server/src/entities/checkpoint-store.ts`) checks only these fields:

- `base` and `key` are strings;
- `sessionNum` is a number;
- the age, `now - id.savedAt > MAX_AGE_MS` (24 h).

`savedAt` itself is never checked, so JavaScript coerces whatever it holds:

| `savedAt`                                                                        | Result                                                                        |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Missing, or a non-numeric string                                                 | `NaN`: the age check is false and the checkpoint is accepted whatever its age |
| A numeric string                                                                 | Coerced to a number, so it works by accident                                  |
| In the future (a clock moved back, or another machine's clock sharing the Redis) | A negative age, so the checkpoint counts as fresh until real time catches up  |

Only the server's own `saveIdentity` writes this key, and it always writes a numeric `savedAt`; the hub's copy does too. A malformed checkpoint needs a hand edit, another tool or a corrupted value, so the risk is low. The fix is still cheap. It also follows the project rule to validate Redis payloads at the boundary: the checkpoint is a Redis payload, checked today by hand with `typeof`.

The car-state entries (`loadCars`) have the same weakness: only `onPit` is checked. They are out of scope for this fix.

## Schema

In `checkpoint-store.ts`:

```ts
const SessionIdentitySchema = z
  .object({
    base: z.string().min(1),
    sessionNum: z.number().int().nonnegative(),
    key: z.string().min(1),
    savedAt: z.number().finite(),
  })
  .refine((id) => id.key === `${id.base}:${id.sessionNum}`, {
    message: 'key is not base:sessionNum',
  });

export type SessionIdentity = z.infer<typeof SessionIdentitySchema>;
```

The refine makes the three fields agree. `SessionTracker` always builds `key` as `` `${base}:${sessionNum}` ``, and `SessionTracker.restore` sets the three separately, so a checkpoint where they disagree would restore an inconsistent tracker.

Parsing uses the existing `jsonCodec` from `apps/server/src/utils/zod.utils.ts`:

```ts
jsonCodec(SessionIdentitySchema).safeParse(raw);
```

That rejects malformed JSON and an invalid shape in one step. The store's private `parse` helper stays for `loadCars`.

## `loadIdentity(now = Date.now())`

1. Read the identity key. If it is missing, return `null`.
2. `safeParse` the value. On failure, log and return `null`.
3. `age = now - savedAt`. If `age > MAX_AGE_MS` (24 h, unchanged) or `age < -FUTURE_TOLERANCE_MS`, log and return `null`.
4. Otherwise return the identity.

`FUTURE_TOLERANCE_MS = 5 * 60 * 1000`. A `savedAt` up to 5 minutes ahead is tolerated, for clock skew between machines; anything further ahead is treated as broken rather than fresh. Both boundaries are inclusive: exactly 24 h old and exactly 5 minutes ahead are accepted.

## Logging

`CheckpointStore` gains an optional third constructor parameter, `logger?: NamespacedLogger`. A rejected identity logs at debug level:

- `'Ignoring session checkpoint'` with `{ reason: 'invalid', issues: <zod issue messages> }`;
- or with `{ reason: 'too_old' | 'in_future', savedAt, ageMs }`.

That way, a recovery that did not happen can be explained. A missing key logs nothing: that is the normal first start.

`setupTelemetry` (`apps/server/src/telemetry.ts`) passes `logger.createChildLogger('race-checkpoints')`. Tests that build the store without a logger keep working.

## Unchanged

- `saveIdentity`, which already writes valid data;
- `loadCars` and the car-state entries;
- `recover()`, which already starts clean when `loadIdentity` returns `null`;
- the hub;
- the parity script, which never loads a checkpoint.

## Tests

In `apps/server/src/entities/checkpoint-store.test.ts`. These are external orchestration tests with the fake Redis; each tagged with `TestTypes`, one scenario per `it`.

| Outcome                       | Scenarios                                                                                                                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadIdentity` returns `null` | `savedAt` missing. `savedAt` a numeric string. `savedAt` 5 minutes and 1 ms in the future. `key` not equal to `base:sessionNum`. `sessionNum` negative. `sessionNum` not an integer. `base` empty. |
| `loadIdentity` accepts        | `savedAt` exactly 5 minutes in the future. `savedAt` exactly 24 h old.                                                                                                                             |
| Logging                       | A rejected identity logs `'Ignoring session checkpoint'` at debug with its reason. A missing key logs nothing.                                                                                     |
| Unchanged                     | The existing round-trip, garbage-input, age and prefix tests still pass.                                                                                                                           |

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

## Docs

`Docs/plans/pipeline-flagged-bugs.md`: tick #7.

## Delivery

Branch `fix/session-identity-checkpoint` from `replace-hono-preact`, with two commits, each passing the gates:

1. The code and tests.
2. The docs.
