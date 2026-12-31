import type {
  ExploreDimension,
  ExploreLimits,
  ExploreQuery,
  ExploreShape,
  ExploreSource,
} from '@iracing-engineer/types';
import { SOURCES, rollupTableOf } from './metrics-whitelist.utils.js';
import {
  LAPS_TO_STINT_JOIN,
  aggregate,
  newParams,
  whereFor,
  type CarRestriction,
  type Params,
} from './metrics-query.utils.js';

/** The sessions a query reads, the caller's cars in each, and which have rolled up their samples. */
export interface ExploreScope {
  sessions: readonly string[];
  cars: ReadonlyMap<string, CarRestriction>;
  rolledUp: ReadonlySet<string>;
  /** The cars the query's picks name in each session, when it picks cars. */
  picks?: ReadonlyMap<string, readonly number[]>;
}

export interface BuiltExplore {
  text: string;
  values: unknown[];
  shape: ExploreShape;
  /** The group columns `g0`, `g1` in order: the query's group-bys, and the session when comparing sessions. */
  dimensions: ExploreDimension[];
  /** Rows or lines shown at most. */
  limit: number;
}

const isSampleSource = (source: ExploreSource) => SOURCES[source].rollup !== undefined;

/** The query's groups: its group-bys, plus the session when it compares sessions. */
export function dimensionsOf(query: ExploreQuery, sessionCount: number): ExploreDimension[] {
  return sessionCount > 1 && !query.groupBy.includes('session')
    ? [...query.groupBy, 'session']
    : [...query.groupBy];
}

/**
 * Whether a series' points are single laps of one car, so each can say it was an in or out lap or invalid (Docs/Specs/
 * live-session-charts.md §1): laps along the lap or the lap in the stint, a line per car, driver or stint (or one picked
 * car), and no rolling window or running total that mixes laps.
 */
export function flagsApply(query: ExploreQuery): boolean {
  if (query.source !== 'laps' || (query.axis !== 'lap' && query.axis !== 'lapInStint'))
    return false;
  if (query.rolling || query.cumulative) return false;
  return (
    query.groupBy.some((d) => d === 'car' || d === 'driver' || d === 'stint') ||
    query.filter.cars?.length === 1
  );
}

export function shapeOf(
  query: Pick<ExploreQuery, 'axis'>,
  dimensions: readonly ExploreDimension[],
): ExploreShape {
  if (query.axis) return 'series';
  return dimensions.length > 0 ? 'rows' : 'value';
}

const LOWER_IS_BETTER = new Set([
  'lap_time',
  'duration_s',
  'position',
  'class_position',
  'gap_to_leader',
]);

/**
 * How groups rank when the query names no order: best first (Docs/Specs/data-explorer-best-first.md). It also decides
 * which lines and rows the cap keeps. A count or a total is more the higher it is, whatever it counts.
 */
export function bestFirst({ field, aggregation }: ExploreQuery): 'ASC' | 'DESC' {
  if (aggregation === 'count' || aggregation === 'sum') return 'DESC';
  // A spread is better small only for lap times, where it is consistency.
  if (aggregation === 'stddev') return field === 'lap_time' ? 'ASC' : 'DESC';
  return LOWER_IS_BETTER.has(field) ? 'ASC' : 'DESC';
}

/**
 * Compiles a validated explorer query into one parameterized SELECT (Docs/Specs/data-explorer-view.md §2). Every
 * identifier comes from the whitelist; every value is a bound parameter. The WHERE is the metrics' own (`whereFor`) over
 * several sessions, each with its own cars. A sample source reads each rolled-up session's stats rows and each other
 * session's raw rows as the same parts (`s`, `n`, `lo`, `hi`, `m`), so one aggregate serves both.
 */
