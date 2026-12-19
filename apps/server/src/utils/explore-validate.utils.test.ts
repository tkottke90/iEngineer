import { expect } from 'chai';
import type { ExploreLimits } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { validateExploreQuery } from './explore-validate.utils.js';

const LIMITS: ExploreLimits = {
  sampleRefetchMs: 10_000,
  maxSessions: 3,
  maxGroups: 2,
  maxLines: 20,
  defaultLines: 10,
  maxRows: 200,
  maxPoints: 1000,
};
const base = { source: 'laps', field: 'lap_time', aggregation: 'avg' };
const errorsOf = (input: unknown) => {
  const r = validateExploreQuery(input, LIMITS);
  return r.ok ? {} : r.errors;
};

describe('validateExploreQuery', () => {
  describe('accepts', () => {
    it(`should normalise a minimal query with defaults when only source, field and aggregation are given ${TestTypes.UNIT}`, () => {
      expect(validateExploreQuery(base, LIMITS)).to.deep.equal({
        ok: true,
        query: {
          ...base,
          sessions: [],
          filter: { validForPace: true },
          window: { kind: 'all' },
          groupBy: [],
        },
      });
    });

    it(`should keep an explicit null validForPace on lap_time when the author opts out ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery({ ...base, filter: { validForPace: null } }, LIMITS);
      expect(r.ok && r.query.filter.validForPace).to.equal(null);
    });

    it(`should accept every option together when they apply ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery(
        {
          ...base,
          sessions: ['a', 'b'],
          groupBy: ['driver'],
          axis: 'lap',
          rolling: 3,
          topK: { k: 5, order: 'asc' },
        },
        LIMITS,
      );
      expect(r.ok).to.equal(true);
      expect(r.ok && r.query).to.include({ axis: 'lap', rolling: 3 });
      expect(r.ok && r.query.topK).to.deep.equal({ k: 5, order: 'asc' });
    });

    it(`should default topK's order to desc when it is left out ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery({ ...base, groupBy: ['car'], topK: { k: 3 } }, LIMITS);
      expect(r.ok && r.query.topK).to.deep.equal({ k: 3, order: 'desc' });
    });

    it(`should accept first and last on a boundary source ${TestTypes.UNIT}`, () => {
      expect(validateExploreQuery({ ...base, aggregation: 'last' }, LIMITS).ok).to.equal(true);
    });

    it(`should accept a percentile with p ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery({ ...base, aggregation: 'percentile', p: 0.9 }, LIMITS);
      expect(r.ok && r.query.p).to.equal(0.9);
    });

    it(`should accept cumulative on an axis ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery(
        { ...base, field: 'fuel_used', aggregation: 'sum', axis: 'lap', cumulative: true },
        LIMITS,
      );
      expect(r.ok && r.query.cumulative).to.equal(true);
    });

    it(`should accept session as an explicit group when comparing sessions ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery(
        { ...base, sessions: ['a', 'b'], groupBy: ['driver', 'session'] },
        LIMITS,
      );
      expect(r.ok).to.equal(true);
    });
  });

  describe('rejects', () => {
    it(`should reject a non-object ${TestTypes.UNIT}`, () => {
      expect(errorsOf('laps')).to.deep.equal({ query: 'must be an object' });
    });

    it(`should reject an unknown property under its own key ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, sql: 'x' })).to.have.property('sql', 'unknown property');
    });

    it(`should reject an unknown source ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, source: 'users' })).to.have.property('source');
    });

    it(`should reject a field the source does not have ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, field: 'speed' })).to.have.property('field');
    });

    it(`should reject first on a sample source ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ source: 'car_samples', field: 'position', aggregation: 'first' }),
      ).to.have.property('aggregation');
    });

    it(`should reject sum on a sample field ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ source: 'telemetry_samples', field: 'speed', aggregation: 'sum' }),
      ).to.have.property('aggregation');
    });

    it(`should reject a percentile without p ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, aggregation: 'percentile' })).to.have.property('p');
    });

    it(`should reject p without a percentile ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, p: 0.5 })).to.have.property('p');
    });

    it(`should reject more sessions than the limit ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, sessions: ['a', 'b', 'c', 'd'] })).to.have.property('sessions');
    });

    it(`should reject a session listed twice under its index ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, sessions: ['a', 'a'] })).to.have.property(
        'sessions.1',
        'listed twice',
      );
    });

    it(`should reject a session key that is not a string ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, sessions: [7] })).to.have.property('sessions.0');
    });

    it(`should reject a dimension the source does not offer ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({
          source: 'telemetry_samples',
          field: 'speed',
          aggregation: 'avg',
          groupBy: ['car'],
        }),
      ).to.have.property('groupBy.0');
    });

    it(`should reject an unknown dimension ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, groupBy: ['track'] })).to.have.property('groupBy.0');
    });

    it(`should reject a dimension listed twice ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, groupBy: ['car', 'car'] })).to.have.property(
        'groupBy.1',
        'listed twice',
      );
    });

    it(`should reject three groups ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, groupBy: ['car', 'driver', 'class'] })).to.have.property(
        'groupBy',
      );
    });

    it(`should count the implicit session group when comparing sessions ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ ...base, sessions: ['a', 'b'], groupBy: ['car', 'driver'] }),
      ).to.have.property('groupBy');
    });

    it(`should reject an axis the source does not offer ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ source: 'stints', field: 'laps', aggregation: 'sum', axis: 'lap' }),
      ).to.have.property('axis');
    });

    it(`should reject the lap-distance axis on laps and the lap-in-stint axis on samples ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, axis: 'lapDistance' })).to.have.property('axis');
      expect(
        errorsOf({
          source: 'car_samples',
          field: 'position',
          aggregation: 'avg',
          axis: 'lapInStint',
        }),
      ).to.have.property('axis');
    });

    it(`should accept the lap-in-stint axis on laps and the lap-distance axis on samples ${TestTypes.UNIT}`, () => {
      expect(
        validateExploreQuery({ ...base, axis: 'lapInStint', groupBy: ['stint'] }, LIMITS).ok,
      ).to.equal(true);
      expect(
        validateExploreQuery(
          {
            ...base,
            source: 'telemetry_samples',
            field: 'speed',
            aggregation: 'avg',
            axis: 'lapDistance',
          },
          LIMITS,
        ).ok,
      ).to.equal(true);
    });

    it(`should accept relative and specific car picks ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery({ ...base, filter: { cars: ['player', 'ahead', 7] } }, LIMITS);
      expect(r.ok && r.query.filter.cars).to.deep.equal(['player', 'ahead', 7]);
    });

    it(`should reject the old single-car filter ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, filter: { carIdx: 3 } })).to.have.property('filter.carIdx');
    });

    it(`should reject an unknown pick, a duplicate and too many cars ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, filter: { cars: ['camera'] } })).to.have.property('filter.cars.0');
      expect(errorsOf({ ...base, filter: { cars: [3, 3] } })).to.have.property('filter.cars.1');
      expect(
        errorsOf({ ...base, filter: { cars: Array.from({ length: 13 }, (_, i) => i) } }),
      ).to.have.property('filter.cars');
    });

    it(`should reject specific cars over several sessions but allow relative picks there ${TestTypes.UNIT}`, () => {
      const two = { ...base, sessions: ['a:0', 'b:0'] };
      expect(errorsOf({ ...two, filter: { cars: [3] } })).to.have.property('filter.cars');
      expect(validateExploreQuery({ ...two, filter: { cars: ['player'] } }, LIMITS).ok).to.equal(
        true,
      );
    });

    it(`should accept relativeTo with a relative pick in one session ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery(
        { ...base, filter: { cars: ['ahead'] }, relativeTo: 7 },
        LIMITS,
      );
      expect(r.ok && r.query.relativeTo).to.equal(7);
    });

    it(`should reject relativeTo over several sessions, without a relative pick, or out of range ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ ...base, sessions: ['a:0', 'b:0'], filter: { cars: ['ahead'] }, relativeTo: 7 }),
      ).to.have.property('relativeTo');
      expect(errorsOf({ ...base, filter: { cars: [3] }, relativeTo: 7 })).to.have.property(
        'relativeTo',
      );
      expect(errorsOf({ ...base, relativeTo: 7 })).to.have.property('relativeTo');
      expect(errorsOf({ ...base, filter: { cars: ['ahead'] }, relativeTo: 1000 })).to.have.property(
        'relativeTo',
      );
      expect(errorsOf({ ...base, filter: { cars: ['ahead'] }, relativeTo: 1.5 })).to.have.property(
        'relativeTo',
      );
    });

    it(`should reject car picks on a source without cars ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({
          source: 'telemetry_samples',
          field: 'speed',
          aggregation: 'avg',
          filter: { cars: ['player'] },
        }),
      ).to.have.property('filter.cars');
    });

    it(`should accept markers on a car's lines along the lap or lap distance ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery(
        { ...base, axis: 'lap', groupBy: ['car'], markers: ['drivers', 'pits'] },
        LIMITS,
      );
      expect(r.ok && r.query.markers).to.deep.equal(['pits', 'drivers']);
      expect(
        validateExploreQuery(
          { ...base, axis: 'lap', filter: { cars: ['player'] }, markers: ['stints'] },
          LIMITS,
        ).ok,
      ).to.equal(true);
    });

    it(`should reject markers off those axes, without car lines, or of an unknown kind ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ ...base, axis: 'lapInStint', groupBy: ['car'], markers: ['pits'] }),
      ).to.have.property('markers');
      expect(
        errorsOf({ ...base, axis: 'lap', groupBy: ['driver'], markers: ['pits'] }),
      ).to.have.property('markers');
      expect(
        errorsOf({ ...base, axis: 'lap', groupBy: ['car'], markers: ['flags'] }),
      ).to.have.property('markers');
    });

    it(`should accept a reference on a series with an aggregation the field offers ${TestTypes.UNIT}`, () => {
      const r = validateExploreQuery(
        { ...base, axis: 'lap', reference: { aggregation: 'percentile', p: 0.5 } },
        LIMITS,
      );
      expect(r.ok && r.query.reference).to.deep.equal({ aggregation: 'percentile', p: 0.5 });
    });

    it(`should reject a reference without an axis, of an unoffered aggregation, or a percentile without p ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, reference: { aggregation: 'avg' } })).to.have.property(
        'reference',
      );
      expect(
        errorsOf({
          ...base,
          source: 'car_samples',
          field: 'position',
          axis: 'lap',
          reference: { aggregation: 'sum' },
        }),
      ).to.have.property('reference.aggregation');
      expect(
        errorsOf({ ...base, axis: 'lap', reference: { aggregation: 'percentile' } }),
      ).to.have.property('reference.p');
    });

    it(`should reject rolling without an axis ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, rolling: 3 })).to.have.property('rolling');
    });

    it(`should reject rolling outside 2 to the maximum ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, axis: 'lap', rolling: 1 })).to.have.property('rolling');
    });

    it(`should reject cumulative without an axis ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, cumulative: true })).to.have.property('cumulative');
    });

    it(`should reject cumulative with rolling ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, axis: 'lap', rolling: 3, cumulative: true })).to.have.property(
        'cumulative',
      );
    });

    it(`should reject topK without a group ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, topK: { k: 3 } })).to.have.property('topK');
    });

    it(`should reject a topK k above the line limit on an axis ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ ...base, groupBy: ['car'], axis: 'lap', topK: { k: 21 } }),
      ).to.have.property('topK.k');
    });

    it(`should reject an unknown topK order ${TestTypes.UNIT}`, () => {
      expect(errorsOf({ ...base, groupBy: ['car'], topK: { k: 3, order: 'up' } })).to.have.property(
        'topK.order',
      );
    });

    it(`should reject a stint filter with the lastStint window ${TestTypes.UNIT}`, () => {
      expect(
        errorsOf({ ...base, filter: { stint: 2 }, window: { kind: 'lastStint' } }),
      ).to.have.property('filter.stint');
    });
  });
});
