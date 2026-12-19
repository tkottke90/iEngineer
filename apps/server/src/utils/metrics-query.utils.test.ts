// Ported from apps/hub-server/tests/unit/metrics/query.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { buildQuery, buildSeriesQuery } from './metrics-query.utils.js';
import { BUILTINS } from '../entities/metrics/builtins.js';
import { isMetricError } from '../types/metrics.js';
import type { MetricDefinition } from '../types/metrics.js';

const lapAvg: MetricDefinition = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  filter: { validForPace: true },
  window: { kind: 'all' },
};
const squash = (s: string) => s.replace(/\s+/g, ' ');

describe('buildQuery', () => {
  it(`aggregates one source with the session and filters as parameters ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery(lapAvg, { carIdx: 4 }, 'k:0');
    expect(squash(text)).to.equal(
      'SELECT avg(v) AS value, count(v) AS samples, COALESCE(bool_or(p), false) AS partial FROM (' +
        'SELECT t.lap_time AS v, false AS p FROM laps t WHERE t.session_key = $1 AND (t.lap_time) IS NOT NULL ' +
        'AND t.car_idx = $2 AND t.valid_for_pace = $3) w',
    );
    expect(values).to.deep.equal(['k:0', 4, true]);
  });

  it(`never puts a value in the SQL text ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery(
      { ...lapAvg, filter: { driverId: "x'; DROP TABLE laps; --", carClass: 7, stint: 3 } },
      { carIdx: 99 },
      "k'0",
    );
    for (const v of ['DROP', "k'0", '99', ' 7 ']) expect(text).to.not.include(v);
  });

  it(`lets the target override the definition for car and driver ${TestTypes.UNIT}`, () => {
    const def = { ...lapAvg, filter: { carIdx: 1, driverId: 'a' } };
    expect(buildQuery(def, {}, 'k').values).to.deep.equal(['k', 1, 'a']);
    expect(buildQuery(def, { carIdx: 2, driverId: 'b' }, 'k').values).to.deep.equal(['k', 2, 'b']);
  });

  it(`filters by class through session_cars ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery({ ...lapAvg, filter: { carClass: 3 } }, {}, 'k');
    expect(squash(text)).to.include('FROM session_cars sc WHERE sc.session_key = t.session_key');
    expect(squash(text)).to.include('sc.car_class_id = $2');
    expect(values).to.deep.equal(['k', 3]);
  });

  it(`takes the newest N rows before aggregating for lastN ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery({ ...lapAvg, window: { kind: 'lastN', n: 5 } }, {}, 'k');
    expect(squash(text)).to.include('ORDER BY t.completed_at DESC LIMIT 5) w');
  });

  it(`scopes a stint number through stints, open at the end ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery({ ...lapAvg, filter: { stint: 2 } }, { carIdx: 1 }, 'k');
    const q = squash(text);
    expect(q).to.include('st.stint_no = $3');
    expect(q).to.include('t.lap > st.start_lap AND (st.end_lap IS NULL OR t.lap <= COALESCE(');
    expect(q).to.include('nx.stint_no = st.stint_no + 1), st.end_lap)');
    expect(q).to.include('o.ended_at IS NULL');
    expect(values).to.deep.equal(['k', 1, 2]);
  });

  it(`resolves the last stint per car, and per driver for a driver target ${TestTypes.UNIT}`, () => {
    const def: MetricDefinition = { ...lapAvg, window: { kind: 'lastStint' } };
    const car = squash(buildQuery(def, { carIdx: 1 }, 'k').text);
    expect(car).to.include('st.stint_no = (SELECT max(s2.stint_no) FROM stints s2');
    expect(car).to.not.include('driver_id');
    const driver = squash(buildQuery(def, { driverId: 'd' }, 'k').text);
    expect(driver).to.include('s2.driver_id = $2');
    expect(driver).to.include('st.driver_id = $2');
    expect(driver).to.include('t.driver_id = $2');
  });

  it(`counts an open stint as partial for the stints source ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery(
      {
        source: 'stints',
        field: 'duration',
        aggregation: 'avg',
        filter: {},
        window: { kind: 'all' },
      },
      { carIdx: 1 },
      'k',
    );
    expect(squash(text)).to.include('(t.ended_at IS NULL) AS p');
    expect(squash(text)).to.include('COALESCE(t.ended_at, now())');
  });

  it(`binds the percentile ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery({ ...lapAvg, aggregation: 'percentile', p: 0.9 }, {}, 'k');
    expect(squash(text)).to.include(
      'percentile_cont($3::double precision) WITHIN GROUP (ORDER BY v)',
    );
    expect(values).to.deep.equal(['k', true, 0.9]);
  });

  it(`refuses a car target on the player-only telemetry series ${TestTypes.UNIT}`, () => {
    const def: MetricDefinition = {
      source: 'telemetry_samples',
      field: 'speed',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    };
    let err: unknown;
    try {
      buildQuery(def, { carIdx: 2 }, 'k');
    } catch (e) {
      err = e;
    }
    expect(isMetricError(err) && err.code).to.equal('invalid');
    expect(buildQuery(def, { driverId: 'd' }, 'k').values).to.deep.equal(['k', 'd']);
  });

  it(`compiles every built-in ${TestTypes.UNIT}`, () => {
    for (const b of BUILTINS)
      expect(() => buildQuery(b.definition, { carIdx: 0 }, 'k'), b.name).to.not.throw();
  });
});

const lapSeries: MetricDefinition = { ...lapAvg, shape: 'series', groupBy: 'lap' };

describe('buildQuery stddev', () => {
  it(`names the sample deviation explicitly ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery({ ...lapAvg, aggregation: 'stddev' }, { carIdx: 1 }, 'k');
    expect(squash(text)).to.contain('stddev_samp(v) AS value');
  });
});

