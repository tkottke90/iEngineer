import { expect } from 'chai';
import { stub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { markerQuery, readMarkers } from './markers.js';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const CARS = new Map([
  ['k1', [3]],
  ['k2', [5, 6]],
]);

describe('markerQuery', () => {
  it(`should place pit stops at their lap on the lap axis, each session with its own cars ${TestTypes.UNIT}`, () => {
    const b = markerQuery('pits', CARS, 'lap');
    expect(squash(b.text)).to.equal(
      'SELECT p.session_key, p.car_idx, p.lap AS x, p.duration_s AS v FROM pit_stops p WHERE ' +
        '((p.session_key = $1 AND p.car_idx = ANY($2::int[])) OR (p.session_key = $3 AND p.car_idx = ANY($4::int[]))) ORDER BY x',
    );
    expect(b.values).to.deep.equal(['k1', [3], 'k2', [5, 6]]);
  });

  it(`should place a pit stop by where the car was at its entry on the lap-distance axis ${TestTypes.UNIT}`, () => {
    const text = squash(markerQuery('pits', CARS, 'lapDistance').text);
    expect(text).to.include(
      'COALESCE( (SELECT c.lap + floor(c.lap_dist_pct * 10) / 10.0 FROM car_samples c WHERE c.session_key = p.session_key ' +
        'AND c.car_idx = p.car_idx AND c.ts <= p.entered_at AND c.lap >= 0 AND c.lap_dist_pct IS NOT NULL ORDER BY c.ts DESC LIMIT 1), ' +
        '(SELECT st.lap + st.sub / 10.0 FROM car_sample_stats st WHERE st.session_key = p.session_key AND st.car_idx = p.car_idx ' +
        'AND st.first_ts <= p.entered_at AND st.lap >= 0 AND st.sub >= 0 ORDER BY st.first_ts DESC LIMIT 1), p.lap) AS x',
    );
  });

  it(`should place a stint at its start lap, or its start time on the lap-distance axis ${TestTypes.UNIT}`, () => {
    expect(squash(markerQuery('stints', CARS, 'lap').text)).to.include(
      's.start_lap AS x, s.stint_no AS v FROM stints s',
    );
    expect(squash(markerQuery('stints', CARS, 'lapDistance').text)).to.include(
      'c.ts <= s.started_at',
    );
  });

  it(`should mark every driver after a car's first, at the last lap completed by then ${TestTypes.UNIT}`, () => {
    const text = squash(markerQuery('drivers', CARS, 'lap').text);
    expect(text).to.include(
      '(SELECT max(l.lap) FROM laps l WHERE l.session_key = o.session_key AND l.car_idx = o.car_idx ' +
        'AND l.completed_at <= o.started_at) AS x, COALESCE(o.driver_name, o.driver_id) AS v FROM car_occupancy o',
    );
    expect(text).to.include(
      'AND o.started_at > (SELECT min(o2.started_at) FROM car_occupancy o2 WHERE o2.session_key = o.session_key AND o2.car_idx = o.car_idx)',
    );
  });
});

// Contract: pg@8.23.1 `query(text, values)` → `{ rows }`.
describe('readMarkers', () => {
  it(`should label each kind and order them along the axis ${TestTypes.EXTERNAL}`, async () => {
    const query = stub();
    query.onFirstCall().resolves({ rows: [{ session_key: 'k1', car_idx: 3, x: '12', v: 34.21 }] });
    query.onSecondCall().resolves({ rows: [{ session_key: 'k1', car_idx: 3, x: 4, v: 2 }] });
    query.onThirdCall().resolves({ rows: [{ session_key: 'k1', car_idx: 3, x: 8, v: 'Bob' }] });

    const markers = await readMarkers(
      { query } as never,
      ['pits', 'stints', 'drivers'],
      CARS,
      'lap',
    );

    expect(markers).to.deep.equal([
      { kind: 'stints', sessionKey: 'k1', carIdx: 3, x: 4, label: 'Stint 2' },
      { kind: 'drivers', sessionKey: 'k1', carIdx: 3, x: 8, label: 'Driver: Bob' },
      { kind: 'pits', sessionKey: 'k1', carIdx: 3, x: 12, label: 'Pit · 34.2 s' },
    ]);
  });

  it(`should leave out a marker with no place on the axis ${TestTypes.EXTERNAL}`, async () => {
    const query = stub().resolves({ rows: [{ session_key: 'k1', car_idx: 3, x: null, v: 1 }] });
    expect(await readMarkers({ query } as never, ['stints'], CARS, 'lap')).to.deep.equal([]);
  });

  it(`should not query when there are no cars ${TestTypes.EXTERNAL}`, async () => {
    const query = stub();
    expect(await readMarkers({ query } as never, ['pits'], new Map(), 'lap')).to.deep.equal([]);
    expect(query.called).to.equal(false);
  });

  it(`should reject with the database's error ${TestTypes.EXTERNAL}`, async () => {
    const query = stub().rejects(Object.assign(new Error('timeout'), { code: '57014' }));
    let caught: unknown;
    try {
      await readMarkers({ query } as never, ['pits'], CARS, 'lap');
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string }).code).to.equal('57014');
  });
});
