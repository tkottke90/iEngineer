import { MetricError } from './types.js';
import type { MetricDefinition, MetricTarget } from './types.js';
import { SOURCES } from './whitelist.js';

export interface BuiltQuery {
  text: string;
  values: unknown[];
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
): BuiltQuery {
  const spec = SOURCES[def.source];
  const field = spec.fields[def.field];
  const values: unknown[] = [sessionKey];
  const param = (v: unknown): string => {
    values.push(v);
    return `$${values.length}`;
  };

  const carIdx = target.carIdx ?? def.filter.carIdx ?? null;
  const driverId = target.driverId ?? def.filter.driverId ?? null;
  const { carClass, validForPace, validForFuel } = def.filter;

  if (carIdx !== null && !spec.hasCar) {
    throw new MetricError('invalid', `${spec.table} has no car; evaluate it for a driver`, {
      carIdx: `not available on ${spec.table}`,
    });
  }

  const where = ['t.session_key = $1', `(${field.expr}) IS NOT NULL`];
  if (carIdx !== null) where.push(`t.car_idx = ${param(carIdx)}`);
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

  const limit =
    def.window.kind === 'lastN'
      ? ` ORDER BY ${spec.orderBy} DESC LIMIT ${Math.trunc(def.window.n)}`
      : '';
  const inner = `SELECT ${field.expr} AS v, ${partial} AS p FROM ${spec.table} t WHERE ${where.join(' AND ')}${limit}`;

  const agg =
    def.aggregation === 'percentile'
      ? `percentile_cont(${param(def.p)}::double precision) WITHIN GROUP (ORDER BY v)`
      : `${def.aggregation}(v)`;

  return {
    text: `SELECT ${agg} AS value, count(v) AS samples, COALESCE(bool_or(p), false) AS partial FROM (${inner}) w`,
    values,
  };
}