describe('buildSeriesQuery', () => {
  it(`groups by lap, newest points first, one row per lap ${TestTypes.UNIT}`, () => {
    const { text, values } = buildSeriesQuery(lapSeries, { carIdx: 4 }, 'k:0');
    expect(squash(text)).to.contain('SELECT t.lap AS x, t.lap_time AS v');
    expect(squash(text)).to.contain('GROUP BY x ORDER BY x DESC LIMIT 60');
    expect(values).to.deep.equal(['k:0', 4, true]);
  });

  it(`applies the limit as a number, never as a parameter ${TestTypes.UNIT}`, () => {
    const { text, values } = buildSeriesQuery({ ...lapSeries, limit: 12 }, { carIdx: 4 }, 'k');
    expect(text).to.contain('LIMIT 12');
    expect(values).to.not.include(12);
  });

  it(`rolls over lap numbers, not rows, so a gap shortens the window ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery({ ...lapSeries, rolling: 5 }, { carIdx: 4 }, 'k');
    expect(squash(text)).to.contain('JOIN base w ON w.x BETWEEN g.x - 4 AND g.x');
    expect(squash(text)).to.contain('ORDER BY g.x DESC LIMIT 60');
  });

  it(`binds the percentile after the filters ${TestTypes.UNIT}`, () => {
    const { text, values } = buildSeriesQuery(
      { ...lapSeries, aggregation: 'percentile', p: 0.9 },
      { carIdx: 4 },
      'k',
    );
    expect(squash(text)).to.contain('percentile_cont($4::double precision)');
    expect(values).to.deep.equal(['k', 4, true, 0.9]);
  });

  it(`keeps the current stint for a lastStint window, grouped by lap ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      { ...lapSeries, window: { kind: 'lastStint' } },
      { driverId: 'd1' },
      'k',
    );
    expect(squash(text)).to.contain('max(s2.stint_no)');
    expect(squash(text)).to.contain('GROUP BY x');
  });

  it(`resolves a lap to its stint, and carries the stint driver ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      { ...lapAvg, shape: 'series', groupBy: 'stint' },
      { carIdx: 4 },
      'k',
    );
    expect(squash(text)).to.contain('SELECT gs.stint_no AS x');
    expect(squash(text)).to.contain('gs.driver_id AS d');
    expect(squash(text)).to.contain('max(d) AS driver_id');
  });

  it(`groups the stints source by its own stint number ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      {
        source: 'stints',
        field: 'laps',
        aggregation: 'avg',
        filter: {},
        window: { kind: 'all' },
        shape: 'series',
        groupBy: 'stint',
      },
      { carIdx: 4 },
      'k',
    );
    expect(squash(text)).to.contain('SELECT t.stint_no AS x, t.laps AS v');
  });

  it(`never puts a value in the SQL text ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      { ...lapSeries, filter: { driverId: "x'; DROP TABLE laps; --", carClass: 7 } },
      {},
      'k',
    );
    expect(text).to.not.contain('DROP');
    expect(text).to.not.contain("x'");
  });

  it(`refuses a value definition ${TestTypes.UNIT}`, () => {
    expect(() => buildSeriesQuery(lapAvg, { carIdx: 1 }, 'k')).to.throw();
  });
});

describe('car data narrowing', () => {
  const fuel: MetricDefinition = { ...lapAvg, field: 'fuel_used', filter: {} };

  it(`leaves the query unchanged when every car may be read ${TestTypes.UNIT}`, () => {
    expect(buildQuery(fuel, {}, 'k', 'all')).to.deep.equal(buildQuery(fuel, {}, 'k'));
  });

  it(`limits car data to the caller's cars as one bound list ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery(fuel, { carIdx: 4 }, 'k', [3, 4]);
    expect(squash(text)).to.include('AND t.car_idx = $2 AND t.car_idx = ANY($3::int[])');
    expect(values).to.deep.equal(['k', 4, [3, 4]]);
  });

  it(`does not narrow field data ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery(lapAvg, {}, 'k', [3]);
    expect(text).to.not.include('ANY');
    expect(values).to.deep.equal(['k', true]);
  });

  it(`narrows pit service ${TestTypes.UNIT}`, () => {
    const def: MetricDefinition = {
      ...lapAvg,
      source: 'pit_stops',
      field: 'fuel_added',
      filter: {},
    };
    expect(squash(buildQuery(def, {}, 'k', [3]).text)).to.include('t.car_idx = ANY($2::int[])');
  });

  it(`narrows telemetry by the cars its driver drove ${TestTypes.UNIT}`, () => {
    const def: MetricDefinition = {
      source: 'telemetry_samples',
      field: 'fuel_level',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    };
    const { text, values } = buildQuery(def, {}, 'k', [3]);
    expect(squash(text)).to.include(
      'EXISTS (SELECT 1 FROM car_occupancy o WHERE o.session_key = t.session_key AND o.driver_id = t.driver_id AND o.car_idx = ANY($2::int[]))',
    );
    expect(values).to.deep.equal(['k', [3]]);
  });

  it(`narrows a series the same way ${TestTypes.UNIT}`, () => {
    const def: MetricDefinition = { ...fuel, shape: 'series', groupBy: 'lap' };
    const { text, values } = buildSeriesQuery(def, {}, 'k', [3]);
    expect(squash(text)).to.include('t.car_idx = ANY($2::int[])');
    expect(values[1]).to.deep.equal([3]);
  });

  it(`never puts the car list in the SQL text ${TestTypes.UNIT}`, () => {
    expect(buildQuery(fuel, {}, 'k', [987654]).text).to.not.include('987654');
  });
});

// Docs/Specs/data-retention.md §3: a rolled-up session's sample metrics read its stats rows.
describe('gap fields in a metric', () => {
  const gap = (over: Partial<MetricDefinition> = {}): MetricDefinition => ({
    source: 'car_samples',
    field: 'gap_ahead',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
    ...over,
  });

  it(`reads a live session's gap ahead from the neighbouring sample ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery(gap(), { carIdx: 3 }, 'k:0');
    expect(squash(text)).to.include(
      'FROM car_samples a WHERE a.session_key = t.session_key AND a.ts = t.ts',
    );
    expect(squash(text)).to.include('FROM car_samples t WHERE t.session_key = $1');
  });

  it(`reads a rolled-up session's gap ahead from the stored points ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery(gap(), { carIdx: 3 }, 'k:0', 'all', true);
    expect(squash(text)).to.include(
      'FROM car_sample_buckets b) t WHERE t.session_key = $1 AND t.gap_ahead_n > 0 AND t.car_idx = $2',
    );
    expect(values).to.deep.equal(['k:0', 3]);
  });

  it(`draws a rolled-up session's gap ahead by lap from the stored points ${TestTypes.UNIT}`, () => {
    const def = gap({ shape: 'series', groupBy: 'lap' });
    expect(squash(buildSeriesQuery(def, { carIdx: 3 }, 'k:0', 'all', true).text)).to.include(
      'SELECT NULLIF(t.lap, -1) AS x, t.gap_ahead_sum AS s',
    );
  });
});

