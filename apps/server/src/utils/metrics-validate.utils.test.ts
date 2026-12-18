// Ported from apps/hub-server/tests/unit/metrics/validate.test.ts.
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { validateDefinition, validateSlug, validateTargetFree } from './metrics-validate.utils.js';
import { BUILTINS } from '../entities/metrics/builtins.js';

const base = {
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  filter: {},
  window: { kind: 'all' },
};

const errorsOf = (input: unknown): Record<string, string> => {
  const r = validateDefinition(input);
  if (r.ok) throw new Error('expected a rejection');
  return r.errors;
};

describe('validateDefinition', () => {
  it(`accepts every built-in unchanged ${TestTypes.UNIT}`, () => {
    for (const b of BUILTINS) {
      const r = validateDefinition(b.definition);
      expect(r.ok, b.name).to.equal(true);
      if (r.ok) expect(r.def).to.deep.equal(b.definition);
    }
  });

  it(`turns validForPace on for lap time unless it is set explicitly ${TestTypes.UNIT}`, () => {
    const on = validateDefinition(base);
    expect(on.ok && on.def.filter.validForPace).to.equal(true);
    const off = validateDefinition({ ...base, filter: { validForPace: null } });
    expect(off.ok && off.def.filter.validForPace).to.equal(null);
    const fuel = validateDefinition({ ...base, field: 'fuel_used' });
    expect(fuel.ok && fuel.def.filter.validForPace).to.equal(undefined);
  });

  it(`defaults the window to all and the filter to empty ${TestTypes.UNIT}`, () => {
    const r = validateDefinition({ source: 'pit_stops', field: 'duration_s', aggregation: 'max' });
    expect(r.ok && r.def.window).to.deep.equal({ kind: 'all' });
  });

  it(`reports every problem at once, keyed by path ${TestTypes.UNIT}`, () => {
    const e = errorsOf({
      source: 'drivers',
      field: 'x',
      aggregation: 'median',
      filter: { carClass: -1, bogus: 1 },
      window: { kind: 'lastN', n: 0 },
    });
    expect(e).to.include.keys(
      'source',
      'aggregation',
      'filter.carClass',
      'filter.bogus',
      'window.n',
    );
  });

  it(`rejects unknown fields, sources and top-level keys ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...base, field: 'completed_at' })).to.have.property('field');
    expect(errorsOf({ ...base, source: 'sessions' })).to.have.property('source');
    expect(errorsOf({ ...base, sql: 'select 1' })).to.have.property('sql');
    expect(errorsOf('select 1')).to.have.property('definition');
  });

  it(`keeps injection-shaped strings out of identifiers ${TestTypes.UNIT}`, () => {
    const e = errorsOf({ ...base, field: 'lap_time; DROP TABLE laps', source: 'laps; --' });
    expect(e).to.have.keys('source');
    expect(errorsOf({ ...base, field: "lap_time'--" })).to.have.property('field');
    expect(errorsOf({ ...base, field: '__proto__' })).to.have.property('field');
    expect(errorsOf({ ...base, field: 'constructor' })).to.have.property('field');
  });

  it(`allows a driver id as a bound string, whatever it contains ${TestTypes.UNIT}`, () => {
    const r = validateDefinition({ ...base, filter: { driverId: "name:O'Brien; --" } });
    expect(r.ok).to.equal(true);
  });

  it(`checks the aggregation against the field ${TestTypes.UNIT}`, () => {
    expect(
      errorsOf({ source: 'car_samples', field: 'position', aggregation: 'sum' }),
    ).to.have.property('aggregation');
  });

  it(`needs p for a percentile and nowhere else ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...base, aggregation: 'percentile' })).to.have.property('p');
    expect(errorsOf({ ...base, aggregation: 'percentile', p: 1.5 })).to.have.property('p');
    expect(errorsOf({ ...base, p: 0.5 })).to.have.property('p');
    expect(validateDefinition({ ...base, aggregation: 'percentile', p: 0.9 }).ok).to.equal(true);
  });

  it(`bounds lastN ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...base, window: { kind: 'lastN', n: 1001 } })).to.have.property('window.n');
    expect(errorsOf({ ...base, window: { kind: 'lastN', n: 1.5 } })).to.have.property('window.n');
    expect(errorsOf({ ...base, window: { kind: 'lastN' } })).to.have.property('window.n');
    expect(validateDefinition({ ...base, window: { kind: 'lastN', n: 10 } }).ok).to.equal(true);
  });

  it(`allows stint scoping only where laps can be matched to a stint ${TestTypes.UNIT}`, () => {
    expect(
      errorsOf({
        source: 'pit_stops',
        field: 'duration_s',
        aggregation: 'avg',
        window: { kind: 'lastStint' },
      }),
    ).to.have.property('window.kind');
    expect(
      errorsOf({ source: 'stints', field: 'laps', aggregation: 'avg', filter: { stint: 2 } }),
    ).to.have.property('filter.stint');
    expect(
      errorsOf({ ...base, filter: { stint: 'last' }, window: { kind: 'lastStint' } }),
    ).to.have.property('filter.stint');
  });

  it(`keeps car filters off the player-only telemetry series ${TestTypes.UNIT}`, () => {
    const e = errorsOf({
      source: 'telemetry_samples',
      field: 'speed',
      aggregation: 'avg',
      filter: { carIdx: 3 },
    });
    expect(e).to.have.property('filter.carIdx');
  });
});

describe('validateDefinition series', () => {
  const series = { ...base, shape: 'series', groupBy: 'lap' };

  it(`accepts a series by lap and by stint, and keeps the fields ${TestTypes.UNIT}`, () => {
    const a = validateDefinition({ ...series, rolling: 5, limit: 30 });
    expect(a.ok && a.def).to.include({ shape: 'series', groupBy: 'lap', rolling: 5, limit: 30 });
    expect(validateDefinition({ ...series, groupBy: 'stint' }).ok).to.equal(true);
  });

  it(`leaves a value metric without series fields ${TestTypes.UNIT}`, () => {
    const r = validateDefinition({ ...base, shape: 'value' });
    expect(r.ok && Object.keys(r.def)).to.not.include.members(['groupBy', 'rolling', 'limit']);
  });

  it(`needs a group by, and rejects series fields on a value ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...base, shape: 'series' })).to.have.property('groupBy');
    expect(errorsOf({ ...base, groupBy: 'lap' })).to.have.property('groupBy');
    expect(errorsOf({ ...base, limit: 5 })).to.have.property('limit');
    expect(errorsOf({ ...base, shape: 'wide' })).to.have.property('shape');
  });

  it(`offers each source only its own series axes ${TestTypes.UNIT}`, () => {
    const e = errorsOf({
      source: 'pit_stops',
      field: 'duration_s',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
      shape: 'series',
      groupBy: 'stint',
    });
    expect(e).to.have.property('groupBy');
    expect(
      errorsOf({
        source: 'stints',
        field: 'laps',
        aggregation: 'avg',
        filter: {},
        window: { kind: 'all' },
        shape: 'series',
        groupBy: 'lap',
      }),
    ).to.have.property('groupBy');
  });

  it(`allows rolling only by lap, without lastStint or a stint filter ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...series, groupBy: 'stint', rolling: 3 })).to.have.property('rolling');
    expect(errorsOf({ ...series, rolling: 3, window: { kind: 'lastStint' } })).to.have.property(
      'rolling',
    );
    expect(errorsOf({ ...series, rolling: 3, filter: { stint: 2 } })).to.have.property('rolling');
    expect(errorsOf({ ...series, rolling: 1 })).to.have.property('rolling');
    expect(errorsOf({ ...series, rolling: 51 })).to.have.property('rolling');
  });

  it(`bounds the limit ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...series, limit: 0 })).to.have.property('limit');
    expect(errorsOf({ ...series, limit: 201 })).to.have.property('limit');
  });

  it(`takes every stint when grouping by stint ${TestTypes.UNIT}`, () => {
    expect(
      errorsOf({ ...series, groupBy: 'stint', window: { kind: 'lastN', n: 3 } }),
    ).to.have.property('groupBy');
  });

  it(`allows stddev where a sum applies, not where it does not ${TestTypes.UNIT}`, () => {
    expect(validateDefinition({ ...base, aggregation: 'stddev' }).ok).to.equal(true);
    expect(
      errorsOf({
        source: 'car_samples',
        field: 'position',
        aggregation: 'stddev',
        filter: {},
        window: { kind: 'all' },
      }),
    ).to.have.property('aggregation');
  });
});

