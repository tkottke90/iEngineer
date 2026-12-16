import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { publicIdOf } from './public-id.js';

describe('publicIdOf', () => {
  it(`should give the first 16 hex characters of the sub's SHA-256 ${TestTypes.UNIT}`, () => {
    // The same value the migration's SQL backfill gave this sub on PostgreSQL 16.
    expect(publicIdOf('7e1c2a90-aaaa-bbbb-cccc-000000000001')).to.equal('01e1a443044b9540');
  });

  it(`should hash a sub as UTF-8 ${TestTypes.UNIT}`, () => {
    expect(publicIdOf('ümlaut-sub')).to.equal('5bb97038bb77fbba');
  });

  it(`should give different subs different ids ${TestTypes.UNIT}`, () => {
    expect(publicIdOf('a')).to.not.equal(publicIdOf('b'));
  });
});
