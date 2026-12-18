import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { MetricError } from '../../types/metrics.js';
import { toMetricError } from './errors.js';

const withCode = (code: string) => Object.assign(new Error(`failed with ${code}`), { code });

describe('toMetricError', () => {
  for (const code of [
    '08006',
    '57P01',
    '53300',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EAI_AGAIN',
  ]) {
    it(`should turn an error with code ${code} into an unavailable MetricError ${TestTypes.UNIT}`, () => {
      const result = toMetricError(withCode(code));

      expect(result).to.be.instanceOf(MetricError);
      expect(result).to.include({
        code: 'unavailable',
        statusCode: 503,
        message: 'the database is not reachable',
      });
    });
  }

  for (const message of [
    'timeout exceeded when trying to connect',
    'Connection terminated unexpectedly',
  ]) {
    it(`should turn "${message}" into an unavailable MetricError ${TestTypes.UNIT}`, () => {
      expect(toMetricError(new Error(message))).to.include({ code: 'unavailable' });
    });
  }

  it(`should return a MetricError as it is ${TestTypes.UNIT}`, () => {
    const error = new MetricError('conflict', 'a metric with that name exists', {
      name: 'already used',
    });

    expect(toMetricError(error)).to.equal(error);
  });

  it(`should return any other error as it is ${TestTypes.UNIT}`, () => {
    const error = withCode('22P02');

    expect(toMetricError(error)).to.equal(error);
  });
});

describe('MetricError', () => {
  const cases = [
    ['invalid', 400],
    ['builtin', 403],
    ['not_found', 404],
    ['conflict', 409],
    ['unavailable', 503],
    ['timeout', 504],
  ] as const;

  for (const [code, status] of cases) {
    it(`should carry status ${status} for code ${code} ${TestTypes.UNIT}`, () => {
      expect(new MetricError(code, 'x').statusCode).to.equal(status);
    });
  }

  it(`should put the code and field errors in its metadata ${TestTypes.UNIT}`, () => {
    const error = new MetricError('invalid', 'the metric is not valid', {
      'definition.field': 'unknown field',
    });

    expect(error.metadata).to.deep.equal({
      code: 'invalid',
      errors: { 'definition.field': 'unknown field' },
    });
  });

  it(`should expose its message on a 5xx ${TestTypes.UNIT}`, () => {
    expect(new MetricError('unavailable', 'x').expose).to.equal(true);
  });
});