describe('validateDefinition extensions', () => {
  const ok = (input: unknown) => validateDefinition(input).ok;

  it(`accepts first and last on laps, stints and pit stops ${TestTypes.UNIT}`, () => {
    expect(ok({ ...base, aggregation: 'first' })).to.equal(true);
    expect(ok({ ...base, source: 'stints', field: 'laps', aggregation: 'last' })).to.equal(true);
    expect(ok({ ...base, source: 'pit_stops', field: 'duration_s', aggregation: 'last' })).to.equal(
      true,
    );
  });

  it(`rejects first and last on a sample source ${TestTypes.UNIT}`, () => {
    expect(
      errorsOf({ ...base, source: 'car_samples', field: 'position', aggregation: 'first' }),
    ).to.have.property('aggregation');
  });

  it(`accepts a running total on a series ${TestTypes.UNIT}`, () => {
    const r = validateDefinition({
      ...base,
      aggregation: 'sum',
      shape: 'series',
      groupBy: 'lap',
      cumulative: true,
    });
    expect(r.ok && r.def.cumulative).to.equal(true);
  });

  it(`rejects a running total on a value ${TestTypes.UNIT}`, () => {
    expect(errorsOf({ ...base, cumulative: true })).to.have.property(
      'cumulative',
      'only valid with the series shape',
    );
  });

  it(`rejects a running total with rolling ${TestTypes.UNIT}`, () => {
    expect(
      errorsOf({ ...base, shape: 'series', groupBy: 'lap', rolling: 3, cumulative: true }),
    ).to.have.property('cumulative', 'cannot be combined with rolling');
  });

  it(`accepts a series by lap on pit stops and samples ${TestTypes.UNIT}`, () => {
    expect(
      ok({ ...base, source: 'pit_stops', field: 'duration_s', shape: 'series', groupBy: 'lap' }),
    ).to.equal(true);
    expect(
      ok({ ...base, source: 'car_samples', field: 'position', shape: 'series', groupBy: 'lap' }),
    ).to.equal(true);
    expect(
      ok({ ...base, source: 'telemetry_samples', field: 'speed', shape: 'series', groupBy: 'lap' }),
    ).to.equal(true);
  });

  it(`rejects a series by stint on a sample source ${TestTypes.UNIT}`, () => {
    expect(
      errorsOf({
        ...base,
        source: 'car_samples',
        field: 'position',
        shape: 'series',
        groupBy: 'stint',
      }),
    ).to.have.property('groupBy');
  });
});

