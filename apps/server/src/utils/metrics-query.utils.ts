// Ported from apps/hub-server/src/metrics/query.ts (Docs/Specs/server-metrics.md).
import { MetricError } from '../types/metrics.js';
import type { MetricDefinition, MetricTarget } from '../types/metrics.js';
import { DEFAULT_SERIES_LIMIT, SOURCES, rollupTableOf } from './metrics-whitelist.utils.js';

export interface BuiltQuery {
  text: string;
  values: unknown[];
}

/** The cars whose car data a caller may read: every car, or these. */
export type CarRestriction = readonly number[] | 'all';

interface Prepared {
  spec: (typeof SOURCES)[keyof typeof SOURCES];
  field: { expr: string };
  /** The table read: the source's, or its rollup's for a rolled-up session. */
  table: string;
  orderBy: string;
  /** The field's rollup column prefix (`t.<prefix>_sum` ...), when the rollup is read. */
  rollupField: string | null;
  values: unknown[];
  param: (v: unknown) => string;
  where: string[];
  /** SQL for "the open stint or lap contributed". */
  partial: string;
  driverParam: string | null;
  stint: number | 'last' | null;
}

/** A query's bound parameters: `param` pushes a value and gives its placeholder. */
export interface Params {
  values: unknown[];
  param: (v: unknown) => string;
}

export function newParams(): Params {
  const values: unknown[] = [];
  return {
    values,
    param: (v: unknown): string => {
      values.push(v);
      return `$${values.length}`;
    },
  };
}

/**
 * The sessions a query reads, and whose car data the caller may see: one session (metrics), or several, each with its
 * own cars (the Data Explorer, Docs/Specs/data-explorer-view.md §2).
 */
export type SessionScope =
  | { kind: 'one'; sessionKey: string; cars: CarRestriction }
  | {
      kind: 'many';
      sessions: readonly string[];
      cars: ReadonlyMap<string, CarRestriction>;
      /** The cars a query picked in each session (Docs/Specs/live-session-charts.md §1); none picked: every car. */
      picks?: ReadonlyMap<string, readonly number[]>;
    };

/** The parts of a definition the WHERE reads. */
export type WhereInput = Pick<MetricDefinition, 'source' | 'field' | 'filter' | 'window'>;

export interface Where {
  where: string[];
  /** SQL for "the open stint or lap contributed". */
  partial: string;
  driverParam: string | null;
  stint: number | 'last' | null;
}

/**
 * The rows a definition and a target select, shared by metrics and the Data Explorer: the session clause, the filters,
 * the car-data restriction, the stint scope and the `partial` expression. `rollupField` reads a rolled-up session's
 * stats rows (`t.<field>_n > 0`) instead of the raw value.
 */
