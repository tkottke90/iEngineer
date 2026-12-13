import { expect } from 'chai';
import { BaseError } from '@tkottke90/js-errors';
import { TestTypes } from '../../test/helpers/test-types.js';
import { toBaseError } from './error.utils.js';

describe('toBaseError', () => {
  it(`should return the same instance when given a BaseError ${TestTypes.UNIT}`, () => {
    const error = new BaseError('camera offline', { carIdx: 4 });

    expect(toBaseError(error)).to.equal(error);
  });

  it(`should keep the message when given a plain Error ${TestTypes.UNIT}`, () => {
    const error = toBaseError(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

    expect(error).to.be.an.instanceOf(BaseError);
    expect(error.message).to.equal('connect ECONNREFUSED 127.0.0.1:5432');
  });

  it(`should copy an Error's own properties into the metadata ${TestTypes.UNIT}`, () => {
    const error = toBaseError(
      Object.assign(new Error('bad json'), { statusCode: 400, type: 'entity.parse.failed' }),
    );

    expect(error.metadata).to.deep.equal({ statusCode: 400, type: 'entity.parse.failed' });
  });

  it(`should use the message property when given a non-Error object with one ${TestTypes.UNIT}`, () => {
    expect(toBaseError({ message: 'not an Error instance' }).message).to.equal(
      'not an Error instance',
    );
  });

  const primitives: Array<[string, unknown, string]> = [
    ['a string', 'oops', 'oops'],
    ['a number', 42, '42'],
    ['null', null, 'null'],
    ['undefined', undefined, 'undefined'],
    ['a boolean', false, 'false'],
  ];

  primitives.forEach(([label, value, message]) => {
    it(`should return a BaseError with message "${message}" when given ${label} ${TestTypes.UNIT}`, () => {
      const error = toBaseError(value);

      expect(error).to.be.an.instanceOf(BaseError);
      expect(error.message).to.equal(message);
    });
  });
});