describe('buildQuery over a rolled-up session', () => {
  const speed = (over: Partial<MetricDefinition> = {}): MetricDefinition => ({
    source: 'telemetry_samples',
    field: 'speed',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
    ...over,
  });
  const inner =
    'SELECT t.speed_sum AS s, t.speed_n AS n, t.speed_min AS lo, t.speed_max AS hi, t.speed_sum / nullif(t.speed_n, 0) AS m, ' +
    'false AS p FROM telemetry_sample_stats t WHERE t.session_key = $1 AND t.speed_n > 0';

  it(`averages as the sum of sums over the sum of counts ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery(speed(), {}, 'k:0', 'all', true);
    expect(squash(text)).to.equal(
      `SELECT sum(s) / nullif(sum(n), 0) AS value, COALESCE(sum(n), 0) AS samples, COALESCE(bool_or(p), false) AS partial FROM (${inner}) w`,
    );
    expect(values).to.deep.equal(['k:0']);
  });

  for (const [aggregation, sql] of [
    ['min', 'min(lo)'],
    ['max', 'max(hi)'],
    ['count', 'sum(n)'],
  ] as const) {
    it(`renders ${aggregation} over the rows' ${sql} ${TestTypes.UNIT}`, () => {
      expect(squash(buildQuery(speed({ aggregation }), {}, 'k:0', 'all', true).text)).to.match(
        new RegExp(`^SELECT ${sql.replace(/[()]/g, '\\$&')} AS value`),
      );
    });
  }

  it(`takes a percentile over the rows' means, its fraction a parameter ${TestTypes.UNIT}`, () => {
    const { text, values } = buildQuery(
      speed({ aggregation: 'percentile', p: 0.9 }),
      {},
      'k:0',
      'all',
      true,
    );
    expect(squash(text)).to.include(
      'percentile_cont($2::double precision) WITHIN GROUP (ORDER BY m) AS value',
    );
    expect(values).to.deep.equal(['k:0', 0.9]);
  });

  it(`keeps the filters and the car-data restriction on the stats rows ${TestTypes.UNIT}`, () => {
    const def: MetricDefinition = {
      source: 'car_samples',
      field: 'position',
      aggregation: 'avg',
      filter: { carClass: 4, driverId: 'A' },
      window: { kind: 'all' },
    };
    const { text, values } = buildQuery(def, { carIdx: 2 }, 'k:0', 'all', true);
    expect(squash(text)).to.include(
      'FROM car_sample_stats t WHERE t.session_key = $1 AND t.position_n > 0 AND t.car_idx = $2 AND t.driver_id = $3',
    );
    expect(squash(text)).to.include('sc.car_class_id = $4');
    expect(values).to.deep.equal(['k:0', 2, 'A', 4]);
  });

  it(`orders a lastN window by the rows' first sample time ${TestTypes.UNIT}`, () => {
    expect(
      squash(buildQuery(speed({ window: { kind: 'lastN', n: 20 } }), {}, 'k:0', 'all', true).text),
    ).to.include('ORDER BY t.first_ts DESC LIMIT 20');
  });

  it(`reads the raw samples when the session has not rolled up ${TestTypes.UNIT}`, () => {
    expect(squash(buildQuery(speed(), {}, 'k:0').text)).to.include('FROM telemetry_samples t');
  });

  it(`reads laps the same either way ${TestTypes.UNIT}`, () => {
    expect(buildQuery(lapAvg, {}, 'k:0', 'all', true)).to.deep.equal(buildQuery(lapAvg, {}, 'k:0'));
  });
});