describe('validateSlug', () => {
  it(`should keep a valid slug ${TestTypes.UNIT}`, () => {
    expect(validateSlug('fuel_lap', 'Fuel per lap')).to.deep.equal({
      slug: 'fuel_lap',
      errors: {},
    });
  });

  it(`should derive the slug from the name when none is given ${TestTypes.UNIT}`, () => {
    expect(validateSlug(undefined, 'Fuel per lap').slug).to.equal('fuel_per_lap');
    expect(validateSlug('', 'Fuel per lap').slug).to.equal('fuel_per_lap');
  });

  it(`should reject a slug that is not template-safe ${TestTypes.UNIT}`, () => {
    expect(validateSlug('Fuel-Lap', 'x').errors).to.have.property('slug');
    expect(validateSlug('1fuel', 'x').errors).to.have.property('slug');
  });

  it(`should reject a built-in's slug ${TestTypes.UNIT}`, () => {
    expect(validateSlug('avg_lap', 'x').errors).to.deep.equal({
      slug: "is a built-in metric's slug",
    });
  });
});

describe('validateTargetFree', () => {
  const def = (filter: Record<string, unknown>) =>
    ({ ...base, filter }) as unknown as Parameters<typeof validateTargetFree>[0];

  it(`should accept a definition without a car or driver ${TestTypes.UNIT}`, () => {
    expect(validateTargetFree(def({ carClass: 2, validForPace: true }))).to.deep.equal({});
  });

  it(`should reject a car filter, which an alias supplies ${TestTypes.UNIT}`, () => {
    expect(validateTargetFree(def({ carIdx: 3 }))).to.have.property('definition.filter.carIdx');
  });

  it(`should reject a driver filter, which an alias supplies ${TestTypes.UNIT}`, () => {
    expect(validateTargetFree(def({ driverId: 'a' }))).to.have.property(
      'definition.filter.driverId',
    );
  });
});