export function whereFor(
  def: WhereInput,
  target: MetricTarget,
  scope: SessionScope,
  rollupField: string | null,
  { param }: Params,
): Where {
  const spec = SOURCES[def.source];
  const field = spec.fields[def.field];

  const carIdx = target.carIdx ?? def.filter.carIdx ?? null;
  const driverId = target.driverId ?? def.filter.driverId ?? null;
  const { carClass, validForPace, validForFuel } = def.filter;

  if (carIdx !== null && !spec.hasCar) {
    throw new MetricError('invalid', `${spec.table} has no car; evaluate it for a driver`, {
      carIdx: `not available on ${spec.table}`,
    });
  }

  const sessionClause =
    scope.kind === 'one'
      ? `t.session_key = ${param(scope.sessionKey)}`
      : `t.session_key = ANY(${param([...scope.sessions])}::text[])`;
  const where = [
    sessionClause,
    rollupField ? `t.${rollupField}_n > 0` : `(${field.expr}) IS NOT NULL`,
  ];
  if (carIdx !== null) where.push(`t.car_idx = ${param(carIdx)}`);
  if (scope.kind === 'many' && scope.picks) {
    // Each session's own cars: a relative pick is a different car from one session to the next.
    const picks = scope.picks;
    const each = scope.sessions.map(
      (key) =>
        `(t.session_key = ${param(key)} AND t.car_idx = ANY(${param([...(picks.get(key) ?? [])])}::int[]))`,
    );
    where.push(`(${each.join(' OR ')})`);
  }
  const driverParam = driverId !== null ? param(driverId) : null;
  if (driverParam) where.push(`t.driver_id = ${driverParam}`);
  if (carClass != null) {
    where.push(
      `EXISTS (SELECT 1 FROM session_cars sc WHERE sc.session_key = t.session_key
         AND sc.car_idx = t.car_idx AND sc.car_class_id = ${param(carClass)})`,
    );
  }
  if (validForPace != null) where.push(`t.valid_for_pace = ${param(validForPace)}`);
  if (validForFuel != null) where.push(`t.valid_for_fuel = ${param(validForFuel)}`);
  // Car data of other cars drops out, so a rival's fuel is no data. Telemetry has no car: its driver must have driven
  // one of the caller's cars.
  if ('carData' in field && field.carData) {
    const restrict = (list: string) =>
      spec.hasCar
        ? `t.car_idx = ANY(${list}::int[])`
        : `EXISTS (SELECT 1 FROM car_occupancy o WHERE o.session_key = t.session_key
             AND o.driver_id = t.driver_id AND o.car_idx = ANY(${list}::int[]))`;
    if (scope.kind === 'one') {
      if (scope.cars !== 'all') where.push(restrict(param([...scope.cars])));
    } else if (scope.sessions.some((key) => (scope.cars.get(key) ?? 'all') !== 'all')) {
      // Each session with its own cars: the caller's car can differ from one session to the next.
      const each = scope.sessions.map((key) => {
        const cars = scope.cars.get(key) ?? 'all';
        const session = `t.session_key = ${param(key)}`;
        return cars === 'all' ? `(${session})` : `(${session} AND ${restrict(param([...cars]))})`;
      });
      where.push(`(${each.join(' OR ')})`);
    }
  }

  // The stint a lap belongs to. A stint owns the laps completed after it opened,
  // up to the start of the next one: the in lap completes after the pit entry
  // that closed its stint, so `end_lap` alone would leave it with nobody. The
  // newest stint has no next one and runs to `end_lap` (open: no limit).
  // `last` is resolved per row's car, and per driver for a driver target, so a
  // class-wide metric works too.
  const stint = def.window.kind === 'lastStint' ? 'last' : (def.filter.stint ?? null);
  if (spec.stintScoped && stint !== null) {
    const by = (a: string) => (driverParam ? ` AND ${a}.driver_id = ${driverParam}` : '');
    const which =
      stint === 'last'
        ? `(SELECT max(s2.stint_no) FROM stints s2
             WHERE s2.session_key = t.session_key AND s2.car_idx = t.car_idx${by('s2')})`
        : param(stint);
    where.push(
      `EXISTS (SELECT 1 FROM stints st WHERE st.session_key = t.session_key
         AND st.car_idx = t.car_idx${by('st')} AND st.stint_no = ${which}
         AND t.lap > st.start_lap
         AND (st.end_lap IS NULL OR t.lap <= COALESCE(
           (SELECT nx.start_lap FROM stints nx WHERE nx.session_key = st.session_key
              AND nx.car_idx = st.car_idx AND nx.stint_no = st.stint_no + 1), st.end_lap)))`,
    );
  }

  let partial = 'false';
  if (def.source === 'stints') partial = '(t.ended_at IS NULL)';
  else if (spec.stintScoped && stint !== null) {
    partial = `EXISTS (SELECT 1 FROM stints o WHERE o.session_key = t.session_key
      AND o.car_idx = t.car_idx AND o.ended_at IS NULL AND t.lap > o.start_lap)`;
  }

  return { where, partial, driverParam, stint };
}

