import { expect } from 'chai';
import type { ExploreLimits, ExploreQuery } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { buildExploreQuery, type ExploreScope } from './explore-query.utils.js';

const LIMITS: ExploreLimits = {
  sampleRefetchMs: 10_000,
  maxSessions: 3,
  maxGroups: 2,
  maxLines: 20,
  defaultLines: 10,
  maxRows: 200,
  maxPoints: 1000,
};
const pace: ExploreQuery = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  sessions: ['k1'],
  filter: {},
  window: { kind: 'all' },
  groupBy: [],
};
const one: ExploreScope = { sessions: ['k1'], cars: new Map([['k1', 'all']]), rolledUp: new Set() };
const two: ExploreScope = {
  sessions: ['k1', 'k2'],
  cars: new Map([
    ['k1', 'all'],
    ['k2', 'all'],
  ]),
  rolledUp: new Set(),
};
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const build = (q: Partial<ExploreQuery>, scope: ExploreScope = one) => {
  const b = buildExploreQuery({ ...pace, ...q }, scope, LIMITS);
  return { ...b, text: squash(b.text) };
};

describe('buildExploreQuery', () => {
  describe('value shape', () => {
    it(`should aggregate one session with the sessions as an array parameter ${TestTypes.UNIT}`, () => {
      const b = build({});
      expect(b.shape).to.equal('value');
      expect(b.text).to.equal(
        'SELECT avg(v) AS value, count(v) AS samples FROM (' +
          'SELECT t.lap_time AS v, t.completed_at AS o FROM laps t WHERE t.session_key = ANY($1::text[]) ' +
          'AND (t.lap_time) IS NOT NULL) w',
      );
      expect(b.values).to.deep.equal([['k1']]);
    });

    it(`should take first by the source's time column ${TestTypes.UNIT}`, () => {
      expect(build({ aggregation: 'first' }).text).to.include(
        '(array_agg(v ORDER BY o ASC))[1] AS value',
      );
    });

    it(`should take last by the source's time column descending ${TestTypes.UNIT}`, () => {
      expect(build({ aggregation: 'last' }).text).to.include(
        '(array_agg(v ORDER BY o DESC))[1] AS value',
      );
    });

    it(`should bind a percentile's p as a parameter ${TestTypes.UNIT}`, () => {
      const b = build({ aggregation: 'percentile', p: 0.9 });
      expect(b.text).to.include(
        'percentile_cont($2::double precision) WITHIN GROUP (ORDER BY v) AS value',
      );
      expect(b.values).to.deep.equal([['k1'], 0.9]);
    });

    it(`should keep the newest n rows when the window is lastN ${TestTypes.UNIT}`, () => {
      expect(build({ window: { kind: 'lastN', n: 5 } }).text).to.include(
        'ORDER BY o DESC LIMIT 5) w',
      );
    });
  });

  describe('rows shape', () => {
    it(`should group by driver and rank lap times lowest first with the group total ${TestTypes.UNIT}`, () => {
      const b = build({ groupBy: ['driver'] });
      expect(b.shape).to.equal('rows');
      expect(b.dimensions).to.deep.equal(['driver']);
      expect(b.text).to.equal(
        'SELECT g0, avg(v) AS value, count(v) AS samples, count(*) OVER () AS total FROM (' +
          'SELECT t.driver_id AS g0, t.lap_time AS v, t.completed_at AS o FROM laps t WHERE t.session_key = ANY($1::text[]) ' +
          'AND (t.lap_time) IS NOT NULL) w GROUP BY g0 ORDER BY value ASC NULLS LAST, g0 LIMIT 200',
      );
    });

    it(`should group by car on its index ${TestTypes.UNIT}`, () => {
      expect(build({ groupBy: ['car'] }).text).to.include('SELECT t.car_idx AS g0');
    });

    it(`should group by class through a left join on session_cars ${TestTypes.UNIT}`, () => {
      const { text } = build({ groupBy: ['class'] });
      expect(text).to.include('SELECT dc.car_class_id AS g0');
      expect(text).to.include(
        'FROM laps t LEFT JOIN session_cars dc ON dc.session_key = t.session_key AND dc.car_idx = t.car_idx WHERE',
      );
    });

    it(`should group laps by stint through the laps-to-stint join ${TestTypes.UNIT}`, () => {
      const { text } = build({ groupBy: ['stint'] });
      expect(text).to.include('SELECT gs.stint_no AS g0');
      expect(text).to.include(
        'JOIN stints gs ON gs.session_key = t.session_key AND gs.car_idx = t.car_idx',
      );
    });

    it(`should group stints by their own number without a join ${TestTypes.UNIT}`, () => {
      const { text } = build({ source: 'stints', field: 'laps', groupBy: ['stint'] });
      expect(text).to.include('SELECT t.stint_no AS g0');
      expect(text).to.not.include('JOIN stints gs');
    });

    it(`should group by session on its key ${TestTypes.UNIT}`, () => {
      expect(build({ groupBy: ['session'] }).text).to.include('SELECT t.session_key AS g0');
    });

    it(`should add the session as the last group when comparing sessions ${TestTypes.UNIT}`, () => {
      const b = build({ sessions: ['k1', 'k2'], groupBy: ['driver'] }, two);
      expect(b.dimensions).to.deep.equal(['driver', 'session']);
      expect(b.text).to.include('SELECT t.driver_id AS g0, t.session_key AS g1');
      expect(b.text).to.include('GROUP BY g0, g1 ORDER BY value ASC NULLS LAST, g0, g1');
    });

    it(`should not add the session twice when it is already a group ${TestTypes.UNIT}`, () => {
      expect(build({ sessions: ['k1', 'k2'], groupBy: ['session'] }, two).dimensions).to.deep.equal(
        ['session'],
      );
    });

    it(`should limit and order by topK ${TestTypes.UNIT}`, () => {
      const b = build({ groupBy: ['car'], topK: { k: 10, order: 'asc' } });
      expect(b.text).to.include('ORDER BY value ASC NULLS LAST, g0 LIMIT 10');
      expect(b.limit).to.equal(10);
    });

    it(`should limit to maxRows and count every group for the cut when there is no topK ${TestTypes.UNIT}`, () => {
      const b = build({ groupBy: ['car'] });
      expect(b.text).to.include('count(*) OVER () AS total');
      expect(b.limit).to.equal(200);
    });
  });

  describe('ranking with no topK', () => {
    const ranked = (q: Partial<ExploreQuery>) =>
      /ORDER BY value (ASC|DESC)/.exec(build({ groupBy: ['car'], ...q }).text)![1];

    it(`should put the lowest first where lower is better ${TestTypes.UNIT}`, () => {
      for (const aggregation of ['avg', 'min', 'max', 'stddev', 'first', 'last'] as const) {
        expect(ranked({ aggregation }), aggregation).to.equal('ASC');
      }
      expect(ranked({ source: 'pit_stops', field: 'duration_s' })).to.equal('ASC');
      for (const field of ['position', 'class_position', 'gap_to_leader']) {
        expect(ranked({ source: 'car_samples', field }), field).to.equal('ASC');
      }
    });

    it(`should put the highest first for counts, totals and everything else ${TestTypes.UNIT}`, () => {
      expect(ranked({ aggregation: 'count' })).to.equal('DESC');
      expect(ranked({ aggregation: 'sum' })).to.equal('DESC');
      expect(ranked({ field: 'fuel_used' })).to.equal('DESC');
      expect(ranked({ source: 'stints', field: 'duration' })).to.equal('DESC');
      expect(ranked({ source: 'car_samples', field: 'gap_ahead' })).to.equal('DESC');
      expect(ranked({ source: 'pit_stops', field: 'duration_s', aggregation: 'stddev' })).to.equal(
        'DESC',
      );
    });

    it(`should keep the best lines when the cap cuts some ${TestTypes.UNIT}`, () => {
      expect(build({ axis: 'lap', groupBy: ['car'] }).text).to.include(
        'ORDER BY total ASC NULLS LAST, g0 LIMIT 10',
      );
    });

    it(`should do as asked when there is a topK ${TestTypes.UNIT}`, () => {
      expect(ranked({ topK: { k: 5, order: 'desc' } })).to.equal('DESC');
    });
  });

  describe('series shape', () => {
    it(`should draw one line along the lap axis with no group ${TestTypes.UNIT}`, () => {
      const b = build({ axis: 'lap' });
      expect(b.shape).to.equal('series');
      expect(b.text).to.equal(
        'WITH base AS (SELECT t.lap AS x, t.lap_time AS v, t.completed_at AS o FROM laps t ' +
          'WHERE t.session_key = ANY($1::text[]) AND (t.lap_time) IS NOT NULL), ' +
          'pts AS (SELECT x, avg(v) AS y, count(v) AS samples FROM base WHERE x IS NOT NULL GROUP BY x), ' +
          'shaped AS (SELECT x, y AS y, samples FROM pts), ' +
          'ranked AS (SELECT s.*, row_number() OVER (ORDER BY x) AS rn, count(*) OVER () AS npoints FROM shaped s) ' +
          'SELECT r.*, 1 AS groups FROM ranked r WHERE r.rn <= 1000 ORDER BY r.x',
      );
    });

    it(`should rank groups in a top CTE limited to the default lines ${TestTypes.UNIT}`, () => {
      const b = build({ axis: 'lap', groupBy: ['driver'] });
      expect(b.limit).to.equal(10);
      expect(b.text).to.include(
        'top AS (SELECT g0, avg(v) AS total, count(*) OVER () AS groups FROM base GROUP BY g0 ' +
          'ORDER BY total ASC NULLS LAST, g0 LIMIT 10)',
      );
      expect(b.text).to.include(
        'SELECT r.*, tp.total, tp.groups FROM ranked r JOIN top tp ON r.g0 IS NOT DISTINCT FROM tp.g0 ' +
          'WHERE r.rn <= 1000 ORDER BY tp.total ASC NULLS LAST, r.g0, r.x',
      );
    });

    it(`should cap lines at topK ${TestTypes.UNIT}`, () => {
      expect(
        build({ axis: 'lap', groupBy: ['driver'], topK: { k: 3, order: 'desc' } }).text,
      ).to.include('LIMIT 3)');
    });

    it(`should count each line's points so a cut line is known ${TestTypes.UNIT}`, () => {
      expect(build({ axis: 'lap', groupBy: ['car'] }).text).to.include(
        'row_number() OVER (PARTITION BY g0 ORDER BY x) AS rn, count(*) OVER (PARTITION BY g0) AS npoints',
      );
    });

    it(`should roll a window per group along the axis ${TestTypes.UNIT}`, () => {
      expect(build({ axis: 'lap', groupBy: ['driver'], rolling: 3 }).text).to.include(
        'pts AS (SELECT k.g0 AS g0, k.x AS x, avg(w.v) AS y, count(w.v) AS samples ' +
          'FROM (SELECT DISTINCT g0, x FROM base WHERE x IS NOT NULL) k ' +
          'JOIN base w ON w.g0 IS NOT DISTINCT FROM k.g0 AND w.x BETWEEN k.x - 2 AND k.x GROUP BY k.g0, k.x)',
      );
    });

    it(`should roll a window with no group on the axis alone ${TestTypes.UNIT}`, () => {
      expect(build({ axis: 'lap', rolling: 5 }).text).to.include(
        'JOIN base w ON w.x BETWEEN k.x - 4 AND k.x GROUP BY k.x',
      );
    });

    it(`should run a total per group when cumulative ${TestTypes.UNIT}`, () => {
      expect(
        build({
          field: 'fuel_used',
          aggregation: 'sum',
          axis: 'lap',
          groupBy: ['car'],
          cumulative: true,
        }).text,
      ).to.include(
        'shaped AS (SELECT g0, x, sum(y) OVER (PARTITION BY g0 ORDER BY x) AS y, samples FROM pts)',
      );
    });

    it(`should draw laps along the stint axis through the stint join ${TestTypes.UNIT}`, () => {
      const { text } = build({ axis: 'stint' });
      expect(text).to.include('SELECT gs.stint_no AS x');
      expect(text).to.include('JOIN stints gs');
    });

    it(`should draw stints along their own number ${TestTypes.UNIT}`, () => {
      expect(build({ source: 'stints', field: 'laps', axis: 'stint' }).text).to.include(
        'SELECT t.stint_no AS x',
      );
    });
    it(`should draw laps along their driver's stint number, grouped by the stint's driver ${TestTypes.UNIT}`, () => {
      const { text, values } = build({ axis: 'driverStint', groupBy: ['driver'] });
      expect(text).to.include('SELECT gs.driver_id AS g0, dn.n AS x');
      expect(text).to.include('PARTITION BY session_key, driver_id ORDER BY started_at');
      expect(text).to.include('dn.stint_no = gs.stint_no');
      expect(values).to.deep.include(['k1']);
    });

    it(`should number stints for the stints source without the lap join ${TestTypes.UNIT}`, () => {
      const { text } = build({ source: 'stints', field: 'laps', axis: 'driverStint' });
      expect(text).to.include('dn.stint_no = t.stint_no');
      expect(text).to.not.include('JOIN stints gs');
    });

    it(`should draw laps along their lap in the stint through the stint join ${TestTypes.UNIT}`, () => {
      const { text } = build({ axis: 'lapInStint', groupBy: ['stint'] });
      expect(text).to.include(
        'SELECT gs.stint_no AS g0, t.lap - gs.start_lap AS x, t.lap_time AS v',
      );
      expect(text).to.include('JOIN stints gs');
    });

    it(`should bucket raw samples by tenth of a lap and widen the buckets to the point limit ${TestTypes.UNIT}`, () => {
      const b = build({
        source: 'car_samples',
        field: 'position',
        aggregation: 'avg',
        axis: 'lapDistance',
        groupBy: ['car'],
      });
      expect(b.text).to.include(
        'base AS (SELECT u.*, floor(u.xb::numeric / u.xw)::int AS x FROM (SELECT r.*, ' +
          'GREATEST(1, CEIL((max(r.xb) OVER () - min(r.xb) OVER () + 1)::numeric / 1000))::int AS xw FROM (' +
          'SELECT t.car_idx AS g0, NULLIF(t.lap, -1) * 10 + floor(t.lap_dist_pct * 10)::int AS xb, (t.position)::float8 AS s, ',
      );
      expect(b.text).to.include(
        'pts AS (SELECT g0, x, sum(s) / nullif(sum(n), 0) AS y, COALESCE(sum(n), 0) AS samples, max(xw) AS xw FROM base',
      );
      expect(b.text).to.include('shaped AS (SELECT g0, x, y AS y, samples, xw FROM pts)');
    });

    it(`should take a rolled-up session's tenth from its stats rows ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = { ...one, rolledUp: new Set(['k1']) };
      const { text } = build(
        { source: 'car_samples', field: 'position', aggregation: 'max', axis: 'lapDistance' },
        scope,
      );
      expect(text).to.include(
        'SELECT NULLIF(t.lap, -1) * 10 + NULLIF(t.sub, -1) AS xb, t.position_sum AS s',
      );
      expect(text).to.include('FROM car_sample_stats t');
    });

    it(`should carry the bucket width through a rolling window ${TestTypes.UNIT}`, () => {
      expect(
        build({
          source: 'car_samples',
          field: 'gap_to_leader',
          aggregation: 'avg',
          axis: 'lapDistance',
          rolling: 3,
        }).text,
      ).to.include(
        'AS samples, max(w.xw) AS xw FROM (SELECT DISTINCT x FROM base WHERE x IS NOT NULL) k',
      );
    });

    it(`should give no bucket width on the other axes ${TestTypes.UNIT}`, () => {
      expect(build({ axis: 'lap' }).text).to.not.include('xw');
    });
  });

  describe('scope', () => {
    it(`should restrict car data per session when one session shows only the caller's car ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = {
        sessions: ['k1', 'k2'],
        cars: new Map<string, 'all' | number[]>([
          ['k1', 'all'],
          ['k2', [4]],
        ]),
        rolledUp: new Set(),
      };
      const b = build({ field: 'fuel_used', aggregation: 'sum', sessions: ['k1', 'k2'] }, scope);
      expect(b.text).to.include(
        'AND ((t.session_key = $2) OR (t.session_key = $3 AND t.car_idx = ANY($4::int[])))',
      );
      expect(b.values).to.deep.equal([['k1', 'k2'], 'k1', 'k2', [4]]);
    });

    it(`should leave car data unrestricted when every session shows every car ${TestTypes.UNIT}`, () => {
      const b = build({ field: 'fuel_used', aggregation: 'sum', sessions: ['k1', 'k2'] }, two);
      expect(b.text).to.not.include('t.car_idx = ANY');
    });

    it(`should not restrict a field that is not car data ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = {
        sessions: ['k1'],
        cars: new Map([['k1', [4]]]),
        rolledUp: new Set(),
      };
      expect(build({}, scope).text).to.not.include('t.car_idx = ANY');
    });

    it(`should read raw samples as parts when no session is rolled up ${TestTypes.UNIT}`, () => {
      const { text } = build({ source: 'car_samples', field: 'position', aggregation: 'avg' });
      expect(text).to.equal(
        'SELECT sum(s) / nullif(sum(n), 0) AS value, COALESCE(sum(n), 0) AS samples FROM (' +
          'SELECT (t.position)::float8 AS s, 1 AS n, t.position AS lo, t.position AS hi, (t.position)::float8 AS m, ' +
          't.ts AS o FROM car_samples t WHERE t.session_key = ANY($1::text[]) AND (t.position) IS NOT NULL) w',
      );
    });

    it(`should union a rolled-up session's stats with a raw session's samples ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = { ...two, rolledUp: new Set(['k2']) };
      const b = build(
        {
          source: 'car_samples',
          field: 'position',
          aggregation: 'max',
          sessions: ['k1', 'k2'],
          axis: 'lap',
        },
        scope,
      );
      expect(b.text).to.include(
        '(SELECT t.session_key AS g0, t.lap AS x, (t.position)::float8 AS s, 1 AS n, t.position AS lo, t.position AS hi, ' +
          '(t.position)::float8 AS m, t.ts AS o FROM car_samples t WHERE t.session_key = ANY($1::text[]) ' +
          'AND (t.position) IS NOT NULL) UNION ALL ' +
          '(SELECT t.session_key AS g0, NULLIF(t.lap, -1) AS x, t.position_sum AS s, t.position_n AS n, ' +
          't.position_min AS lo, t.position_max AS hi, t.position_sum / nullif(t.position_n, 0) AS m, t.first_ts AS o ' +
          'FROM car_sample_stats t WHERE t.session_key = ANY($2::text[]) AND t.position_n > 0)',
      );
      expect(b.text).to.include('max(hi) AS y');
      expect(b.values).to.deep.equal([['k1'], ['k2']]);
    });

    it(`should read only the stats table when every session is rolled up ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = { ...one, rolledUp: new Set(['k1']) };
      const { text } = build(
        { source: 'telemetry_samples', field: 'speed', aggregation: 'percentile', p: 0.5 },
        scope,
      );
      expect(text).to.include('FROM telemetry_sample_stats t');
      expect(text).to.not.include('UNION ALL');
      expect(text).to.include(
        'percentile_cont($2::double precision) WITHIN GROUP (ORDER BY m) AS value',
      );
    });

    it(`should count samples from the parts over samples ${TestTypes.UNIT}`, () => {
      expect(
        build({ source: 'car_samples', field: 'position', aggregation: 'count' }).text,
      ).to.include('SELECT COALESCE(sum(n), 0) AS value, COALESCE(sum(n), 0) AS samples');
    });
  });

  describe('lap flags', () => {
    const FLAGS =
      "('in_lap' = ANY(t.exclusions)) AS fi, ('out_lap' = ANY(t.exclusions)) AS fo, (NOT t.valid_for_pace) AS fv";

    it(`should say which laps of a car's line were in, out or invalid ${TestTypes.UNIT}`, () => {
      const { text } = build({ axis: 'lap', groupBy: ['car'] });
      expect(text).to.include(`t.lap_time AS v, ${FLAGS}, t.completed_at AS o`);
      expect(text).to.include(
        'AS samples, bool_or(fi) AS fi, bool_or(fo) AS fo, bool_or(fv) AS fv FROM base',
      );
      expect(text).to.include('shaped AS (SELECT g0, x, y AS y, samples, fi, fo, fv FROM pts)');
    });

    it(`should flag a single picked car's laps along the lap in the stint ${TestTypes.UNIT}`, () => {
      expect(
        build({ axis: 'lapInStint', groupBy: [], filter: { cars: ['player'] } }).text,
      ).to.include(FLAGS);
    });

    it(`should not flag points that mix laps ${TestTypes.UNIT}`, () => {
      expect(build({ axis: 'lap' }).text).to.not.include('AS fi');
      expect(build({ axis: 'lap', groupBy: ['car'], rolling: 3 }).text).to.not.include('AS fi');
      expect(build({ axis: 'stint', groupBy: ['car'] }).text).to.not.include('AS fi');
    });
  });

  describe('car picks', () => {
    it(`should keep each session to the cars its picks named ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = {
        ...two,
        picks: new Map([
          ['k1', [3, 1]],
          ['k2', [5]],
        ]),
      };
      const b = build({ sessions: ['k1', 'k2'] }, scope);
      expect(b.text).to.include(
        'AND ((t.session_key = $2 AND t.car_idx = ANY($3::int[])) OR (t.session_key = $4 AND t.car_idx = ANY($5::int[])))',
      );
      expect(b.values).to.deep.equal([['k1', 'k2'], 'k1', [3, 1], 'k2', [5]]);
    });

    it(`should read no car of a session whose picks named none ${TestTypes.UNIT}`, () => {
      const b = build({}, { ...one, picks: new Map() });
      expect(b.values).to.deep.equal([['k1'], 'k1', []]);
    });

    it(`should not restrict the cars when the query picks none ${TestTypes.UNIT}`, () => {
      expect(build({}).text).to.not.include('t.car_idx = ANY');
    });
  });

  describe('gap fields', () => {
    const neighbour = (diff: string, cond: string, cls = '') =>
      `(SELECT CASE WHEN ${diff} IS NULL THEN NULL ELSE GREATEST(0, ${diff}) END FROM car_samples a ` +
      `WHERE a.session_key = t.session_key AND a.ts = t.ts AND ${cond}${cls} ORDER BY a.car_idx DESC LIMIT 1)`;
    const classOf = (x: string) =>
      `COALESCE((SELECT c.car_class_id FROM session_cars c WHERE c.session_key = ${x}.session_key AND c.car_idx = ${x}.car_idx), -1)`;

    it(`should take the gap ahead from the car one position ahead at the same tick ${TestTypes.UNIT}`, () => {
      const g = neighbour(
        't.gap_to_leader - a.gap_to_leader',
        't.position > 1 AND a.position = t.position - 1',
      );
      const { text } = build({ source: 'car_samples', field: 'gap_ahead', aggregation: 'avg' });
      expect(text).to.equal(
        'SELECT sum(s) / nullif(sum(n), 0) AS value, COALESCE(sum(n), 0) AS samples FROM (' +
          `SELECT (${g})::float8 AS s, 1 AS n, ${g} AS lo, ${g} AS hi, (${g})::float8 AS m, ` +
          `t.ts AS o FROM car_samples t WHERE t.session_key = ANY($1::text[]) AND (${g}) IS NOT NULL) w`,
      );
    });

    it(`should take the gap behind as the car behind's gap minus the car's own ${TestTypes.UNIT}`, () => {
      const g = neighbour(
        'a.gap_to_leader - t.gap_to_leader',
        't.position > 0 AND a.position = t.position + 1',
      );
      expect(
        build({ source: 'car_samples', field: 'gap_behind', aggregation: 'max' }).text,
      ).to.include(`${g} AS hi`);
    });

    it(`should find a class neighbour by class position within the same class ${TestTypes.UNIT}`, () => {
      const ahead = neighbour(
        't.gap_to_leader - a.gap_to_leader',
        't.class_position > 1 AND a.class_position = t.class_position - 1',
        ` AND ${classOf('a')} = ${classOf('t')}`,
      );
      const behind = neighbour(
        'a.gap_to_leader - t.gap_to_leader',
        't.class_position > 0 AND a.class_position = t.class_position + 1',
        ` AND ${classOf('a')} = ${classOf('t')}`,
      );
      expect(
        build({ source: 'car_samples', field: 'class_gap_ahead', aggregation: 'min' }).text,
      ).to.include(`${ahead} AS lo`);
      expect(
        build({ source: 'car_samples', field: 'class_gap_behind', aggregation: 'min' }).text,
      ).to.include(`${behind} AS lo`);
    });

    it(`should read a rolled-up session's gaps from its stored points shaped as stats ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = { ...one, rolledUp: new Set(['k1']) };
      const { text } = build(
        { source: 'car_samples', field: 'gap_ahead', aggregation: 'avg', axis: 'lap' },
        scope,
      );
      expect(text).to.include(
        'SELECT NULLIF(t.lap, -1) AS x, t.gap_ahead_sum AS s, t.gap_ahead_n AS n, t.gap_ahead_min AS lo, ' +
          't.gap_ahead_max AS hi, t.gap_ahead_sum / nullif(t.gap_ahead_n, 0) AS m, t.first_ts AS o FROM ' +
          '(SELECT b.session_key, b.car_idx, NULL::text AS driver_id, floor(b.x)::int AS lap, ' +
          'floor(b.x * 10)::int % 10 AS sub, NULL::timestamptz AS first_ts, b.gap_ahead::float8 AS gap_ahead_sum, ' +
          '(b.gap_ahead IS NOT NULL)::int AS gap_ahead_n, b.gap_ahead AS gap_ahead_min, b.gap_ahead AS gap_ahead_max ' +
          'FROM car_sample_buckets b) t WHERE t.session_key = ANY($1::text[]) AND t.gap_ahead_n > 0',
      );
    });

    it(`should keep reading a stats field of a rolled-up session from the stats table ${TestTypes.UNIT}`, () => {
      const scope: ExploreScope = { ...one, rolledUp: new Set(['k1']) };
      const { text } = build(
        { source: 'car_samples', field: 'gap_to_leader', aggregation: 'avg' },
        scope,
      );
      expect(text).to.include('FROM car_sample_stats t');
      expect(text).to.not.include('car_sample_buckets');
    });
  });

  it(`should never put a value in the SQL text ${TestTypes.UNIT}`, () => {
    const scope: ExploreScope = {
      sessions: ["k'1", 'k2'],
      cars: new Map<string, 'all' | number[]>([
        ["k'1", [99]],
        ['k2', 'all'],
      ]),
      rolledUp: new Set(),
    };
    const { text } = build(
      {
        field: 'fuel_used',
        aggregation: 'sum',
        sessions: ["k'1", 'k2'],
        filter: { driverId: "x'; DROP TABLE laps; --", carClass: 7, stint: 3 },
        groupBy: ['driver'],
      },
      scope,
    );
    for (const v of ['DROP', "k'1", '99', ' 7 ']) expect(text).to.not.include(v);
  });
});
