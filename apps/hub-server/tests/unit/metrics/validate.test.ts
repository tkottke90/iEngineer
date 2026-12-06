import { describe, it } from 'mocha';
import { expect } from 'chai';
import { validateDefinition } from '../../../src/metrics/validate.js';
import { BUILTINS } from '../../../src/metrics/builtins.js';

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
  it('accepts every built-in unchanged', () => {
    for (const b of BUILTINS) {
      const r = validateDefinition(b.definition);
      expect(r.ok, b.name).to.equal(true);
      if (r.ok) expect(r.def).to.deep.equal(b.definition);
    }
  });

  it('turns validForPace on for lap time unless it is set explicitly', () => {
    const on = validateDefinition(base);
    expect(on.ok && on.def.filter.validForPace).to.equal(true);
    const off = validateDefinition({ ...base, filter: { validForPace: null } });
    expect(off.ok && off.def.filter.validForPace).to.equal(null);
    const fuel = validateDefinition({ ...base, field: 'fuel_used' });
    expect(fuel.ok && fuel.def.filter.validForPace).to.equal(undefined);
  });

  it('defaults the window to all and the filter to empty', () => {
    const r = validateDefinition({ source: 'pit_stops', field: 'duration_s', aggregation: 'max' });
    expect(r.ok && r.def.window).to.deep.equal({ kind: 'all' });
  });

  it('reports every problem at once, keyed by path', () => {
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

  it('rejects unknown fields, sources and top-level keys', () => {
    expect(errorsOf({ ...base, field: 'completed_at' })).to.have.property('field');
    expect(errorsOf({ ...base, source: 'sessions' })).to.have.property('source');
    expect(errorsOf({ ...base, sql: 'select 1' })).to.have.property('sql');
    expect(errorsOf('select 1')).to.have.property('definition');
  });

  it('keeps injection-shaped strings out of identifiers', () => {
    const e = errorsOf({ ...base, field: 'lap_time; DROP TABLE laps', source: 'laps; --' });
    expect(e).to.have.keys('source');
    expect(errorsOf({ ...base, field: "lap_time'--" })).to.have.property('field');
    expect(errorsOf({ ...base, field: '__proto__' })).to.have.property('field');
    expect(errorsOf({ ...base, field: 'constructor' })).to.have.property('field');
  });

  it('allows a driver id as a bound string, whatever it contains', () => {
    const r = validateDefinition({ ...base, filter: { driverId: "name:O'Brien; --" } });
    expect(r.ok).to.equal(true);
  });

  it('checks the aggregation against the field', () => {
    expect(
      errorsOf({ source: 'car_samples', field: 'position', aggregation: 'sum' }),
    ).to.have.property('aggregation');
  });

  it('needs p for a percentile and nowhere else', () => {
    expect(errorsOf({ ...base, aggregation: 'percentile' })).to.have.property('p');
    expect(errorsOf({ ...base, aggregation: 'percentile', p: 1.5 })).to.have.property('p');
    expect(errorsOf({ ...base, p: 0.5 })).to.have.property('p');
    expect(validateDefinition({ ...base, aggregation: 'percentile', p: 0.9 }).ok).to.equal(true);
  });

  it('bounds lastN', () => {
    expect(errorsOf({ ...base, window: { kind: 'lastN', n: 1001 } })).to.have.property('window.n');
    expect(errorsOf({ ...base, window: { kind: 'lastN', n: 1.5 } })).to.have.property('window.n');
    expect(errorsOf({ ...base, window: { kind: 'lastN' } })).to.have.property('window.n');
    expect(validateDefinition({ ...base, window: { kind: 'lastN', n: 10 } }).ok).to.equal(true);
  });

  it('allows stint scoping only where laps can be matched to a stint', () => {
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

  it('keeps car filters off the player-only telemetry series', () => {
    const e = errorsOf({
      source: 'telemetry_samples',
      field: 'speed',
      aggregation: 'avg',
      filter: { carIdx: 3 },
    });
    expect(e).to.have.property('filter.carIdx');
  });
});