/** The join that gives each lap the stint it was completed after (`gs`), as `buildQuery` scopes a stint. */
export const LAPS_TO_STINT_JOIN = `JOIN stints gs ON gs.session_key = t.session_key AND gs.car_idx = t.car_idx
        AND t.lap > gs.start_lap
        AND (gs.end_lap IS NULL OR t.lap <= COALESCE(
          (SELECT gn.start_lap FROM stints gn WHERE gn.session_key = gs.session_key
             AND gn.car_idx = gs.car_idx AND gn.stint_no = gs.stint_no + 1), gs.end_lap))`;

export interface QueryOptions {
  /**
   * Charts only (Docs/Specs/overlay-charts.md): a `validForPace` definition reads laps by one rule every car can meet,
   * since `valid_for_pace` is stricter for an analysed car than for one known only from field data.
   */
  commonPace?: boolean;
}

/** An outlier is a lap this much over its car's median. */
const OUTLIER_FACTOR = 1.07;

function commonPaceClauses(): string[] {
  const clean = (t: string) =>
    `NOT (${t}.exclusions && ARRAY['in_lap','out_lap','partial']::text[])`;
  return [
    clean('t'),
    `t.lap_time <= ${OUTLIER_FACTOR} * (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY m.lap_time)
       FROM laps m WHERE m.session_key = t.session_key AND m.car_idx = t.car_idx
         AND m.lap_time IS NOT NULL AND ${clean('m')})`,
  ];
}

/** The rows a definition and a target select for one session, shared by the value and the series compilers. */
function prepare(
  def: MetricDefinition,
  target: MetricTarget,
  sessionKey: string,
  cars: CarRestriction,
  rolledUp = false,
  options: QueryOptions = {},
): Prepared {
  const spec = SOURCES[def.source];
  const field = spec.fields[def.field];
  const rollup = rolledUp && 'rollup' in spec ? spec.rollup : undefined;
  const rollupField = rollup ? def.field : null;
  const params = newParams();
  const commonPace =
    options.commonPace === true &&
    def.source === 'laps' &&
    def.field === 'lap_time' &&
    def.filter.validForPace === true;
  const { where, partial, driverParam, stint } = whereFor(
    commonPace ? { ...def, filter: { ...def.filter, validForPace: undefined } } : def,
    target,
    { kind: 'one', sessionKey, cars },
    rollupField,
    params,
  );
  if (commonPace) where.push(...commonPaceClauses());
  return {
    spec,
    field,
    table: rollup ? (rollupTableOf(def.source, def.field) ?? rollup.table) : spec.table,
    orderBy: rollup?.orderBy ?? spec.orderBy,
    rollupField,
    values: params.values,
    param: params.param,
    where,
    partial,
    driverParam,
    stint,
  };
}

/**
 * Compiles a validated definition and a target into one parameterized SELECT
 * that returns `value`, `samples` and `partial`. Pure: no I/O.
 *
 * Every identifier comes from the whitelist; every value is a bound parameter.
 * The inner select picks the rows (and the newest N for a `lastN` window), the
 * outer one aggregates, so a window never changes the aggregation SQL.
 */
export function buildQuery(
  def: MetricDefinition,
  target: MetricTarget,
  sessionKey: string,
  cars: CarRestriction = 'all',
  rolledUp = false,
  options: QueryOptions = {},
): BuiltQuery {
  const { field, table, orderBy, rollupField, values, param, where, partial } = prepare(
    def,
    target,
    sessionKey,
    cars,
    rolledUp,
    options,
  );
  const limit =
    def.window.kind === 'lastN'
      ? ` ORDER BY ${orderBy} DESC LIMIT ${Math.trunc(def.window.n)}`
      : '';
  if (rollupField) {
    // A rolled-up session's stats rows: count, sum, min and max per tenth of a lap. avg, min, max and count come out
    // exactly as over the raw samples; a percentile is over the rows' means (Docs/Specs/data-retention.md §3).
    const f = `t.${rollupField}`;
    const inner = `SELECT ${f}_sum AS s, ${f}_n AS n, ${f}_min AS lo, ${f}_max AS hi, ${f}_sum / nullif(${f}_n, 0) AS m, ${partial} AS p FROM ${table} t WHERE ${where.join(' AND ')}${limit}`;
    return {
      text: `SELECT ${rollupAggregate(def, param)} AS value, COALESCE(sum(n), 0) AS samples, COALESCE(bool_or(p), false) AS partial FROM (${inner}) w`,
      values,
    };
  }
  const ordered = isFirstLast(def.aggregation) ? `, ${orderBy} AS o` : '';
  const inner = `SELECT ${field.expr} AS v${ordered}, ${partial} AS p FROM ${table} t WHERE ${where.join(' AND ')}${limit}`;

  const agg =
    def.aggregation === 'percentile'
      ? `percentile_cont(${param(def.p)}::double precision) WITHIN GROUP (ORDER BY v)`
      : aggregate(def.aggregation, 'v', 'o');

  return {
    text: `SELECT ${agg} AS value, count(v) AS samples, COALESCE(bool_or(p), false) AS partial FROM (${inner}) w`,
    values,
  };
}