export function buildExploreQuery(
  query: ExploreQuery,
  scope: ExploreScope,
  limits: ExploreLimits,
): BuiltExplore {
  const params = newParams();
  const dims = dimensionsOf(query, scope.sessions.length);
  const shape = shapeOf(query, dims);
  const parts = isSampleSource(query.source);
  const inner = innerSelect(query, scope, dims, parts, params, limits.maxPoints);
  const groups = dims.map((_, i) => `g${i}`);
  const dir = query.topK ? (query.topK.order === 'asc' ? 'ASC' : 'DESC') : bestFirst(query);
  const pp = query.aggregation === 'percentile' ? params.param(query.p) : null;
  const agg = (c: (col: string) => string = (x) => x) => aggregation(query, parts, pp, c);
  const samples = (c: (col: string) => string = (x) => x) =>
    parts ? `COALESCE(sum(${c('n')}), 0)` : `count(${c('v')})`;

  if (shape === 'value') {
    return {
      text: `SELECT ${agg()} AS value, ${samples()} AS samples FROM (${inner}) w`,
      values: params.values,
      shape,
      dimensions: dims,
      limit: 1,
    };
  }

  if (shape === 'rows') {
    const limit = Math.min(query.topK?.k ?? limits.maxRows, limits.maxRows);
    const g = groups.join(', ');
    return {
      text: `SELECT ${g}, ${agg()} AS value, ${samples()} AS samples, count(*) OVER () AS total
        FROM (${inner}) w GROUP BY ${g}
        ORDER BY value ${dir} NULLS LAST, ${g}
        LIMIT ${limit}`,
      values: params.values,
      shape,
      dimensions: dims,
      limit,
    };
  }

  // A series: one line per group along the axis, the groups ranked by their overall value.
  const limit = Math.min(query.topK?.k ?? limits.defaultLines, limits.maxLines);
  const g = groups.join(', ');
  const by = (a: string, b: string) =>
    groups.map((c) => `${a}.${c} IS NOT DISTINCT FROM ${b}.${c}`).join(' AND ');
  const partition = groups.length ? `PARTITION BY ${g} ` : '';
  // Lap distance: each point carries its bucket width in tenths (`xw`), for the result to turn x back into laps.
  const scale = (at: string, agg = true) =>
    query.axis === 'lapDistance' ? (agg ? `, max(${at}xw) AS xw` : ', xw') : '';
  // Lap flags: whether any lap at the point was an in lap, an out lap or invalid.
  const flags = flagsApply(query);
  const flagCols = (agg: boolean) =>
    flags
      ? agg
        ? ', bool_or(fi) AS fi, bool_or(fo) AS fo, bool_or(fv) AS fv'
        : ', fi, fo, fv'
      : '';
  const ctes = [`base AS (${inner})`];
  if (groups.length) {
    ctes.push(`top AS (SELECT ${g}, ${agg()} AS total, count(*) OVER () AS groups
        FROM base GROUP BY ${g} ORDER BY total ${dir} NULLS LAST, ${g} LIMIT ${limit})`);
  }
  if (query.rolling) {
    const n = Math.trunc(query.rolling);
    const w = (col: string) => `w.${col}`;
    const keys = groups.map((c) => `k.${c}`);
    ctes.push(`pts AS (SELECT ${[...keys.map((k, i) => `${k} AS g${i}`), 'k.x AS x'].join(', ')},
        ${agg(w)} AS y, ${samples(w)} AS samples${scale('w.')}
        FROM (SELECT DISTINCT ${[...groups, 'x'].join(', ')} FROM base WHERE x IS NOT NULL) k
        JOIN base w ON ${[...(groups.length ? [by('w', 'k')] : []), `w.x BETWEEN k.x - ${n - 1} AND k.x`].join(' AND ')}
        GROUP BY ${[...keys, 'k.x'].join(', ')})`);
  } else {
    ctes.push(`pts AS (SELECT ${[...groups, 'x'].join(', ')}, ${agg()} AS y, ${samples()} AS samples${scale('')}${flagCols(true)}
        FROM base WHERE x IS NOT NULL GROUP BY ${[...groups, 'x'].join(', ')})`);
  }
  const y = query.cumulative ? `sum(y) OVER (${partition}ORDER BY x)` : 'y';
  ctes.push(
    `shaped AS (SELECT ${[...groups, 'x'].join(', ')}, ${y} AS y, samples${scale('', false)}${flagCols(false)} FROM pts)`,
  );
  ctes.push(`ranked AS (SELECT s.*, row_number() OVER (${partition}ORDER BY x) AS rn,
        count(*) OVER (${partition.trim()}) AS npoints FROM shaped s)`);
  const select = groups.length
    ? `SELECT r.*, tp.total, tp.groups FROM ranked r JOIN top tp ON ${by('r', 'tp')}
        WHERE r.rn <= ${limits.maxPoints} ORDER BY tp.total ${dir} NULLS LAST, ${groups.map((c) => `r.${c}`).join(', ')}, r.x`
    : `SELECT r.*, 1 AS groups FROM ranked r WHERE r.rn <= ${limits.maxPoints} ORDER BY r.x`;
  return {
    text: `WITH ${ctes.join(',\n      ')}\n      ${select}`,
    values: params.values,
    shape,
    dimensions: dims,
    limit,
  };
}

