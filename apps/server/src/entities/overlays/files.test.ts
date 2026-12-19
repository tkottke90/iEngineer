import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { HTTPError } from '../../errors/http.js';
import { OverlayError, isOverlayError } from './files.js';

describe('OverlayError', () => {
  const statuses = [
    ['invalid', 400],
    ['not_found', 404],
    ['exists', 409],
    ['conflict', 409],
    ['in_use', 409],
    ['limit', 413],
    ['unavailable', 503],
  ] as const;

  for (const [code, status] of statuses) {
    it(`should answer ${status} when the code is ${code} ${TestTypes.UNIT}`, () => {
      expect(new OverlayError(code, 'x').statusCode).to.equal(status);
    });
  }

  it(`should be an HTTPError ${TestTypes.UNIT}`, () => {
    expect(new OverlayError('invalid', 'x')).to.be.instanceOf(HTTPError);
  });

  it(`should keep its name ${TestTypes.UNIT}`, () => {
    expect(new OverlayError('invalid', 'x').name).to.equal('OverlayError');
  });

  it(`should expose its message to clients ${TestTypes.UNIT}`, () => {
    expect(new OverlayError('unavailable', 'x').expose).to.equal(true);
  });

  it(`should carry its code in metadata ${TestTypes.UNIT}`, () => {
    expect(new OverlayError('conflict', 'x').metadata).to.deep.equal({ code: 'conflict' });
  });

  it(`should merge details into metadata ${TestTypes.UNIT}`, () => {
    const err = new OverlayError('limit', 'x', { saved: [{ path: 'a.css' }] });

    expect(err.metadata).to.deep.equal({ code: 'limit', saved: [{ path: 'a.css' }] });
  });
});

describe('isOverlayError', () => {
  it(`should match an OverlayError ${TestTypes.UNIT}`, () => {
    expect(isOverlayError(new OverlayError('invalid', 'x'))).to.equal(true);
  });

  it(`should match an error from another module instance by name and code ${TestTypes.UNIT}`, () => {
    const foreign = Object.assign(new Error('x'), { name: 'OverlayError', code: 'invalid' });

    expect(isOverlayError(foreign)).to.equal(true);
  });

  it(`should not match a plain Error ${TestTypes.UNIT}`, () => {
    expect(isOverlayError(new Error('x'))).to.equal(false);
  });

  it(`should not match an HTTPError ${TestTypes.UNIT}`, () => {
    expect(isOverlayError(new HTTPError('x', 400))).to.equal(false);
  });
});
