# Design: data retention (sample rollups)

**Status:** Implemented 2026-12-17 on `feat/data-retention` (results and deviations at the end).
**Scope:** `apps/server`: two rollup tables and a session column, a background rollup job, the retention delete, and the session explorer's and metrics' reads of a finished session. The frontend and the Rust client need no change.
**Builds on:**

- `Docs/Notes/data-explorer.notes.md`: Data Retention;
- `Docs/Specs/contracts/explorer-feed.md` and `Docs/Specs/server-explorer-feed.md`: the 0.1-lap cache;
- `Docs/Specs/contracts/metrics-api.md`: sample sources and aggregations;
- `Docs/Specs/per-car-analysis.md`: `telemetry_samples` per car.

## Intent

The server deletes `telemetry_samples` and `car_samples` rows after 30 days (`applyRetention`). A session older than that keeps its laps, stints and pit stops, but loses its explorer lines and any metric over samples.

This design keeps what the charts draw: each finished session's samples become **0.1-lap rollups** per car in PostgreSQL. Finished sessions are read from them from the start, so a session reads the same at a week as at a year. The raw rows become a 30-day safety copy.

## Non-goals

- **Full-fidelity archives** (raw samples in files or object storage).
- **A second, coarser tier** for very old sessions.
- **Rebuilding sessions already purged:** their samples are gone.
- **Pinning a session to keep its raw samples.**
- **Changing what is sampled, or how often.**

## Decisions

- **What the charts draw.** Rollups at the explorer's own resolution, 0.1-lap buckets per car, so a rolled-up session's lines are the ones the explorer drew from its raw samples.
- **Roll up when a session ends (approach B).** Every finished session is read from its rollups once they exist; only the live session reads raw samples.
  - Rejected: converting at the retention window (A). Two read paths, and a metric's value could shift on day 30.
  - Rejected: writing rollups live (C). Work and writes on the live path.
- **Exact where it can be.** Each bucket keeps a count, sum, minimum and maximum per field, so `avg`, `min`, `max` and `count` over rollups equal those over raw samples. Only `percentile` becomes approximate.

## 1. Rollup tables and session state

A bucket is `bucketKey(x, 0.1)` (`src/utils/explorer-series.utils.ts`), where x is the explorer's fractional-lap position (`fractionalX`: laps completed plus the lap fraction, continuous across the frame where the two wrap).

**`car_sample_buckets`**, key `(session_key, car_idx, bucket)`:

| Columns                                                                                                                                    | What                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `x`, `samples`, `first_ts`, `last_ts`                                                                                                      | the bucket's last point's x; how many samples; their first and last time |
| `position`, `class_position`, `ahead_car_idx`, `behind_car_idx`, `class_ahead_car_idx`, `class_behind_car_idx`, `driver_id`, `on_pit_road` | each the bucket's last value present                                     |
| `gap_to_leader`, `gap_ahead`, `gap_behind`, `class_gap_ahead`, `class_gap_behind`                                                          | each the mean of the values present                                      |
| `position_sum`, `_n`, `_min`, `_max`; the same for `class_position` and `gap_to_leader`                                                    | for metrics                                                              |

The point columns are exactly the explorer cache's `ExplorerPoint` for the bucket, built by the explorer's own `foldSamples`/`bucketPoints` (`src/entities/explorer/build.ts`; since `Docs/Specs/live-session-charts.md` in `src/entities/retention/sample-series.ts`). This includes the gaps to the cars ahead and behind, which are worked out per tick across cars and cannot be rebuilt from per-car buckets later.

**`telemetry_sample_buckets`**, key `(session_key, car_idx, bucket)`:

| Columns                                                                                        | What                                                |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `samples`, `first_ts`, `last_ts`, `driver_id`                                                  | as above (`driver_id` the last present)             |
| `speed_sum`, `_n`, `_min`, `_max`; the same for `throttle`, `brake`, `fuel_level`; `fuel_last` | for metrics, and the fuel level at the bucket's end |

**`sessions.samples_rolled_up_at`** (timestamptz, null).

- Null: the session's samples are raw (live, or not yet rolled up).
- Set: its rollups are complete, and every reader of the session uses them.
- It is the one record of where a session's telemetry lives.

**Null is a gap, never 0.**

- A sample without a lap fraction has no x and is dropped, as the explorer drops it.
- A field with no value in a bucket has `_n = 0` and null in its other columns.
- `telemetry_samples` rows from before per-car samples (`car_idx = -1`) roll up under -1.

**Size.** About half the rows of `car_samples` (two samples a bucket at 5 s), and about a ninth of `telemetry_samples` (nine a bucket at 1 Hz).

## 2. Rolling up and deleting