/** The aggregate over the inner rows: the value `v` (with time `o`), or a sample source's parts. */
function aggregation(
  query: ExploreQuery,
  parts: boolean,
  pp: string | null,
  c: (col: string) => string,
): string {
  if (parts) {
    switch (query.aggregation) {
      case 'avg':
        return `sum(${c('s')}) / nullif(sum(${c('n')}), 0)`;
      case 'min':
        return `min(${c('lo')})`;
      case 'max':
        return `max(${c('hi')})`;
      case 'count':
        return `COALESCE(sum(${c('n')}), 0)`;
      case 'percentile':
        return `percentile_cont(${pp}::double precision) WITHIN GROUP (ORDER BY ${c('m')})`;
      default:
        // The whitelist offers sample fields neither sum, stddev, first nor last.
        throw new Error(`${query.aggregation} is not available over samples`);
    }
  }
  switch (query.aggregation) {
    case 'percentile':
      return `percentile_cont(${pp}::double precision) WITHIN GROUP (ORDER BY ${c('v')})`;
    case 'first':
      return `(array_agg(${c('v')} ORDER BY ${c('o')} ASC))[1]`;
    case 'last':
      return `(array_agg(${c('v')} ORDER BY ${c('o')} DESC))[1]`;
    default:
      return aggregate(query.aggregation, c('v'));
  }
}

/** The rows the query reads, each with its groups `g0..`, its axis `x`, its value (or parts) and its time `o`. */
function innerSelect(
  query: ExploreQuery,
  scope: ExploreScope,
  dims: readonly ExploreDimension[],
  parts: boolean,
  params: Params,
  maxPoints: number,
): string {
  const spec = SOURCES[query.source];
  const field = spec.fields[query.field];
  const byDriverStint = query.axis === 'driverStint';
  const stintJoin =
    query.source === 'laps' &&
    (dims.includes('stint') ||
      query.axis === 'stint' ||
      query.axis === 'lapInStint' ||
      byDriverStint);
  // Numbered over every stint of the sessions, before any filter, so a filter cannot renumber them
  // (Docs/Specs/data-explorer-driver-stint.md).
  const numberJoin = byDriverStint
    ? driverStintJoin(query.source === 'stints' ? 't' : 'gs', params.param(scope.sessions))
    : '';
  const distance = query.axis === 'lapDistance';
  const classJoin = dims.includes('class');

  const branch = (rollupTable: string | null, sessions: readonly string[]): string => {
    const rollup = rollupTable !== null;
    const { where } = whereFor(
      query,
      {},
      { kind: 'many', sessions, cars: scope.cars, picks: scope.picks },
      rollup ? query.field : null,
      params,
    );
    const cols = dims.map((d, i) => `${dimension(d, query)} AS g${i}`);
    if (query.axis) cols.push(`${axisOf(query, rollup)} AS ${distance ? 'xb' : 'x'}`);
    if (!parts) cols.push(`${field.expr} AS v`);
    else if (rollup) {
      const f = `t.${query.field}`;
      cols.push(
        `${f}_sum AS s, ${f}_n AS n, ${f}_min AS lo, ${f}_max AS hi, ${f}_sum / nullif(${f}_n, 0) AS m`,
      );
    } else {
      const v = field.expr;
      cols.push(`(${v})::float8 AS s, 1 AS n, ${v} AS lo, ${v} AS hi, (${v})::float8 AS m`);
    }
    if (flagsApply(query)) {
      cols.push(
        `('in_lap' = ANY(t.exclusions)) AS fi, ('out_lap' = ANY(t.exclusions)) AS fo, (NOT t.valid_for_pace) AS fv`,
      );
    }
    cols.push(`${rollup ? 't.first_ts' : spec.orderBy} AS o`);
    const joins = [
      stintJoin ? LAPS_TO_STINT_JOIN : '',
      numberJoin,
      classJoin
        ? 'LEFT JOIN session_cars dc ON dc.session_key = t.session_key AND dc.car_idx = t.car_idx'
        : '',
    ].filter(Boolean);
    return `SELECT ${cols.join(', ')} FROM ${rollupTable ?? spec.table} t ${joins.join(' ')} WHERE ${where.join(' AND ')}`;
  };

  let rows: string;
  if (parts && spec.rollup) {
    const rollupTable = rollupTableOf(query.source, query.field) ?? spec.rollup.table;
    const rolled = scope.sessions.filter((k) => scope.rolledUp.has(k));
    const raw = scope.sessions.filter((k) => !scope.rolledUp.has(k));
    const branches = [
      ...(raw.length ? [branch(null, raw)] : []),
      ...(rolled.length ? [branch(rollupTable, rolled)] : []),
    ];
    rows = branches.length === 1 ? branches[0] : branches.map((b) => `(${b})`).join(' UNION ALL ');
  } else {
    rows = branch(null, scope.sessions);
  }
  if (query.window.kind === 'lastN') {
    rows = `SELECT * FROM (${rows}) u ORDER BY o DESC LIMIT ${Math.trunc(query.window.n)}`;
  }
  if (distance) {
    // Tenths of a lap (`xb`) widened to buckets of `xw` tenths so a line keeps at most maxPoints; x is the bucket's
    // number, so rolling and cumulative step bucket by bucket, and the result turns it back into laps.
    rows = `SELECT u.*, floor(u.xb::numeric / u.xw)::int AS x FROM (SELECT r.*,
        GREATEST(1, CEIL((max(r.xb) OVER () - min(r.xb) OVER () + 1)::numeric / ${maxPoints}))::int AS xw
        FROM (${rows}) r) u`;
  }
  return rows;
}

