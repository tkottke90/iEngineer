import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { grants } from '../../../test/helpers/grants.js';
import { accessOf } from './access.js';

const ANA = { id: 3, displayName: 'Ana' };
const BEN = { id: 4, displayName: 'Ben' };

describe('accessOf', () => {
  it(`should return owner when the caller owns the item ${TestTypes.UNIT}`, () => {
    expect(accessOf({ id: 3, groups: [] }, grants(ANA))).to.equal('owner');
  });

  it(`should return viewer when the item is shared with the caller ${TestTypes.UNIT}`, () => {
    expect(accessOf({ id: 4, groups: [] }, grants(ANA, { users: [BEN] }))).to.equal('viewer');
  });

  it(`should return viewer when the item is shared with one of the caller's groups ${TestTypes.UNIT}`, () => {
    expect(
      accessOf({ id: 4, groups: ['pit', 'crew'] }, grants(ANA, { groups: ['crew'] })),
    ).to.equal('viewer');
  });

  it(`should return null when the caller is in none of the shared groups ${TestTypes.UNIT}`, () => {
    expect(accessOf({ id: 4, groups: ['pit'] }, grants(ANA, { groups: ['crew'] }))).to.equal(null);
  });

  it(`should return null when the caller has no groups and is not shared with ${TestTypes.UNIT}`, () => {
    expect(accessOf({ id: 4, groups: [] }, grants(ANA, { groups: ['crew'] }))).to.equal(null);
  });

  it(`should return null for an unowned item ${TestTypes.UNIT}`, () => {
    expect(accessOf({ id: 3, groups: ['crew'] }, grants())).to.equal(null);
  });

  it(`should return owner for an owner who is also listed as a viewer ${TestTypes.UNIT}`, () => {
    expect(accessOf({ id: 3, groups: [] }, grants(ANA, { users: [ANA] }))).to.equal('owner');
  });
});