`SampleRollup` (`src/entities/retention/`) runs in the background on a pool of its own (two connections, a short statement timeout), like the explorer's. It is never on the live path, the persistence queue or the metric routes' pool.

**Which sessions.** A sweep runs at start and every 10 minutes. It takes up to 10 sessions with raw samples and `samples_rolled_up_at` null that are finished:

- `ended_at` at least 5 minutes ago, so the persistence queue has flushed their last samples; or
- no live context and no sample in the last hour (a session that never got its `session_end`).

Live sessions are never touched. A backlog (every existing session at deploy) drains over a few runs.

**How, per session:**

1. Read its raw samples in time chunks that fit the statement timeout, as the explorer's build does.
2. Bucket them in TypeScript with the explorer's code:
   - car samples through `foldSamples` (the intervals per tick, `fractionalX`, `bucketPoints`);
   - telemetry samples per car with `fractionalX` and `bucketKey`;
   - the metric stats accumulated in the same pass.
3. In one transaction:
   - delete any buckets of the session (a retry is idempotent);
   - insert the buckets;
   - check that the raw row counts still equal the rows read;
   - set `samples_rolled_up_at`.

   A count mismatch (late samples) or any error rolls back, keeps the raw rows, and is logged with the session key. The next sweep retries it.

**Deleting.** `applyRetention` stays hourly. It deletes raw rows older than `pipeline.persistence.retentionDays` (30) only for sessions with `samples_rolled_up_at` set. A session that keeps failing to roll up keeps its raw samples past the window and is named in the retention log. Samples with no `sessions` row are deleted after the window, as today: nothing reads them.

**Sessions already purged** have no samples to roll up. They keep their laps, stints and pit stops, without lines.

## 3. Readers: one finished session, one form

The live session reads raw samples. A finished session reads its rollups once `samples_rolled_up_at` is set, and raw samples until then. No reader looks at both.

**Session explorer** (`ExplorerService.ensureCompleted`, the build of a finished session):

- A rolled-up session's series come from `car_sample_buckets`, already in the cache's point form.
- A session finished minutes ago and not yet rolled up is built from raw samples, as today.
- The live session's in-memory rebuild is unchanged.
- Lap times and fuel use still come from `laps`.

**Metrics.** The whitelist's `car_samples` and `telemetry_samples` sources each gain a rollup form. The compiler uses it when the evaluated session has rolled up; the evaluator reads the session's state with its other lookups.

| Aggregation   | Over rollups                                                  |
| ------------- | ------------------------------------------------------------- |
| `avg`         | `sum(x_sum) / sum(x_n)`: exact                                |
| `min` / `max` | `min(x_min)` / `max(x_max)`: exact                            |
| `count`       | `sum(x_n)`: exact                                             |
| `percentile`  | over bucket means (`x_sum / x_n`): approximate                |
| series by lap | the lap is `floor(bucket / 10)`, each lap aggregated as above |

**Unchanged:**

- Filters (`carIdx`, `carClass`, `driverId`) apply to bucket rows; `driver_id` is the bucket's last.
- Car data stays limited to the caller's cars.
- No data is `null`, never 0.
- The overlay metric evaluator only evaluates live sessions, so it stays on raw samples.

**A documented change:** a `percentile` over a finished session's samples is computed from bucket means.

## 4. Failures, testing and rollout

### Failures

- A failed rollup (database down, statement timeout, count mismatch) changes nothing and is retried by the next sweep.
- A session that never rolls up keeps its raw samples and is logged hourly, so nothing is lost silently.
- A PostgreSQL outage leaves ingestion, analysis and the dashboard running: the job is on its own pool.

### Settings

- The sweep interval (10 min), batch (10 sessions), settle time after `ended_at` (5 min) and quiet time for an unended session (1 h) are constants.
- `pipeline.persistence.retentionDays` stays the one setting.

### Tests (Mocha, tagged)

- **The bucket builder:**
  - a sample in the wrap frame lands in the right bucket;
  - last values, means, and the sums, counts, mins and maxes;
  - a sample without a lap fraction is dropped;
  - a field with no value is null with `_n` 0;
  - rows of car -1.
- **`SampleRollup`:**
  - which sessions the sweep picks (settled, quiet, never live);
  - one transaction;
  - a count mismatch rolls back;
  - a retry is idempotent.
- **Retention:** raw rows are deleted only for rolled-up sessions; orphans after the window, as today.
- **Explorer:** a rolled-up session's slice equals the slice built from the same raw samples.
- **Metrics:**
  - each aggregation's rollup form;
  - against PostgreSQL, the same `avg`, `min`, `max`, `count` and series by lap from raw samples and from rollups.

### End to end

On a disposable database:

1. A simulated session ends. Its explorer lines and a few sample metrics are noted while raw.
2. The sweep rolls it up (settle time shortened for the run). The explorer and the metrics give the same answers from the buckets.
3. Its raw rows are aged 40 days in SQL and retention runs. The raw rows are gone; the lines and metrics stay.

### Gates

- the server's typecheck and tests;
- the root lint;
- the PostgreSQL integration tests on a disposable database.

## 5. Rollout

Branch `feat/data-retention`, one green commit per step:

1. **The migration:** `car_sample_buckets`, `telemetry_sample_buckets` and `sessions.samples_rolled_up_at`.
2. **The bucket builder, `SampleRollup` and its sweep, and the guarded retention delete.**
3. **The explorer reads rollups** for rolled-up sessions.
4. **Metrics' rollup forms.**
5. **Docs:**
   - `contracts/explorer-feed.md` and `metrics-api.md` (the `percentile` note);
   - AGENTS.md;
   - the notes' Data Retention section;
   - this spec's results.

## Results

Commits on `feat/data-retention`:

- `e458bfb` (tables);
- `a68fbc6` (`SampleRollup`, the sweep and the guarded delete);
- `f736143` (the explorer reads rollups);
- `cb2ee61` (metrics' rollup forms);
- `afb4658` (stats keep their column types);
- the docs.

**End to end.** A fresh disposable database, the real server, the stub OIDC provider, Vite and Chrome signed in as an admin, and a simulated session (sub-session 801, 4 cars, 6 laps, `--end`):

| Check                                                              | Result                                                                |
| ------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Raw, just ended                                                    | not rolled up; 32 car and 38 telemetry samples                        |
| After the settle time (`ended_at` set back 10 min, restart)        | the sweep rolled it up: 32 points, 32 car and 38 telemetry stats rows |
| Explorer slices (position, gap ahead, gap to leader)               | identical to the raw ones                                             |
| Metrics (avg position of car 1, max speed, count of gaps of car 2) | identical to the raw ones, e.g. max speed 64.98935 both ways          |
| Raw rows aged 40 days, restart                                     | retention deleted all 70; the slices and metrics are unchanged        |
| Page errors                                                        | none                                                                  |

**Gates.**

- Server: typecheck, 2886 Mocha tests passing.
- Root lint: clean (warnings only in `apps/hub-server`).
- Integration tests on a disposable database: 107 passing; 2 failing, the persistence ones that predate this work (a session id compared as a string, race-event paging), against 81 passing and 8 failing before.
- New integration cases:
  - rolled-up points equal the explorer's fold of the raw samples, including a lap-wrap frame and a sample without a distance;
  - the stats equal raw `count`, `sum`, `min` and `max` per driver;
  - eight metric cases give the same value and sample count before and after the rollup, with `percentile` close;
  - the sweep picks only settled or quiet sessions and never a live one;
  - retention spares a session that has not rolled up.

## Deviations from the design

- **Points keyed by `seq`, not by bucket.** A car's x can go back (a tow, a reverse, the first sample after a gap), so the explorer can produce the same bucket twice for one car. `car_sample_buckets` is keyed `(session_key, car_idx, seq)`, with `bucket` a column, and holds only the explorer's point per bucket.
- **Metric stats from SQL over the raw columns, in their own tables.** `car_sample_stats` and `telemetry_sample_stats` replace `telemetry_sample_buckets` and the stats columns of `car_sample_buckets`.
  - **Group:** per car, lap, tenth of a lap (`floor(lap_dist_pct × 10)`, -1 when unknown) and driver, with `INSERT … SELECT … GROUP BY` in the rollup's transaction.
  - **Why:** stats taken from the explorer's points would have left out samples without a lap fraction, which raw metrics count.
  - **Result:** `avg`, `min`, `max`, `count` and the `driverId` filter stay exact.
- **Column types.**
  - Sums are double precision. A `real` column's own `sum` would round.
  - Minimums and maximums keep the sample column's type (`int2` positions, `real` gaps, speeds, inputs and fuel), so they read back exactly as raw.
  - The rollup migration was replanned with these types before merging; it had only ever been applied to disposable test databases.
- **No series over samples.** Sample sources had no series before (`seriesGroups: []`), so "series by lap" over rollups was not built. A `lastN` window over a rolled-up session counts stats rows (about a tenth of a lap each).
- **`SampleRollup` options.** The sweep interval, batch, settle time and quiet time are constructor options with the design's values as defaults, so tests can shorten them. Its pool has a 60 s statement timeout, since a long race's `GROUP BY` runs in the background.
- **A session without samples** rolls up to no rows and is marked, so the sweep does not revisit it.
- **Test fixes on the way.** Not part of the design:
  - `test/integration/explorer.test.ts` now truncates `user_sessions`, which made every explorer case fail;
  - the metrics HTTP API integration tests now run as an admin, which the session checks need.
