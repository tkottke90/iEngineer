import { expect } from 'chai';
import type { Pool } from 'pg';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { MetricDefinition } from '../../types/metrics.js';
import { BUILTINS } from './builtins.js';
import { evaluate, evaluateSeries } from './evaluate.js';

// Contract: pg@8.23.1 `pool.query(text, values)` resolving `{ rows }`; SQLSTATE 57014 on a statement timeout.

const VALUE: MetricDefinition = BUILTINS[0].definition;
const SERIES: MetricDefinition = { ...VALUE, shape: 'series', groupBy: 'lap' };

describe('metrics evaluation', () => {
  let query: SinonStub;
  let pool: Pool;

  beforeEach(() => {
    query = stub();
    pool = { query } as unknown as Pool;
  });

  afterEach(() => {
    restore();
  });

  describe('evaluate over samples', () => {
    const SPEED: MetricDefinition = {
      source: 'telemetry_samples',
      field: 'speed',
      aggregation: 'avg',
      filter: {},
      window: { kind: 'all' },
    };

    it(`should read the session's rollup state first, then its stats rows once rolled up ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [{ rolled: true }] });
      query.onSecondCall().resolves({ rows: [{ value: '180', samples: '9', partial: false }] });

      const result = await evaluate(pool, '77:0', SPEED);

      assert.calledWith(query.firstCall, match(/samples_rolled_up_at IS NOT NULL/), ['77:0']);
      expect(query.secondCall.args[0]).to.include('FROM telemetry_sample_stats t');
      expect(result).to.deep.include({ value: 180, samples: 9 });
    });

    it(`should read the raw samples of a session not rolled up ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [{ rolled: false }] });
      query.onSecondCall().resolves({ rows: [{ value: '180', samples: '9', partial: false }] });

      await evaluate(pool, '77:0', SPEED);

      expect(query.secondCall.args[0]).to.include('FROM telemetry_samples t');
    });

    it(`should not look a laps metric's session up ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ value: '91.5', samples: '4', partial: false }] });

      await evaluate(pool, '77:0', VALUE);

      assert.calledOnce(query);
    });
  });

  describe('evaluate', () => {
    it(`should run one parameterized query scoped to the session ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ value: '91.5', samples: '4', partial: false }] });

      await evaluate(pool, '77:0', VALUE, { carIdx: 3 });

      assert.calledOnceWithExactly(query, match.string, match.array.contains(['77:0']));
    });

    it(`should report the value, sample count and partial flag ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ value: '91.5', samples: '4', partial: true }] });

      expect(await evaluate(pool, '77:0', VALUE)).to.deep.equal({
        value: 91.5,
        samples: 4,
        partial: true,
        status: 'ok',
      });
    });

    it(`should report no data as null, never 0 ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ value: null, samples: '0', partial: false }] });

      expect(await evaluate(pool, '77:0', VALUE)).to.deep.equal({
        value: null,
        samples: 0,
        partial: false,
        status: 'no_data',
      });
    });

    it(`should turn a statement timeout into a timeout MetricError ${TestTypes.EXTERNAL}`, async () => {
      query.rejects(
        Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }),
      );

      const err = await evaluate(pool, '77:0', VALUE).catch((e: unknown) => e);

      expect(err).to.include({ code: 'timeout', statusCode: 504 });
    });

    it(`should turn a refused connection into an unavailable MetricError ${TestTypes.EXTERNAL}`, async () => {
      query.rejects(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));

      const err = await evaluate(pool, '77:0', VALUE).catch((e: unknown) => e);

      expect(err).to.include({ code: 'unavailable', statusCode: 503 });
    });

    it(`should reject a car target that is not an integer without querying ${TestTypes.EXTERNAL}`, async () => {
      const err = await evaluate(pool, '77:0', VALUE, { carIdx: 1.5 }).catch((e: unknown) => e);

      expect(err).to.include({ code: 'invalid' });
      assert.notCalled(query);
    });
  });

  describe('evaluateSeries', () => {
    it(`should read a rolled-up session's stats rows for a series over samples ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [{ rolled: true }] });
      query.onSecondCall().resolves({ rows: [{ x: '1', y: '3', partial: false }] });
      const def: MetricDefinition = {
        source: 'car_samples',
        field: 'position',
        aggregation: 'max',
        filter: {},
        window: { kind: 'all' },
        shape: 'series',
        groupBy: 'lap',
      };

      await evaluateSeries(pool, '77:0', def, { carIdx: 1 });

      assert.calledWith(query.firstCall, match(/samples_rolled_up_at IS NOT NULL/), ['77:0']);
      assert.calledWith(query.secondCall, match(/FROM car_sample_stats t/));
    });

    it(`should not ask about rollups for a series over laps ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [] });

      await evaluateSeries(pool, '77:0', SERIES);

      assert.neverCalledWith(query, match(/samples_rolled_up_at/));
    });

    it(`should return the points oldest first ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({
        rows: [
          { x: '3', y: '90.1', partial: true },
          { x: '2', y: '90.4', partial: false },
        ],
      });

      const result = await evaluateSeries(pool, '77:0', SERIES);

      expect(result.points).to.deep.equal([
        { x: 2, y: 90.4 },
        { x: 3, y: 90.1 },
      ]);
    });

    it(`should take partial from the newest point ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ x: '3', y: '90.1', partial: true }] });

      expect((await evaluateSeries(pool, '77:0', SERIES)).partial).to.equal(true);
    });

    it(`should leave out points with no value ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({
        rows: [
          { x: '3', y: null, partial: false },
          { x: '2', y: '90.4', partial: false },
        ],
      });

      expect((await evaluateSeries(pool, '77:0', SERIES)).points).to.deep.equal([
        { x: 2, y: 90.4 },
      ]);
    });

    it(`should carry the driver of a stint point ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ x: '1', y: '25', partial: false, driver_id: '841653' }] });

      expect((await evaluateSeries(pool, '77:0', SERIES)).points[0]).to.deep.equal({
        x: 1,
        y: 25,
        driverId: '841653',
      });
    });

    it(`should report no data with no points ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [] });

      expect(await evaluateSeries(pool, '77:0', SERIES)).to.deep.equal({
        points: [],
        partial: false,
        status: 'no_data',
      });
    });
  });

  describe('the common lap rule', () => {
    it(`should replace the valid-for-pace filter only when asked ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [{ value: '90', samples: '3', partial: false }] });

      await evaluate(pool, '77:0', VALUE);
      await evaluate(pool, '77:0', VALUE, {}, 'all', { commonPace: true });

      expect(query.firstCall.args[0]).to.include('t.valid_for_pace =').and.not.include('1.07');
      expect(query.secondCall.args[0]).to.include('1.07').and.not.include('t.valid_for_pace =');
    });
  });
});