/**
 * An aggregation over a rolled-up session's stats rows (`s`, `n`, `lo`, `hi` and the mean `m`), their columns read
 * through `at` (`w.` in a rolling window).
 */
export function rollupAggregate(
  def: MetricDefinition,
  param: (v: unknown) => string,
  at = '',
): string {
  switch (def.aggregation) {
    case 'avg':
      return `sum(${at}s) / nullif(sum(${at}n), 0)`;
    case 'min':
      return `min(${at}lo)`;
    case 'max':
      return `max(${at}hi)`;
    case 'count':
      return `sum(${at}n)`;
    case 'percentile':
      return `percentile_cont(${param(def.p)}::double precision) WITHIN GROUP (ORDER BY ${at}m)`;
    default:
      // The whitelist offers sample fields neither sum nor stddev.
      throw new MetricError('invalid', `${def.aggregation} is not available over samples`, {
        aggregation: 'not available over samples',
      });
  }
}

const isFirstLast = (aggregation: MetricDefinition['aggregation']) =>
  aggregation === 'first' || aggregation === 'last';

/**
 * The aggregate over a column; `first` and `last` take the value with the earliest or latest `order` (the source's
 * time column). The name comes from the validated whitelist, never from input.
 */
export function aggregate(
  aggregation: MetricDefinition['aggregation'],
  col: string,
  order = 'o',
): string {
  if (aggregation === 'first') return `(array_agg(${col} ORDER BY ${order} ASC))[1]`;
  if (aggregation === 'last') return `(array_agg(${col} ORDER BY ${order} DESC))[1]`;
  // Postgres' `stddev` is the sample deviation; say so, and a single row is NULL (no data).
  return aggregation === 'stddev' ? `stddev_samp(${col})` : `${aggregation}(${col})`;
}

export interface BuiltSeriesQuery extends BuiltQuery {
  /** Rows come newest first, capped at the limit; the caller reverses them. */
  newestFirst: true;
}

/**
 * Compiles a series definition into one parameterized SELECT returning one row
 * per point: `x`, `y`, `samples`, `partial` and `driver_id`. Same safety rules
 * as `buildQuery`: identifiers from the whitelist, values as parameters.
 *
 * Sparse by construction: only laps (or stints) that have a non-null value
 * produce a row, so a pit stop leaves a gap and is never bridged. A rolling
 * window is by lap number, not by row count, for the same reason.
 */
