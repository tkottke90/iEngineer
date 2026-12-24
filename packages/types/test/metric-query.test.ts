import { expect } from 'chai';
import type { ExploreQuery } from '../src/explore.js';
import type { MetricDefinition } from '../src/metrics.js';
import { SAVED_SERIES_LIMIT, definitionToQuery, queryToDefinition } from '../src/metric-query.js';

const query = (over: Partial<ExploreQuery> = {}): ExploreQuery => ({
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  sessions: [],
  filter: { validForPace: true },
  window: { kind: 'all' },
  groupBy: [],
  ...over,
});

describe('queryToDefinition', () => {
  it('makes a value of a query without an axis', () => {
    expect(queryToDefinition(query())).to.deep.equal({
      ok: true,
      definition: {
        source: 'laps',
        field: 'lap_time',
        aggregation: 'avg',
        filter: { validForPace: true },
        window: { kind: 'all' },
      },
      dropped: [],
    });
  });

  it('makes a series by the axis, keeping the newest 60 points', () => {
    const r = queryToDefinition(query({ axis: 'lap', rolling: 3 }));
    expect(r.ok && r.definition).to.include({
      shape: 'series',
      groupBy: 'lap',
      rolling: 3,
      limit: SAVED_SERIES_LIMIT,
    });
  });

  it('keeps a running total', () => {
    const r = queryToDefinition(
      query({ aggregation: 'sum', field: 'fuel_used', axis: 'lap', cumulative: true }),
    );
    expect(r.ok && r.definition.cumulative).to.equal(true);
  });

  it('keeps the percentile', () => {
    const r = queryToDefinition(query({ aggregation: 'percentile', p: 0.9 }));
    expect(r.ok && r.definition.p).to.equal(0.9);
  });

  it('drops the sessions, the car and the driver, and says so', () => {
    const r = queryToDefinition(
      query({
        sessions: ['801:0'],
        filter: { cars: ['player', 'ahead', 7], driverId: 'a', carClass: 2 },
      }),
    );
    expect(r.ok && r.dropped).to.deep.equal(['sessions', 'cars', 'driverId']);
    expect(r.ok && r.definition.filter).to.deep.equal({ carClass: 2 });
  });

  it('refuses a grouped query', () => {
    expect(
      queryToDefinition(query({ groupBy: ['driver'], topK: { k: 5, order: 'desc' } })),
    ).to.deep.equal({
      ok: false,
      reason: 'grouped',
    });
  });

  it('leaves out the car relative picks were worked out around', () => {
    const r = queryToDefinition(query({ filter: { cars: ['ahead'] }, relativeTo: 7 }));
    expect(r.ok && 'relativeTo' in r.definition).to.equal(false);
    expect(r.ok && r.dropped).to.include('cars');
  });

  for (const axis of ['lapInStint', 'lapDistance', 'driverStint'] as const) {
    it(`refuses a series along ${axis}`, () => {
      expect(queryToDefinition(query({ axis }))).to.deep.equal({ ok: false, reason: 'axis' });
    });
  }
});

describe('definitionToQuery', () => {
  it('reads a value over the newest session', () => {
    const def: MetricDefinition = {
      source: 'pit_stops',
      field: 'duration_s',
      aggregation: 'last',
      filter: {},
      window: { kind: 'lastN', n: 3 },
    };
    expect(definitionToQuery(def)).to.deep.equal({
      source: 'pit_stops',
      field: 'duration_s',
      aggregation: 'last',
      sessions: [],
      filter: {},
      window: { kind: 'lastN', n: 3 },
      groupBy: [],
    });
  });

  it('draws a series along its axis', () => {
    const q = definitionToQuery({
      source: 'laps',
      field: 'fuel_used',
      aggregation: 'sum',
      filter: {},
      window: { kind: 'all' },
      shape: 'series',
      groupBy: 'stint',
      cumulative: true,
      limit: 30,
    });
    expect(q).to.include({ axis: 'stint', cumulative: true });
  });

  it('leaves out a car or driver a definition names', () => {
    const q = definitionToQuery({
      source: 'laps',
      field: 'lap_time',
      aggregation: 'min',
      filter: { carIdx: 3, driverId: 'a', validForPace: null },
      window: { kind: 'all' },
    });
    expect(q.filter).to.deep.equal({ validForPace: null });
  });

  it('round-trips a saved query', () => {
    const saved = query({
      aggregation: 'percentile',
      p: 0.5,
      axis: 'lap',
      rolling: 5,
      window: { kind: 'lastN', n: 20 },
    });
    const r = queryToDefinition(saved);
    expect(r.ok && definitionToQuery(r.definition)).to.deep.equal(saved);
  });
});
