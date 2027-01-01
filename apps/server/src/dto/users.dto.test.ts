import { DEFAULT_PREFERENCES } from '@iracing-engineer/types';
import { expect } from 'chai';
import type { User } from '../dao/users.dao.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  displayNameOf,
  iracingFieldsOf,
  shownNameOf,
  toUserDTO,
  UserClaimsSchema,
  type UserClaims,
} from './users.dto.js';

const SUB = '9ba121ec99f300cbefcf995c8eca6bde59fcc8644ba36cda180189a963a2ef23';

const RECORD: User = {
  id: 7,
  sub: SUB,
  displayName: 'Name At Signup',
  iracing_id: '123456',
  iracingName: null,
  discordId: null,
  discordName: null,
  iracingPendingId: null,
  iracingPendingName: null,
  iracingPendingReason: null,
  publicId: '0123456789abcdef',
  groups: [],
  chosenName: null,
  preferences: {},
  lastWebUse: null,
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
      publicId: '0123456789abcdef',
      displayName: 'Jane Racer',
      signInName: 'Jane Racer',
      username: 'jracer',
      email: 'jane@example.com',
      emailVerified: true,
      roles: ['admin'],
      groups: ['authentik Admins', 'iengineer-users'],
      iracingId: '123456',
      iracingName: null,
      discordId: null,
      discordName: null,
      iracingPending: null,
      preferences: DEFAULT_PREFERENCES,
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

  it(`should take the chosen name over the claims, keeping the sign-in name beside it ${TestTypes.UNIT}`, () => {
    const dto = toUserDTO({ ...RECORD, chosenName: 'Speedy J' }, CLAIMS);

    expect(dto.displayName).to.equal('Speedy J');
    expect(dto.signInName).to.equal('Jane Racer');
  });

  it(`should give the stored name as the sign-in name when the claims carry no name ${TestTypes.UNIT}`, () => {
    const claims = { ...CLAIMS, name: undefined, preferred_username: undefined };

    expect(toUserDTO(RECORD, claims).signInName).to.equal('Name At Signup');
  });

  it(`should resolve the stored preferences against the defaults ${TestTypes.UNIT}`, () => {
    const dto = toUserDTO(
      { ...RECORD, preferences: { streaming: { enabled: false, url: 7 } } },
      CLAIMS,
    );

    expect(dto.preferences).to.deep.equal({
      ...DEFAULT_PREFERENCES,
      streaming: { enabled: false, url: null },
    });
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

describe('iracingFieldsOf', () => {
  it(`should give the linked account and its name ${TestTypes.UNIT}`, () => {
    expect(
      iracingFieldsOf({ ...RECORD, iracing_id: '1000', iracingName: 'Jane Doe' }),
    ).to.deep.equal({
      iracingId: '1000',
      iracingName: 'Jane Doe',
      iracingPending: null,
    });
  });

  it(`should give a pending sighting with its name and reason ${TestTypes.UNIT}`, () => {
    const record = {
      ...RECORD,
      iracingPendingId: '2000',
      iracingPendingName: 'John Smith',
      iracingPendingReason: 'taken',
    };
    expect(iracingFieldsOf(record).iracingPending).to.deep.equal({
      id: '2000',
      name: 'John Smith',
      reason: 'taken',
    });
  });

  it(`should give a pending sighting without a name ${TestTypes.UNIT}`, () => {
    const record = { ...RECORD, iracingPendingId: '2000', iracingPendingReason: 'different' };
    expect(iracingFieldsOf(record).iracingPending).to.deep.equal({
      id: '2000',
      name: null,
      reason: 'different',
    });
  });

  it(`should give no pending sighting when the stored reason is unknown ${TestTypes.UNIT}`, () => {
    const record = { ...RECORD, iracingPendingId: '2000', iracingPendingReason: 'other' };
    expect(iracingFieldsOf(record).iracingPending).to.equal(null);
  });
});

// Contract: Authentik OIDC ID token and userinfo claims (openid, profile and email scopes).
describe('UserClaimsSchema', () => {
  const ID_TOKEN = {
    iss: 'https://auth.homelab.lan/application/o/iengineer/',
    sub: SUB,
    aud: 'iengineer',
    exp: 1797073200,
    iat: 1797069600,
    auth_time: 1797069590,
    acr: 'goauthentik.io/providers/oauth2/default',
    email: 'jane@example.com',
    email_verified: true,
    name: 'Jane Racer',
    given_name: 'Jane Racer',
    preferred_username: 'jracer',
    nickname: 'jracer',
    groups: ['authentik Admins', 'iengineer-users'],
    entitlements: [],
  };

  it(`should keep only the identity claims when given an ID token ${TestTypes.UNIT}`, () => {
    expect(UserClaimsSchema.parse(ID_TOKEN)).to.deep.equal({
      sub: SUB,
      email: 'jane@example.com',
      email_verified: true,
      name: 'Jane Racer',
      preferred_username: 'jracer',
      roles: [],
      groups: ['authentik Admins', 'iengineer-users'],
    });
  });

  it(`should accept a userinfo response, which carries no iss, aud or exp ${TestTypes.UNIT}`, () => {
    const userInfo = {
      sub: SUB,
      email: 'jane@example.com',
      email_verified: true,
      name: 'Jane Racer',
      groups: [],
    };

    expect(UserClaimsSchema.safeParse(userInfo).success).to.be.true;
  });

  it(`should default roles and groups to empty arrays when the claims omit them ${TestTypes.UNIT}`, () => {
    const claims = UserClaimsSchema.parse({ sub: SUB });

    expect(claims.roles).to.deep.equal([]);
    expect(claims.groups).to.deep.equal([]);
  });

  it(`should accept claims without the email and profile scopes ${TestTypes.UNIT}`, () => {
    expect(UserClaimsSchema.parse({ sub: SUB })).to.deep.equal({ sub: SUB, roles: [], groups: [] });
  });

  it(`should reject claims without a subject ${TestTypes.UNIT}`, () => {
    const { sub: _sub, ...withoutSub } = ID_TOKEN;

    expect(UserClaimsSchema.safeParse(withoutSub).success).to.be.false;
  });

  it(`should reject an email claim that is not an email address ${TestTypes.UNIT}`, () => {
    expect(UserClaimsSchema.safeParse({ ...ID_TOKEN, email: 'jane' }).success).to.be.false;
  });

  it(`should reject a groups claim that is not an array ${TestTypes.UNIT}`, () => {
    expect(UserClaimsSchema.safeParse({ ...ID_TOKEN, groups: 'iengineer-users' }).success).to.be
      .false;
  });

  it(`should reject an email_verified claim that is not a boolean ${TestTypes.UNIT}`, () => {
    expect(UserClaimsSchema.safeParse({ ...ID_TOKEN, email_verified: 'true' }).success).to.be.false;
  });
});

describe('shownNameOf', () => {
  it(`should give the chosen name ${TestTypes.UNIT}`, () => {
    expect(shownNameOf({ chosenName: 'Speedy J', displayName: 'Jane' })).to.equal('Speedy J');
  });

  it(`should give the stored name when none was chosen ${TestTypes.UNIT}`, () => {
    expect(shownNameOf({ chosenName: null, displayName: 'Jane' })).to.equal('Jane');
  });
});