export function buildSeriesQuery(
  def: MetricDefinition,
  target: MetricTarget,
  sessionKey: string,
  cars: CarRestriction = 'all',
  rolledUp = false,
  options: QueryOptions = {},
): BuiltSeriesQuery {
  const groupBy = def.groupBy;
  if (def.shape !== 'series' || !groupBy) {
    throw new MetricError('invalid', 'not a series metric', { shape: 'must be series' });
  }
  // A rolled-up session's samples are read from its stats rows as parts (`s`, `n`, `lo`, `hi`, `m`), by lap.
  const { spec, field, table, orderBy, rollupField, values, param, where, partial } = prepare(
    def,
    target,
    sessionKey,
    cars,
    rolledUp,
    options,
  );
  const limit = Math.trunc(def.limit ?? DEFAULT_SERIES_LIMIT);
  const ordered = isFirstLast(def.aggregation) ? `, ${orderBy} AS o` : '';
  // Samples can lack a lap (and a stats row of an unknown lap is -1): no point, rather than a point at no lap.
  const lapKnown = 'rollup' in spec ? ' WHERE x IS NOT NULL' : '';

  // The inner select exposes x (lap or stint number), v (the value) or the parts, p (partial) and d (driver).
  let inner: string;
  if (groupBy === 'lap') {
    const rows =
      def.window.kind === 'lastN'
        ? ` ORDER BY ${orderBy} DESC LIMIT ${Math.trunc(def.window.n)}`
        : '';
    if (rollupField) {
      const f = `t.${rollupField}`;
      inner = `SELECT NULLIF(t.lap, -1) AS x, ${f}_sum AS s, ${f}_n AS n, ${f}_min AS lo, ${f}_max AS hi, ${f}_sum / nullif(${f}_n, 0) AS m, ${partial} AS p, t.driver_id AS d FROM ${table} t WHERE ${where.join(' AND ')}${rows}`;
    } else {
      inner = `SELECT t.lap AS x, ${field.expr} AS v${ordered}, ${partial} AS p, t.driver_id AS d FROM ${spec.table} t WHERE ${where.join(' AND ')}${rows}`;
    }
  } else if (def.source === 'stints') {
    inner = `SELECT t.stint_no AS x, ${field.expr} AS v${ordered}, (t.ended_at IS NULL) AS p, t.driver_id AS d FROM stints t WHERE ${where.join(' AND ')}`;
  } else {
    // Laps by stint: a lap belongs to the stint it was completed after, as in `buildQuery`.
    inner = `SELECT gs.stint_no AS x, ${field.expr} AS v${ordered},
        (gs.ended_at IS NULL) AS p, gs.driver_id AS d
      FROM ${spec.table} t
      ${LAPS_TO_STINT_JOIN}
      WHERE ${where.join(' AND ')}`;
  }

  const agg = (at: string): string => {
    if (rollupField) return rollupAggregate(def, param, at);
    return def.aggregation === 'percentile'
      ? `percentile_cont(${param(def.p)}::double precision) WITHIN GROUP (ORDER BY ${at}v)`
      : aggregate(def.aggregation, `${at}v`, `${at}o`);
  };
  const samples = (at: string): string =>
    rollupField ? `COALESCE(sum(${at}n), 0)` : `count(${at}v)`;

  // A running total takes every point before the newest N are kept, so its last point is the true total.
  const cap = def.cumulative ? '' : ` ORDER BY x DESC LIMIT ${limit}`;
  let text: string;
  if (groupBy === 'lap' && def.rolling) {
    const n = Math.trunc(def.rolling);
    text = `WITH base AS (${inner})
      SELECT g.x AS x, ${agg('w.')} AS y, ${samples('w.')} AS samples,
        COALESCE(bool_or(w.p), false) AS partial, NULL::text AS driver_id
      FROM (SELECT DISTINCT x FROM base${lapKnown}) g
      JOIN base w ON w.x BETWEEN g.x - ${n - 1} AND g.x
      GROUP BY g.x${cap.replace('ORDER BY x', 'ORDER BY g.x')}`;
  } else {
    text = `SELECT x, ${agg('')} AS y, ${samples('')} AS samples,
        COALESCE(bool_or(p), false) AS partial, max(d) AS driver_id
      FROM (${inner}) w${lapKnown}
      GROUP BY x${cap}`;
  }
  if (def.cumulative) {
    text = `SELECT x, sum(y) OVER (ORDER BY x) AS y, samples, partial, driver_id FROM (${text}) c ORDER BY x DESC LIMIT ${limit}`;
  }
  return { text, values, newestFirst: true };
}