// Docs/Specs/metric-builder.md §3: what a saved explorer query adds to a metric.
describe('metric definition extensions', () => {
  const value = (over: Partial<MetricDefinition>): MetricDefinition => ({ ...lapAvg, ...over });
  const series = (over: Partial<MetricDefinition>): MetricDefinition => ({
    ...lapAvg,
    shape: 'series',
    groupBy: 'lap',
    ...over,
  });

  it(`takes first by the source's time column ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery(value({ aggregation: 'first' }), { carIdx: 4 }, 'k');
    expect(squash(text)).to.equal(
      'SELECT (array_agg(v ORDER BY o ASC))[1] AS value, count(v) AS samples, COALESCE(bool_or(p), false) AS partial FROM (' +
        'SELECT t.lap_time AS v, t.completed_at AS o, false AS p FROM laps t WHERE t.session_key = $1 ' +
        'AND (t.lap_time) IS NOT NULL AND t.car_idx = $2 AND t.valid_for_pace = $3) w',
    );
  });

  it(`takes last by the source's time column, latest first ${TestTypes.UNIT}`, () => {
    const { text } = buildQuery(
      value({ source: 'pit_stops', field: 'duration_s', aggregation: 'last', filter: {} }),
      {},
      'k',
    );
    expect(squash(text)).to.contain('(array_agg(v ORDER BY o DESC))[1] AS value');
    expect(squash(text)).to.contain('t.entered_at AS o');
  });

  it(`takes first per lap in a series ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(series({ aggregation: 'first' }), { carIdx: 4 }, 'k');
    expect(squash(text)).to.contain(
      'SELECT t.lap AS x, t.lap_time AS v, t.completed_at AS o, false AS p',
    );
    expect(squash(text)).to.contain('SELECT x, (array_agg(v ORDER BY o ASC))[1] AS y');
  });

  it(`runs a total over the whole series before keeping the newest points ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      series({ field: 'fuel_used', aggregation: 'sum', filter: {}, cumulative: true, limit: 10 }),
      { carIdx: 4 },
      'k',
    );
    expect(squash(text)).to.equal(
      'SELECT x, sum(y) OVER (ORDER BY x) AS y, samples, partial, driver_id FROM (' +
        'SELECT x, sum(v) AS y, count(v) AS samples, COALESCE(bool_or(p), false) AS partial, max(d) AS driver_id ' +
        'FROM (SELECT t.lap AS x, t.fuel_used AS v, false AS p, t.driver_id AS d FROM laps t WHERE t.session_key = $1 ' +
        'AND (t.fuel_used) IS NOT NULL AND t.car_idx = $2) w GROUP BY x) c ORDER BY x DESC LIMIT 10',
    );
  });

  it(`draws pit stops by lap ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      series({ source: 'pit_stops', field: 'duration_s', aggregation: 'max', filter: {} }),
      {},
      'k',
    );
    expect(squash(text)).to.contain(
      'SELECT t.lap AS x, t.duration_s AS v, false AS p, t.driver_id AS d FROM pit_stops t',
    );
    expect(squash(text)).to.not.contain('x IS NOT NULL');
  });

  it(`draws raw samples by lap, leaving out samples without a lap ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      series({ source: 'car_samples', field: 'position', aggregation: 'avg', filter: {} }),
      { carIdx: 1 },
      'k',
    );
    expect(squash(text)).to.equal(
      'SELECT x, avg(v) AS y, count(v) AS samples, COALESCE(bool_or(p), false) AS partial, max(d) AS driver_id ' +
        'FROM (SELECT t.lap AS x, t.position AS v, false AS p, t.driver_id AS d FROM car_samples t ' +
        'WHERE t.session_key = $1 AND (t.position) IS NOT NULL AND t.car_idx = $2) w WHERE x IS NOT NULL ' +
        'GROUP BY x ORDER BY x DESC LIMIT 60',
    );
  });

  it(`draws a rolled-up session's samples by lap from its stats rows ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      series({ source: 'car_samples', field: 'position', aggregation: 'max', filter: {} }),
      { carIdx: 1 },
      'k',
      'all',
      true,
    );
    expect(squash(text)).to.equal(
      'SELECT x, max(hi) AS y, COALESCE(sum(n), 0) AS samples, COALESCE(bool_or(p), false) AS partial, max(d) AS driver_id ' +
        'FROM (SELECT NULLIF(t.lap, -1) AS x, t.position_sum AS s, t.position_n AS n, t.position_min AS lo, ' +
        't.position_max AS hi, t.position_sum / nullif(t.position_n, 0) AS m, false AS p, t.driver_id AS d ' +
        'FROM car_sample_stats t WHERE t.session_key = $1 AND t.position_n > 0 AND t.car_idx = $2) w ' +
        'WHERE x IS NOT NULL GROUP BY x ORDER BY x DESC LIMIT 60',
    );
  });

  it(`rolls a rolled-up session's parts over the window ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      series({
        source: 'telemetry_samples',
        field: 'speed',
        aggregation: 'avg',
        filter: {},
        rolling: 3,
      }),
      { driverId: 'a' },
      'k',
      'all',
      true,
    );
    expect(squash(text)).to.contain(
      'SELECT g.x AS x, sum(w.s) / nullif(sum(w.n), 0) AS y, COALESCE(sum(w.n), 0) AS samples',
    );
    expect(squash(text)).to.contain('FROM (SELECT DISTINCT x FROM base WHERE x IS NOT NULL) g');
    expect(squash(text)).to.contain('FROM telemetry_sample_stats t');
  });

  it(`reads raw samples when the session has not rolled up ${TestTypes.UNIT}`, () => {
    const { text } = buildSeriesQuery(
      series({ source: 'car_samples', field: 'position', aggregation: 'max', filter: {} }),
      {},
      'k',
    );
    expect(text).to.contain('FROM car_samples t');
  });
});
