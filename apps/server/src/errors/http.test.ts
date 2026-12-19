import { expect } from 'chai';
import { BaseError } from '@tkottke90/js-errors';
import { TestTypes } from '../../test/helpers/test-types.js';
import { BadRequestError, HTTPError } from './http.js';

// The error middleware reads `statusCode` off these to pick the response status.
describe('HTTPError', () => {
  it(`should carry the status code it was given ${TestTypes.UNIT}`, () => {
    expect(new HTTPError('Gone', 410).statusCode).to.equal(410);
  });

  it(`should carry the message it was given ${TestTypes.UNIT}`, () => {
    expect(new HTTPError('Gone', 410).message).to.equal('Gone');
  });

  it(`should be named HTTPError ${TestTypes.UNIT}`, () => {
    expect(new HTTPError('Gone', 410).name).to.equal('HTTPError');
  });

  it(`should be a BaseError so fromCatch keeps it intact ${TestTypes.UNIT}`, () => {
    expect(new HTTPError('Gone', 410)).to.be.an.instanceOf(BaseError);
  });
});

describe('BadRequestError', () => {
  it(`should have status code 400 ${TestTypes.UNIT}`, () => {
    expect(new BadRequestError('Validation failed').statusCode).to.equal(400);
  });

  it(`should be named BadRequestError ${TestTypes.UNIT}`, () => {
    expect(new BadRequestError('Validation failed').name).to.equal('BadRequestError');
  });

  it(`should be an HTTPError ${TestTypes.UNIT}`, () => {
    expect(new BadRequestError('Validation failed')).to.be.an.instanceOf(HTTPError);
  });

  it(`should start with empty metadata ${TestTypes.UNIT}`, () => {
    expect(new BadRequestError('Validation failed').metadata).to.deep.equal({});
  });
});
