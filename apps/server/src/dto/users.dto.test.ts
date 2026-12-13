import { expect } from 'chai';
import type { User } from '../dao/users.dao.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { displayNameOf, toUserDTO, type UserClaims } from './users.dto.js';

const SUB = '9ba121ec99f300cbefcf995c8eca6bde59fcc8644ba36cda180189a963a2ef23';

const RECORD: User = {
  id: 7,
  sub: SUB,
  displayName: 'Name At Signup',
  iracing_id: '123456',
  createdAt: new Date('2026-11-01T10:00:00.000Z'),
  updatedAt: new Date('2026-11-02T10:00:00.000Z'),
};

const CLAIMS: UserClaims = {
  sub: SUB,
  name: 'Jane Racer',
  preferred_username: 'jracer',
  email: 'jane@example.com',
  email_verified: true,
  roles: ['admin'],
  groups: ['authentik Admins', 'iengineer-users'],
};

describe('displayNameOf', () => {
  it(`should return the name claim when it is present ${TestTypes.UNIT}`, () => {
    expect(displayNameOf(CLAIMS)).to.equal('Jane Racer');
  });

  it(`should return the preferred username when there is no name claim ${TestTypes.UNIT}`, () => {
    expect(displayNameOf({ ...CLAIMS, name: undefined })).to.equal('jracer');
  });

  it(`should return the preferred username when the name claim is empty ${TestTypes.UNIT}`, () => {
    expect(displayNameOf({ ...CLAIMS, name: '' })).to.equal('jracer');
  });

  it(`should return undefined when there is neither name claim ${TestTypes.UNIT}`, () => {
    expect(displayNameOf({ ...CLAIMS, name: undefined, preferred_username: undefined })).to.equal(
      undefined,
    );
  });

  it(`should return undefined when both name claims are empty ${TestTypes.UNIT}`, () => {
    expect(displayNameOf({ ...CLAIMS, name: '', preferred_username: '' })).to.equal(undefined);
  });
});

describe('toUserDTO', () => {
  it(`should combine the record and the claims into the full user ${TestTypes.UNIT}`, () => {
    expect(toUserDTO(RECORD, CLAIMS)).to.deep.equal({
      id: 7,
      sub: SUB,
      displayName: 'Jane Racer',
      username: 'jracer',
      email: 'jane@example.com',
      emailVerified: true,
      roles: ['admin'],
      groups: ['authentik Admins', 'iengineer-users'],
      iracingId: '123456',
      createdAt: new Date('2026-11-01T10:00:00.000Z'),
      updatedAt: new Date('2026-11-02T10:00:00.000Z'),
    });
  });

  it(`should take the display name from the claims over the stored one ${TestTypes.UNIT}`, () => {
    expect(toUserDTO(RECORD, CLAIMS).displayName).to.equal('Jane Racer');
  });

  it(`should fall back to the stored display name when the claims carry no name ${TestTypes.UNIT}`, () => {
    const claims = { ...CLAIMS, name: undefined, preferred_username: undefined };

    expect(toUserDTO(RECORD, claims).displayName).to.equal('Name At Signup');
  });

  it(`should set the username to null when there is no preferred username claim ${TestTypes.UNIT}`, () => {
    expect(toUserDTO(RECORD, { ...CLAIMS, preferred_username: undefined }).username).to.equal(null);
  });

  it(`should set the email to null when the email scope was not granted ${TestTypes.UNIT}`, () => {
    expect(toUserDTO(RECORD, { ...CLAIMS, email: undefined }).email).to.equal(null);
  });

  it(`should treat the email as unverified when the claim is missing ${TestTypes.UNIT}`, () => {
    expect(toUserDTO(RECORD, { ...CLAIMS, email_verified: undefined }).emailVerified).to.equal(
      false,
    );
  });

  it(`should return empty roles and groups when the claims have none ${TestTypes.UNIT}`, () => {
    const dto = toUserDTO(RECORD, { ...CLAIMS, roles: [], groups: [] });

    expect(dto.roles).to.deep.equal([]);
    expect(dto.groups).to.deep.equal([]);
  });

  it(`should return a null iRacing ID when the record has none ${TestTypes.UNIT}`, () => {
    expect(toUserDTO({ ...RECORD, iracing_id: null }, CLAIMS).iracingId).to.equal(null);
  });
});
