# Design: drain the persistence queue on shutdown

**Status:** Implemented 2026-12-13 on `fix/persistence-shutdown-drain`.
**Origin:** bug #5 in `Docs/plans/pipeline-flagged-bugs.md` (shutdown flushes one batch).
**Scope:** `apps/server` only: `PersistenceQueue`, `Persistence`, the `pipeline` config section and docs. The hub is untouched.

## Intent

On `SIGTERM` or `SIGINT`, `server.ts` runs `app.stop()` and then `process.exit(0)`. `app.stop()` stops the stream consumer first, so no new analysis records arrive, and then calls `persistence.stop()`, which runs `queue.stop()` and then `pool.end()`. `PersistenceQueue.stop()` clears its timer and calls `flush()` once. That has three faults:

1. **One batch only.** A flush writes at most `batchSize` (500) records, boundary records first. Anything beyond that is lost when the process exits. A backlog after an outage can hold 2,000 boundary records and 10,000 samples.
2. **A running flush skips the final one.** If the 1-second timer's flush is still running, `flush()` sees `flushing` and returns at once, so `stop()` writes nothing. `pool.end()` then cuts the running query short.
3. **Silent loss.** Nothing logs what was left unwritten.

Draining has to end in bounded time: the HTTP server, the WebSockets and Redis still close afterwards, and a container runtime kills a process that takes too long. If PostgreSQL is down at shutdown, no amount of draining helps; the records are lost, but the loss is logged. Saving the leftovers to disk and replaying them at the next start was considered and left out.

## `PersistenceQueue`

### `flush()` reports its outcome

`flush(): Promise<FlushOutcome>`, where `type FlushOutcome = 'idle' | 'written' | 'dropped' | 'requeued'`:

| Outcome    | When                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------- |
| `idle`     | Nothing was queued                                                                        |
| `written`  | The writer accepted the batch                                                             |
| `dropped`  | The writer failed with a data error (`isDataError`) and the batch was discarded, as today |
| `requeued` | The writer failed with any other error and the batch was put back, as today               |

While a flush is running, another call returns that flush's promise instead of returning straight away. The queue keeps the running promise in a private field and clears it when the flush settles. The timer ignores the outcome, so its behaviour is unchanged.

### `stop()` drains

```ts
stop(opts: { deadlineMs: number }): Promise<DrainResult>

interface DrainResult {
  /** Records written during the drain. */
  written: number;
  left: { boundary: number; samples: number };
  reason: 'drained' | 'write_failed' | 'deadline';
}
```

1. Clear the timer.
2. Wait for the running flush, if any.
3. Take `deadline = Date.now() + deadlineMs`, then loop:
   1. If the queue is empty, stop with `drained`.
   2. If the last flush outcome was `requeued`, stop with `write_failed`: the database is unreachable, and retrying at once is pointless.
   3. If `Date.now() >= deadline`, stop with `deadline`.
   4. Otherwise `flush()` again. A `dropped` outcome continues the loop: it is one bad batch, not a dead database.
4. Return the result, with `left` taken from the queues at that point.

The outcome of the flush awaited in step 2 counts as "the last flush outcome" for step 3.2. The deadline is checked only before a batch starts, so a started batch always finishes and is never reported wrongly. The worst case is `deadlineMs` plus one batch. A batch is bounded by the pool's connection timeout (3 s) and statement timeout (10 s).

The overflow drop policy is unchanged. Nothing is enqueued during a drain, because the stream consumer and the sampler have already stopped. A stray `enqueue` still lands in the queue, and is either drained or counted in `left`.

## `Persistence.stop()`

1. Stop the sampler and the retention timer, as today.
2. `const result = await this.queue.stop({ deadlineMs: this.config.shutdownDrainMs })`.
3. Log the result:
   - `drained`: info, `Persistence drained`, with `{ written }`;
   - otherwise: warn, `Persistence stopped with unwritten records`, with `{ written, boundary, samples, reason, lastError }`. `lastError` comes from `stats()`.
4. `await this.pool.end().catch(() => {})`. The pool ends last, so the drain keeps its connection.

The `.catch(() => {})` on `queue.stop()` is removed. A flush catches its own errors, so a throw from the drain is a bug and should not be swallowed.

## Config

`PipelineConfigSchema.persistence` gains:

```ts
/** How long shutdown may keep writing queued records before giving up (ms). */
shutdownDrainMs: z.number().int().positive().default(5_000),
```

The section's default object includes `shutdownDrainMs: 5_000`. The default is on the field, so an existing config file whose `persistence` section omits it still parses.

## Unchanged

- The order in `app.stop()`: the stream consumer stops before persistence.
- `server.ts`.
- The hub.
- The parity script, which never replays a shutdown.

**Operational note.** Stopping persistence takes up to `shutdownDrainMs` plus one batch: 5 s, plus up to 10 s if PostgreSQL hangs. A container deployment should give the server a stop grace period of about 20 s. Docker's default of 10 s can kill it in the middle of a drain.

## Tests

Developer-testing rules apply: a stub writer, Sinon fake timers for `Date`, one scenario per `it`, tagged with `TestTypes`.

| Unit                     | Scenarios                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PersistenceQueue.flush` | Returns `idle` with nothing queued; `written` on success; `dropped` on a data error; `requeued` on a connection error. A second call while one is running returns the same promise and writes once.                                                                                                                                                                                                             |
| `PersistenceQueue.stop`  | Drains 1,200 samples in three batches, with `reason: 'drained'`, `written: 1200` and nothing left. It waits for a running timer flush before draining. It stops at a `requeued` failure and reports what is left (`write_failed`). It carries on past a `dropped` batch. It stops when a batch ends after the deadline and reports what is left (`deadline`). An empty queue gives `drained` with `written: 0`. |
| `Persistence.stop`       | Passes `shutdownDrainMs` to the queue. Logs info when drained. Logs a warning with the counts, reason and last error otherwise. Ends the pool after the drain.                                                                                                                                                                                                                                                  |
| Config                   | The default includes `shutdownDrainMs: 5000`. A `persistence` section without it parses to 5000.                                                                                                                                                                                                                                                                                                                |

Gates: `npm run typecheck && npm run lint && npm test` in `apps/server`.

## Docs

- **`apps/server/AGENTS.md`:** the persistence bullet says `stop()` drains within `shutdownDrainMs` and logs what is left.
- **`Docs/plans/pipeline-flagged-bugs.md`:** tick #5.

## Delivery

Branch `fix/persistence-shutdown-drain` from `replace-hono-preact`, with two commits, each passing the gates:

1. The code and tests.
2. The docs.