/** Each stint's number among its driver's stints in the session (`dn.n`), joined to the stint aliased `stint`. */
function driverStintJoin(stint: string, sessions: string): string {
  return `JOIN (SELECT session_key, car_idx, stint_no,
        row_number() OVER (PARTITION BY session_key, driver_id ORDER BY started_at, car_idx, stint_no)::int AS n
        FROM stints WHERE session_key = ANY(${sessions}::text[])) dn
        ON dn.session_key = ${stint}.session_key AND dn.car_idx = ${stint}.car_idx AND dn.stint_no = ${stint}.stint_no`;
}

function dimension(d: ExploreDimension, { source, axis }: ExploreQuery): string {
  switch (d) {
    case 'driver':
      // Along driver stints a lap goes with its stint's driver, whose stints the number counts.
      return source === 'laps' && axis === 'driverStint' ? 'gs.driver_id' : 't.driver_id';
    case 'car':
      return 't.car_idx';
    case 'class':
      return 'dc.car_class_id';
    case 'stint':
      return source === 'stints' ? 't.stint_no' : 'gs.stint_no';
    case 'session':
      return 't.session_key';
  }
}

function axisOf(query: ExploreQuery, rollup: boolean): string {
  if (query.axis === 'stint') return query.source === 'stints' ? 't.stint_no' : 'gs.stint_no';
  if (query.axis === 'driverStint') return 'dn.n';
  if (query.axis === 'lapInStint') return 't.lap - gs.start_lap';
  // A stats row of an unknown lap or tenth is -1. A raw sample's tenth is the stats' `sub`
  // (Docs/Specs/data-retention.md §3), so a session reads the same before and after its rollup.
  if (query.axis === 'lapDistance') {
    return rollup
      ? 'NULLIF(t.lap, -1) * 10 + NULLIF(t.sub, -1)'
      : 'NULLIF(t.lap, -1) * 10 + floor(t.lap_dist_pct * 10)::int';
  }
  return rollup ? 'NULLIF(t.lap, -1)' : 't.lap';
}
