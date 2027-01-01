import { DEFAULT_PREFERENCES } from '@iracing-engineer/types';
import type { IncomingMessage } from 'node:http';
import { expect } from 'chai';
import type { Application, CookieOptions, NextFunction, Request, Response } from 'express';
import * as client from 'openid-client';
import passport from 'passport';
import { assert, match, restore, stub, useFakeTimers, type SinonStub } from 'sinon';
import { ZodError } from 'zod';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { User, UserDao } from '../dao/users.dao.js';
import {
  clearTokenCookies,
  COOKIE_STRATEGY_NAME,
  cookieOptionsFor,
  createCookieVerify,
  createOidcVerify,
  createRefreshMiddleware,
  createSessionRefresher,
  createSocketAuthenticator,
  endSessionFor,
  loadUser,
  OIDC_STRATEGY_NAME,
  oidc,
  readCookie,
  rejectionStatus,
  scopeFor,
  setupAuth,
  StatefulOidcStrategy,
  writeTokenCookies,
  type ActiveAuth,
} from './auth-strategies.js';

// Contract: openid-client@6.9.1 (Configuration, fetchUserInfo, refreshTokenGrant, tokenRevocation, the
// ResponseBodyError / WWWAuthenticateChallengeError / ClientError rejections) against an Authentik OIDC provider;
// passport-cookie@1.0.9 and passport@0.7.0 verify callbacks.

const ACCESS_COOKIE = 'iengineer_auth';
const REFRESH_COOKIE = 'iengineer_auth_refresh';
const ISSUER = 'https://auth.homelab.lan/application/o/iengineer/';
const SUB = '9ba121ec99f300cbefcf995c8eca6bde59fcc8644ba36cda180189a963a2ef23';
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const PROVIDER_METADATA = {
  issuer: ISSUER,
  authorization_endpoint: 'https://auth.homelab.lan/application/o/authorize/',
  token_endpoint: 'https://auth.homelab.lan/application/o/token/',
  userinfo_endpoint: 'https://auth.homelab.lan/application/o/userinfo/',
  revocation_endpoint: 'https://auth.homelab.lan/application/o/revoke/',
  end_session_endpoint: 'https://auth.homelab.lan/application/o/iengineer/end-session/',
  scopes_supported: ['openid', 'email', 'profile', 'offline_access'],
  code_challenge_methods_supported: ['plain', 'S256'],
};

/** A real Configuration built from provider metadata: no discovery request is made. */
function providerConfig(overrides: Partial<client.ServerMetadata> = {}) {
  return new client.Configuration(
    { ...PROVIDER_METADATA, ...overrides },
    'iengineer',
    'client-secret',
  );
}

const COOKIE_OPTIONS: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: true, path: '/' };

const TOKEN_RESPONSE: client.TokenEndpointResponse = {
  access_token: 'eyJhbGciOiJSUzI1NiJ9.access.new',
  token_type: 'bearer',
  expires_in: 300,
  refresh_token: 'rt-rotated-0002',
  id_token: 'eyJhbGciOiJSUzI1NiJ9.id.token',
  scope: 'openid profile email offline_access',
};

const ID_TOKEN_CLAIMS = {
  iss: ISSUER,
  sub: SUB,
  aud: 'iengineer',
  exp: 1797073200,
  iat: 1797069600,
  auth_time: 1797069590,
  email: 'jane@example.com',
  email_verified: true,
  name: 'Jane Racer',
  given_name: 'Jane Racer',
  preferred_username: 'jracer',
  nickname: 'jracer',
  groups: ['authentik Admins', 'iengineer-users'],
};

const USER_INFO: client.UserInfoResponse = {
  sub: SUB,
  email: 'jane@example.com',
  email_verified: true,
  name: 'Jane Racer',
  given_name: 'Jane Racer',
  preferred_username: 'jracer',
  nickname: 'jracer',
  groups: ['authentik Admins', 'iengineer-users'],
};

const USER_ROW: User = {
  id: 7,
  sub: SUB,
  displayName: 'Jane Racer',
  iracing_id: null,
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
  updatedAt: new Date('2026-11-01T10:00:00.000Z'),
};

/** What the provider's token endpoint returns for a refresh token it no longer accepts. */
function invalidGrant() {
  return new client.ResponseBodyError('server responded with an error in the response body', {
    cause: {
      error: 'invalid_grant',
      error_description: 'The refresh token is invalid or expired.',
    },
    response: new Response(null, { status: 400 }),
  });
}

/** What the userinfo endpoint returns for an access token it no longer accepts. */
function invalidToken() {
  return new client.WWWAuthenticateChallengeError(
    'server responded with a challenge in the WWW-Authenticate HTTP Header',
    {
      cause: [{ scheme: 'bearer', parameters: { error: 'invalid_token' } }],
      response: new Response(null, { status: 401 }),
    },
  );
}

/** What openid-client throws when the provider answers with an unexpected status, such as a 503 during an outage. */
function unexpectedStatus(status: number) {
  return new client.ClientError('unexpected HTTP response status code', {
    cause: new Response(null, { status }),
  });
}

const NETWORK_FAILURE = new TypeError('fetch failed');

function createResponse() {
  return { cookie: stub(), clearCookie: stub() };
}

function createRequest(cookies: Record<string, string>, res = createResponse()) {
  return { cookies, res } as unknown as Request;
}

function createLogger() {
  const logger = { error: stub(), warn: stub(), debug: stub(), createChildLogger: stub() };
  logger.createChildLogger.returns(logger);
  return logger as unknown as Application['logger'];
}

function createUsers() {
  return {
    findOrCreateBySub: stub().resolves(USER_ROW),
    setGroups: stub().callsFake(async (_id: number, groups: string[]) => ({ ...USER_ROW, groups })),
  };
}

function asUserDao(users: ReturnType<typeof createUsers>) {
  return users as unknown as UserDao;
}

/** A promise the test settles by hand, to hold a grant in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('auth-strategies', () => {
  afterEach(() => {
    restore();
  });

  describe('rejectionStatus', () => {
    it(`should return the status of a ResponseBodyError ${TestTypes.UNIT}`, () => {
      expect(rejectionStatus(invalidGrant())).to.equal(400);
    });

    it(`should return the status of a WWWAuthenticateChallengeError ${TestTypes.UNIT}`, () => {
      expect(rejectionStatus(invalidToken())).to.equal(401);
    });

    it(`should return the status of the response an error was caused by ${TestTypes.UNIT}`, () => {
      expect(rejectionStatus(unexpectedStatus(503))).to.equal(503);
    });

    it(`should return undefined when the request never reached the provider ${TestTypes.UNIT}`, () => {
      expect(rejectionStatus(NETWORK_FAILURE)).to.equal(undefined);
    });

    it(`should return undefined when the cause is not a response ${TestTypes.UNIT}`, () => {
      expect(rejectionStatus(new Error('boom', { cause: { status: 500 } }))).to.equal(undefined);
    });

    it(`should return undefined when the value is not an error ${TestTypes.UNIT}`, () => {
      expect(rejectionStatus('boom')).to.equal(undefined);
    });
  });

  describe('cookieOptionsFor', () => {
    it(`should mark the cookies secure when the callback is served over https ${TestTypes.UNIT}`, () => {
      expect(cookieOptionsFor('https://iengineer.homelab.lan/api/v1/auth/code')).to.deep.equal({
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/',
      });
    });

    it(`should not mark the cookies secure when the callback is served over http ${TestTypes.UNIT}`, () => {
      expect(cookieOptionsFor('http://localhost:3000/api/v1/auth/code').secure).to.be.false;
    });

    it(`should throw when the callback is not a url ${TestTypes.UNIT}`, () => {
      expect(() => cookieOptionsFor('/api/v1/auth/code')).to.throw(TypeError);
    });
  });

  describe('scopeFor', () => {
    it(`should request offline_access when the provider supports it ${TestTypes.UNIT}`, () => {
      expect(scopeFor(providerConfig())).to.equal('openid profile email offline_access');
    });

    it(`should leave out offline_access when the provider does not list it ${TestTypes.UNIT}`, () => {
      expect(
        scopeFor(providerConfig({ scopes_supported: ['openid', 'email', 'profile'] })),
      ).to.equal('openid profile email');
    });

    it(`should leave out offline_access when the provider lists no scopes ${TestTypes.UNIT}`, () => {
      expect(scopeFor(providerConfig({ scopes_supported: undefined }))).to.equal(
        'openid profile email',
      );
    });
  });

  describe('writeTokenCookies', () => {
    it(`should expire the access token cookie 30 seconds before the token ${TestTypes.UNIT}`, () => {
      const res = createResponse();

      writeTokenCookies(res as unknown as Response, TOKEN_RESPONSE, COOKIE_OPTIONS);

      assert.calledWithExactly(res.cookie, ACCESS_COOKIE, TOKEN_RESPONSE.access_token, {
        ...COOKIE_OPTIONS,
        maxAge: 270_000,
      });
    });

    it(`should take half the lifetime as the margin when the token lives under a minute ${TestTypes.UNIT}`, () => {
      const res = createResponse();

      writeTokenCookies(
        res as unknown as Response,
        { ...TOKEN_RESPONSE, expires_in: 40 },
        COOKIE_OPTIONS,
      );

      assert.calledWithExactly(res.cookie, ACCESS_COOKIE, TOKEN_RESPONSE.access_token, {
        ...COOKIE_OPTIONS,
        maxAge: 20_000,
      });
    });

    it(`should write a browser-session access cookie when the lifetime is unknown ${TestTypes.UNIT}`, () => {
      const res = createResponse();

      writeTokenCookies(
        res as unknown as Response,
        { ...TOKEN_RESPONSE, expires_in: undefined },
        COOKIE_OPTIONS,
      );

      assert.calledWithExactly(
        res.cookie,
        ACCESS_COOKIE,
        TOKEN_RESPONSE.access_token,
        COOKIE_OPTIONS,
      );
    });

    it(`should keep the refresh token cookie for 30 days ${TestTypes.UNIT}`, () => {
      const res = createResponse();

      writeTokenCookies(res as unknown as Response, TOKEN_RESPONSE, COOKIE_OPTIONS);

      assert.calledWithExactly(res.cookie, REFRESH_COOKIE, 'rt-rotated-0002', {
        ...COOKIE_OPTIONS,
        maxAge: THIRTY_DAYS_MS,
      });
    });

    it(`should leave the refresh token cookie alone when the response carries no refresh token ${TestTypes.UNIT}`, () => {
      const res = createResponse();

      writeTokenCookies(
        res as unknown as Response,
        { ...TOKEN_RESPONSE, refresh_token: undefined },
        COOKIE_OPTIONS,
      );

      assert.calledOnce(res.cookie);
      assert.calledWith(res.cookie, ACCESS_COOKIE);
    });
  });

  describe('clearTokenCookies', () => {
    it(`should clear both token cookies with the options they were written with ${TestTypes.UNIT}`, () => {
      const res = createResponse();

      clearTokenCookies(res as unknown as Response, COOKIE_OPTIONS);

      assert.calledTwice(res.clearCookie);
      assert.calledWithExactly(res.clearCookie, ACCESS_COOKIE, COOKIE_OPTIONS);
      assert.calledWithExactly(res.clearCookie, REFRESH_COOKIE, COOKIE_OPTIONS);
    });
  });

  // Authentik returns an empty `state=` on the callback when none was sent, which openid-client rejects.
  describe('StatefulOidcStrategy#authorizationRequestParams', () => {
    function createStrategy() {
      return new StatefulOidcStrategy(
        {
          name: OIDC_STRATEGY_NAME,
          config: providerConfig(),
          callbackURL: 'https://iengineer.homelab.lan/api/v1/auth/code',
        },
        stub(),
      );
    }

    it(`should send a state even though the provider supports PKCE ${TestTypes.UNIT}`, () => {
      const params = new URLSearchParams(
        createStrategy().authorizationRequestParams({} as Request, {}),
      );

      expect(params.get('state')).to.be.a('string').and.not.be.empty;
    });

    it(`should send a different state on each login ${TestTypes.UNIT}`, () => {
      const strategy = createStrategy();

      const first = new URLSearchParams(strategy.authorizationRequestParams({} as Request, {}));
      const second = new URLSearchParams(strategy.authorizationRequestParams({} as Request, {}));

      expect(first.get('state')).to.not.equal(second.get('state'));
    });

    it(`should keep the parameters the base strategy adds ${TestTypes.UNIT}`, () => {
      const params = new URLSearchParams(
        createStrategy().authorizationRequestParams({} as Request, {
          scope: 'openid profile',
          prompt: 'login',
        }),
      );

      expect(params.get('scope')).to.equal('openid profile');
      expect(params.get('prompt')).to.equal('login');
    });
  });

  describe('loadUser', () => {
    it(`should find or create the user by subject with the name claim as the display name ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();

      await loadUser(asUserDao(users), USER_INFO);

      assert.calledOnceWithExactly(users.findOrCreateBySub, SUB, 'Jane Racer');
    });

    it(`should use the preferred username as the display name when there is no name claim ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();

      await loadUser(asUserDao(users), { ...USER_INFO, name: undefined });

      assert.calledOnceWithExactly(users.findOrCreateBySub, SUB, 'jracer');
    });

    it(`should use an empty display name when the claims carry no name ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();

      await loadUser(asUserDao(users), { sub: SUB });

      assert.calledOnceWithExactly(users.findOrCreateBySub, SUB, '');
    });

    it(`should store the groups snapshot when the claims' groups differ from it ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();

      await loadUser(asUserDao(users), USER_INFO);

      assert.calledOnceWithExactly(users.setGroups, 7, ['authentik Admins', 'iengineer-users']);
    });

    it(`should not write the groups when the snapshot already holds them, in any order ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();
      users.findOrCreateBySub.resolves({
        ...USER_ROW,
        groups: ['iengineer-users', 'authentik Admins'],
      });

      await loadUser(asUserDao(users), USER_INFO);

      assert.notCalled(users.setGroups);
    });

    it(`should clear the snapshot when the claims carry no groups ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();
      users.findOrCreateBySub.resolves({ ...USER_ROW, groups: ['crew'] });

      await loadUser(asUserDao(users), { sub: SUB });

      assert.calledOnceWithExactly(users.setGroups, 7, []);
    });

    it(`should return the user with its public id ${TestTypes.EXTERNAL}`, async () => {
      const user = await loadUser(asUserDao(createUsers()), USER_INFO);

      expect(user.publicId).to.equal('0123456789abcdef');
    });

    it(`should return the user for the stored record ${TestTypes.EXTERNAL}`, async () => {
      const user = await loadUser(asUserDao(createUsers()), USER_INFO);

      expect(user).to.include({ id: 7, sub: SUB });
    });

    it(`should reject with a ZodError without touching the database when the claims have no subject ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();

      const result = await loadUser(asUserDao(users), { email: 'jane@example.com' }).catch(
        (err) => err,
      );

      expect(result).to.be.an.instanceOf(ZodError);
      assert.notCalled(users.findOrCreateBySub);
    });

    it(`should reject with the database error when the lookup fails ${TestTypes.EXTERNAL}`, async () => {
      const users = createUsers();
      const failure = new Error('Connection terminated unexpectedly');
      users.findOrCreateBySub.rejects(failure);

      const result = await loadUser(asUserDao(users), USER_INFO).catch((err) => err);

      expect(result).to.equal(failure);
    });
  });

  describe('createSessionRefresher', () => {
    let refreshTokenGrant: SinonStub;
    const oidcConfig = providerConfig();

    beforeEach(() => {
      refreshTokenGrant = stub(oidc, 'refreshTokenGrant');
    });

    it(`should resolve false without asking the provider when there is no refresh token cookie ${TestTypes.EXTERNAL}`, async () => {
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      expect(await refresh(createRequest({}))).to.be.false;
      assert.notCalled(refreshTokenGrant);
    });

    it(`should send the refresh token cookie to the provider ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));

      assert.calledOnceWithExactly(refreshTokenGrant, oidcConfig, 'rt-current-0001');
    });

    it(`should resolve the new access token when the provider accepts the refresh token ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      expect(await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }))).to.equal(
        TOKEN_RESPONSE.access_token,
      );
    });

    it(`should write the new tokens to the cookies when the provider accepts the refresh token ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const res = createResponse();
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }, res));

      assert.calledWith(res.cookie, ACCESS_COOKIE, TOKEN_RESPONSE.access_token);
      assert.calledWith(res.cookie, REFRESH_COOKIE, 'rt-rotated-0002');
    });

    it(`should put the new access token on the request for the strategies that run next ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const req = createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' });
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(req);

      expect(req.cookies[ACCESS_COOKIE]).to.equal(TOKEN_RESPONSE.access_token);
    });

    it(`should make one grant when requests with the same refresh token arrive together ${TestTypes.EXTERNAL}`, async () => {
      const grant = deferred<client.TokenEndpointResponse>();
      refreshTokenGrant.returns(grant.promise);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      const first = refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));
      const second = refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));
      grant.resolve(TOKEN_RESPONSE);

      expect(await Promise.all([first, second])).to.deep.equal([
        TOKEN_RESPONSE.access_token,
        TOKEN_RESPONSE.access_token,
      ]);
      assert.calledOnce(refreshTokenGrant);
    });

    it(`should write the new cookies on every response that shared a grant ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const firstRes = createResponse();
      const secondRes = createResponse();
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await Promise.all([
        refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }, firstRes)),
        refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }, secondRes)),
      ]);

      assert.calledWith(firstRes.cookie, REFRESH_COOKIE, 'rt-rotated-0002');
      assert.calledWith(secondRes.cookie, REFRESH_COOKIE, 'rt-rotated-0002');
    });

    it(`should reuse a finished grant for a request that still carries the old refresh token ${TestTypes.EXTERNAL}`, async () => {
      const clock = useFakeTimers({ toFake: ['setTimeout'] });
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));
      clock.tick(29_999);
      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));

      assert.calledOnce(refreshTokenGrant);
    });

    it(`should ask the provider again once the 30 second reuse window has passed ${TestTypes.EXTERNAL}`, async () => {
      const clock = useFakeTimers({ toFake: ['setTimeout'] });
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));
      clock.tick(30_000);
      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));

      assert.calledTwice(refreshTokenGrant);
    });

    it(`should make a separate grant for a different refresh token ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.resolves(TOKEN_RESPONSE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));
      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-other-browser-0009' }));

      assert.calledTwice(refreshTokenGrant);
      assert.calledWith(refreshTokenGrant.secondCall, oidcConfig, 'rt-other-browser-0009');
    });

    it(`should resolve false when the provider rejects the refresh token as invalid_grant ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.rejects(invalidGrant());
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      expect(await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-revoked-0001' }))).to.be.false;
    });

    it(`should clear the token cookies when the provider rejects the refresh token ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.rejects(invalidGrant());
      const res = createResponse();
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-revoked-0001' }, res));

      assert.calledWithExactly(res.clearCookie, ACCESS_COOKIE, COOKIE_OPTIONS);
      assert.calledWithExactly(res.clearCookie, REFRESH_COOKIE, COOKIE_OPTIONS);
      assert.notCalled(res.cookie);
    });

    it(`should resolve false when the token endpoint answers 401 ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.rejects(unexpectedStatus(401));
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      expect(await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }))).to.be.false;
    });

    it(`should not ask the provider again within the reuse window for a refresh token it rejected ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.rejects(invalidGrant());
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-revoked-0001' }));
      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-revoked-0001' }));

      assert.calledOnce(refreshTokenGrant);
    });

    it(`should reject with the error when the provider is down ${TestTypes.EXTERNAL}`, async () => {
      const outage = unexpectedStatus(503);
      refreshTokenGrant.rejects(outage);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      const result = await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' })).catch(
        (err) => err,
      );

      expect(result).to.equal(outage);
    });

    it(`should keep the token cookies when the provider is down ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.rejects(unexpectedStatus(503));
      const res = createResponse();
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }, res)).catch(
        () => undefined,
      );

      assert.notCalled(res.clearCookie);
    });

    it(`should reject with the error when the provider cannot be reached ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.rejects(NETWORK_FAILURE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      const result = await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' })).catch(
        (err) => err,
      );

      expect(result).to.equal(NETWORK_FAILURE);
    });

    it(`should ask the provider again on the next request after a failed grant ${TestTypes.EXTERNAL}`, async () => {
      refreshTokenGrant.onFirstCall().rejects(unexpectedStatus(503));
      refreshTokenGrant.onSecondCall().resolves(TOKEN_RESPONSE);
      const refresh = createSessionRefresher(oidcConfig, COOKIE_OPTIONS);

      await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' })).catch(() => undefined);
      const result = await refresh(createRequest({ [REFRESH_COOKIE]: 'rt-current-0001' }));

      expect(result).to.equal(TOKEN_RESPONSE.access_token);
    });
  });

  describe('createRefreshMiddleware', () => {
    let refreshSession: SinonStub;
    let next: SinonStub;

    function run(cookies: Record<string, string>) {
      const req = createRequest(cookies);
      const middleware = createRefreshMiddleware(refreshSession, createLogger());

      return {
        req,
        done: middleware(req, {} as Response, next as NextFunction) as unknown as Promise<void>,
      };
    }

    beforeEach(() => {
      refreshSession = stub().resolves(TOKEN_RESPONSE.access_token);
      next = stub();
    });

    it(`should pass through without refreshing when the access token cookie is present ${TestTypes.ORCHESTRATION}`, async () => {
      await run({ [ACCESS_COOKIE]: 'access', [REFRESH_COOKIE]: 'rt-current-0001' }).done;

      assert.notCalled(refreshSession);
      assert.calledOnceWithExactly(next);
    });

    it(`should pass through without refreshing when there is no refresh token cookie ${TestTypes.ORCHESTRATION}`, async () => {
      await run({}).done;

      assert.notCalled(refreshSession);
      assert.calledOnceWithExactly(next);
    });

    it(`should refresh the session when only the refresh token cookie is present ${TestTypes.ORCHESTRATION}`, async () => {
      const { req, done } = run({ [REFRESH_COOKIE]: 'rt-current-0001' });
      await done;

      assert.calledOnceWithExactly(refreshSession, req);
    });

    it(`should continue once the session is refreshed ${TestTypes.ORCHESTRATION}`, async () => {
      await run({ [REFRESH_COOKIE]: 'rt-current-0001' }).done;

      assert.calledOnceWithExactly(next);
      assert.callOrder(refreshSession, next);
    });

    it(`should continue unauthenticated when the session could not be refreshed ${TestTypes.ORCHESTRATION}`, async () => {
      refreshSession.resolves(false);

      await run({ [REFRESH_COOKIE]: 'rt-revoked-0001' }).done;

      assert.calledOnceWithExactly(next);
    });

    it(`should pass the error on when the refresh fails ${TestTypes.ORCHESTRATION}`, async () => {
      const outage = unexpectedStatus(503);
      refreshSession.rejects(outage);

      await run({ [REFRESH_COOKIE]: 'rt-current-0001' }).done;

      assert.calledOnceWithExactly(next, outage);
    });
  });

  describe('createOidcVerify', () => {
    let users: ReturnType<typeof createUsers>;
    let verified: SinonStub;

    function tokensWith(
      claims: object | undefined,
      response: Partial<client.TokenEndpointResponse> = {},
    ) {
      return { ...TOKEN_RESPONSE, ...response, claims: () => claims } as unknown as Parameters<
        ReturnType<typeof createOidcVerify>
      >[1];
    }

    async function login(
      tokens: ReturnType<typeof tokensWith>,
      res = createResponse(),
      onSignIn: SinonStub = stub().resolves(),
    ) {
      const verify = createOidcVerify(COOKIE_OPTIONS, asUserDao(users), createLogger(), onSignIn);
      await verify(createRequest({}, res), tokens, verified);
      return res;
    }

    it(`should run the sign-in hook with the loaded user ${TestTypes.ORCHESTRATION}`, async () => {
      const onSignIn = stub().resolves();

      await login(tokensWith(ID_TOKEN_CLAIMS), createResponse(), onSignIn);

      assert.calledOnceWithExactly(onSignIn, match({ id: 7, sub: SUB }));
    });

    it(`should still sign in when the sign-in hook fails ${TestTypes.ORCHESTRATION}`, async () => {
      await login(
        tokensWith(ID_TOKEN_CLAIMS),
        createResponse(),
        stub().rejects(new Error('db down')),
      );

      assert.calledOnceWithExactly(verified, null, match({ id: 7, sub: SUB }));
    });

    it(`should run the sign-in hook before verifying ${TestTypes.ORCHESTRATION}`, async () => {
      const onSignIn = stub().resolves();

      await login(tokensWith(ID_TOKEN_CLAIMS), createResponse(), onSignIn);

      assert.callOrder(onSignIn, verified);
    });

    beforeEach(() => {
      users = createUsers();
      verified = stub();
    });

    it(`should find or create the user from the ID token claims ${TestTypes.EXTERNAL}`, async () => {
      await login(tokensWith(ID_TOKEN_CLAIMS));

      assert.calledOnceWithExactly(users.findOrCreateBySub, SUB, 'Jane Racer');
    });

    it(`should verify the login with the loaded user ${TestTypes.EXTERNAL}`, async () => {
      await login(tokensWith(ID_TOKEN_CLAIMS));

      assert.calledOnceWithExactly(verified, null, match({ id: 7, sub: SUB }));
    });

    it(`should write the token cookies when the login succeeds ${TestTypes.EXTERNAL}`, async () => {
      const res = await login(tokensWith(ID_TOKEN_CLAIMS));

      assert.calledWith(res.cookie, ACCESS_COOKIE, TOKEN_RESPONSE.access_token);
      assert.calledWith(res.cookie, REFRESH_COOKIE, 'rt-rotated-0002');
    });

    it(`should still log in with only an access token cookie when the provider issued no refresh token ${TestTypes.EXTERNAL}`, async () => {
      const res = await login(tokensWith(ID_TOKEN_CLAIMS, { refresh_token: undefined }));

      assert.calledOnceWithExactly(verified, null, match({ id: 7 }));
      assert.calledOnce(res.cookie);
      assert.calledWith(res.cookie, ACCESS_COOKIE);
    });

    it(`should fail the login without touching the database when the token response has no ID token ${TestTypes.EXTERNAL}`, async () => {
      const res = await login(tokensWith(undefined));

      assert.calledOnceWithExactly(
        verified,
        match
          .instanceOf(Error)
          .and(match.has('message', 'Token response did not include an ID token')),
      );
      assert.notCalled(users.findOrCreateBySub);
      assert.notCalled(res.cookie);
    });

    it(`should fail the login with the database error and write no cookies when the user cannot be loaded ${TestTypes.EXTERNAL}`, async () => {
      const failure = new Error('Connection terminated unexpectedly');
      users.findOrCreateBySub.rejects(failure);

      const res = await login(tokensWith(ID_TOKEN_CLAIMS));

      assert.calledOnceWithExactly(verified, failure);
      assert.notCalled(res.cookie);
    });

    it(`should fail the login with a wrapped Error when the database rejects with a non-Error ${TestTypes.EXTERNAL}`, async () => {
      // sinon's rejects('...') would build an Error named after the string.
      users.findOrCreateBySub.callsFake(() => Promise.reject('pool exhausted'));

      await login(tokensWith(ID_TOKEN_CLAIMS));

      assert.calledOnceWithExactly(
        verified,
        match.instanceOf(Error).and(match.has('message', 'Failed to load the user')),
      );
    });

    it(`should fail the login and write no cookies when the claims are invalid ${TestTypes.EXTERNAL}`, async () => {
      const res = await login(tokensWith({ ...ID_TOKEN_CLAIMS, email: 'not-an-email' }));

      assert.calledOnceWithExactly(verified, match.instanceOf(ZodError));
      assert.notCalled(res.cookie);
    });
  });

  describe('createCookieVerify', () => {
    const oidcConfig = providerConfig();
    let fetchUserInfo: SinonStub;
    let refreshSession: SinonStub;
    let users: ReturnType<typeof createUsers>;
    let done: SinonStub;
    let onUser: SinonStub;

    async function authenticate(res = createResponse()) {
      const req = createRequest({ [ACCESS_COOKIE]: 'eyJhbGciOiJSUzI1NiJ9.access.current' }, res);
      const verify = createCookieVerify(
        oidcConfig,
        COOKIE_OPTIONS,
        refreshSession,
        asUserDao(users),
        createLogger(),
        onUser,
      );
      await verify(req, 'eyJhbGciOiJSUzI1NiJ9.access.current', done);
      return { req, res };
    }

    beforeEach(() => {
      fetchUserInfo = stub(oidc, 'fetchUserInfo').resolves(
        USER_INFO as Awaited<ReturnType<typeof oidc.fetchUserInfo>>,
      );
      refreshSession = stub().resolves(TOKEN_RESPONSE.access_token);
      users = createUsers();
      done = stub();
      onUser = stub();
    });

    it(`should pass the loaded user on, for the overlay URL checks ${TestTypes.ORCHESTRATION}`, async () => {
      await authenticate();

      assert.calledOnceWithExactly(
        onUser,
        match({ id: 7, publicId: '0123456789abcdef', groups: USER_INFO.groups }),
      );
    });

    it(`should pass on no user when the session has ended ${TestTypes.ORCHESTRATION}`, async () => {
      fetchUserInfo.rejects(invalidToken());
      refreshSession.resolves(false);

      await authenticate();

      assert.notCalled(onUser);
    });

    it(`should ask the provider who the access token belongs to ${TestTypes.EXTERNAL}`, async () => {
      await authenticate();

      assert.calledOnceWithExactly(
        fetchUserInfo,
        oidcConfig,
        'eyJhbGciOiJSUzI1NiJ9.access.current',
        client.skipSubjectCheck,
      );
    });

    it(`should find or create the user from the userinfo claims ${TestTypes.EXTERNAL}`, async () => {
      await authenticate();

      assert.calledOnceWithExactly(users.findOrCreateBySub, SUB, 'Jane Racer');
    });

    it(`should authenticate the request as the loaded user ${TestTypes.EXTERNAL}`, async () => {
      await authenticate();

      assert.calledOnceWithExactly(done, null, match({ id: 7, sub: SUB }));
    });

    it(`should not refresh when the provider accepts the access token ${TestTypes.EXTERNAL}`, async () => {
      await authenticate();

      assert.notCalled(refreshSession);
    });

    it(`should refresh the session when the provider rejects the access token with 401 ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.onFirstCall().rejects(invalidToken());

      const { req } = await authenticate();

      assert.calledOnceWithExactly(refreshSession, req);
    });

    it(`should ask the provider again with the refreshed access token after a 401 ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.onFirstCall().rejects(invalidToken());

      await authenticate();

      assert.calledTwice(fetchUserInfo);
      assert.calledWithExactly(
        fetchUserInfo.secondCall,
        oidcConfig,
        TOKEN_RESPONSE.access_token,
        client.skipSubjectCheck,
      );
    });

    it(`should authenticate the request when the refreshed access token is accepted ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.onFirstCall().rejects(invalidToken());

      await authenticate();

      assert.calledOnceWithExactly(done, null, match({ id: 7 }));
    });

    it(`should reject the request without an error when the session cannot be refreshed ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.onFirstCall().rejects(invalidToken());
      refreshSession.resolves(false);

      await authenticate();

      assert.calledOnceWithExactly(done, null, false);
      assert.notCalled(users.findOrCreateBySub);
    });

    it(`should clear the token cookies when the session cannot be refreshed ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.onFirstCall().rejects(invalidToken());
      refreshSession.resolves(false);

      const { res } = await authenticate();

      assert.calledWithExactly(res.clearCookie, ACCESS_COOKIE, COOKIE_OPTIONS);
      assert.calledWithExactly(res.clearCookie, REFRESH_COOKIE, COOKIE_OPTIONS);
    });

    const nonAuthFailures: Array<[string, () => Error]> = [
      ['the provider is down (503)', () => unexpectedStatus(503)],
      ['the provider forbids the request (403)', () => unexpectedStatus(403)],
      ['the provider cannot be reached', () => NETWORK_FAILURE],
    ];

    nonAuthFailures.forEach(([label, failure]) => {
      it(`should fail with the error and not refresh when ${label} ${TestTypes.EXTERNAL}`, async () => {
        const error = failure();
        fetchUserInfo.rejects(error);

        await authenticate();

        assert.calledOnceWithExactly(done, error);
        assert.notCalled(refreshSession);
      });
    });

    it(`should fail with the error when the refresh fails ${TestTypes.EXTERNAL}`, async () => {
      const outage = unexpectedStatus(503);
      fetchUserInfo.onFirstCall().rejects(invalidToken());
      refreshSession.rejects(outage);

      await authenticate();

      assert.calledOnceWithExactly(done, outage);
    });

    it(`should fail with the error when the refreshed access token is also rejected ${TestTypes.EXTERNAL}`, async () => {
      const secondRejection = invalidToken();
      fetchUserInfo.onFirstCall().rejects(invalidToken());
      fetchUserInfo.onSecondCall().rejects(secondRejection);

      await authenticate();

      assert.calledOnceWithExactly(done, secondRejection);
      assert.calledOnce(refreshSession);
    });

    it(`should fail with the error when the user cannot be loaded ${TestTypes.EXTERNAL}`, async () => {
      const failure = new Error('Connection terminated unexpectedly');
      users.findOrCreateBySub.rejects(failure);

      await authenticate();

      assert.calledOnceWithExactly(done, failure);
    });
  });

  describe('endSessionFor', () => {
    let tokenRevocation: SinonStub;

    function activeAuth(overrides: Partial<client.ServerMetadata> = {}): ActiveAuth {
      return {
        oidcConfig: providerConfig(overrides),
        cookieOptions: COOKIE_OPTIONS,
        postLogoutRedirectUrl: 'https://iengineer.homelab.lan/',
        logger: createLogger(),
      };
    }

    function logout(
      auth: ActiveAuth | undefined,
      cookies: Record<string, string>,
      res = createResponse(),
    ) {
      return endSessionFor(auth, createRequest(cookies, res), res as unknown as Response);
    }

    beforeEach(() => {
      tokenRevocation = stub(oidc, 'tokenRevocation').resolves(undefined);
    });

    it(`should send the browser home when authentication is not configured ${TestTypes.EXTERNAL}`, async () => {
      expect(await logout(undefined, { [REFRESH_COOKIE]: 'rt-current-0001' })).to.equal('/');
      assert.notCalled(tokenRevocation);
    });

    it(`should clear the token cookies ${TestTypes.EXTERNAL}`, async () => {
      const res = createResponse();

      await logout(activeAuth(), { [REFRESH_COOKIE]: 'rt-current-0001' }, res);

      assert.calledWithExactly(res.clearCookie, ACCESS_COOKIE, COOKIE_OPTIONS);
      assert.calledWithExactly(res.clearCookie, REFRESH_COOKIE, COOKIE_OPTIONS);
    });

    it(`should revoke the refresh token at the provider ${TestTypes.EXTERNAL}`, async () => {
      const auth = activeAuth();

      await logout(auth, { [REFRESH_COOKIE]: 'rt-current-0001' });

      assert.calledOnceWithExactly(tokenRevocation, auth.oidcConfig, 'rt-current-0001', {
        token_type_hint: 'refresh_token',
      });
    });

    it(`should not revoke anything when there is no refresh token cookie ${TestTypes.EXTERNAL}`, async () => {
      await logout(activeAuth(), {});

      assert.notCalled(tokenRevocation);
    });

    it(`should not revoke anything when the provider has no revocation endpoint ${TestTypes.EXTERNAL}`, async () => {
      await logout(activeAuth({ revocation_endpoint: undefined }), {
        [REFRESH_COOKIE]: 'rt-current-0001',
      });

      assert.notCalled(tokenRevocation);
    });

    it(`should still log out when the revocation fails ${TestTypes.EXTERNAL}`, async () => {
      tokenRevocation.rejects(unexpectedStatus(503));

      expect(await logout(activeAuth(), { [REFRESH_COOKIE]: 'rt-current-0001' })).to.equal(
        'https://auth.homelab.lan/application/o/iengineer/end-session/?post_logout_redirect_uri=https%3A%2F%2Fiengineer.homelab.lan%2F&client_id=iengineer',
      );
    });

    it(`should send the browser to the provider's end-session endpoint when it has one ${TestTypes.EXTERNAL}`, async () => {
      expect(await logout(activeAuth(), {})).to.equal(
        'https://auth.homelab.lan/application/o/iengineer/end-session/?post_logout_redirect_uri=https%3A%2F%2Fiengineer.homelab.lan%2F&client_id=iengineer',
      );
    });

    it(`should send the browser to the post-logout page when the provider has no end-session endpoint ${TestTypes.EXTERNAL}`, async () => {
      expect(await logout(activeAuth({ end_session_endpoint: undefined }), {})).to.equal(
        'https://iengineer.homelab.lan/',
      );
    });
  });

  describe('setupAuth', () => {
    const AUTH_CONFIG = {
      open_id_config: ISSUER,
      client: 'iengineer',
      secret: 'client-secret',
      callbackUrl: 'https://iengineer.homelab.lan/api/v1/auth/code',
    };
    const INITIALIZE_MIDDLEWARE = stub();
    let discovery: SinonStub;
    let passportUse: SinonStub;
    let appUse: SinonStub;

    function createApp(authConfig: object) {
      return {
        config: { getSection: stub().withArgs('auth').returns(authConfig) },
        logger: createLogger(),
        use: appUse,
        dao: { users: asUserDao(createUsers()) },
      } as unknown as Application;
    }

    beforeEach(() => {
      discovery = stub(oidc, 'discovery').resolves(providerConfig());
      passportUse = stub(passport, 'use');
      stub(passport, 'initialize').returns(INITIALIZE_MIDDLEWARE);
      appUse = stub();
    });

    it(`should set nothing up when no OIDC provider is configured ${TestTypes.ORCHESTRATION}`, async () => {
      await setupAuth(createApp({ ...AUTH_CONFIG, open_id_config: undefined }));

      assert.notCalled(discovery);
      assert.notCalled(appUse);
      assert.notCalled(passportUse);
    });

    it(`should reject without contacting the provider when the client id is missing ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await setupAuth(createApp({ ...AUTH_CONFIG, client: '' })).catch((err) => err);

      expect(result)
        .to.be.an.instanceOf(Error)
        .with.property(
          'message',
          'Authentication misconfigured - [auth.client] is required when [auth.open_id_config] is set',
        );
      assert.notCalled(discovery);
    });

    it(`should discover the provider from the configured url with the client credentials ${TestTypes.ORCHESTRATION}`, async () => {
      await setupAuth(createApp(AUTH_CONFIG));

      assert.calledOnceWithExactly(
        discovery,
        match.instanceOf(URL),
        'iengineer',
        'client-secret',
        undefined,
        {},
      );
      expect(discovery.firstCall.args[0].href).to.equal(ISSUER);
    });

    it(`should allow insecure requests when the provider is served over http ${TestTypes.ORCHESTRATION}`, async () => {
      await setupAuth(
        createApp({
          ...AUTH_CONFIG,
          open_id_config: 'http://authentik.lan:9000/application/o/iengineer/',
        }),
      );

      expect(discovery.firstCall.args[4]).to.deep.equal({
        execute: [client.allowInsecureRequests],
      });
    });

    it(`should reject and register no strategies when discovery fails ${TestTypes.ORCHESTRATION}`, async () => {
      discovery.rejects(NETWORK_FAILURE);

      const result = await setupAuth(createApp(AUTH_CONFIG)).catch((err) => err);

      expect(result).to.equal(NETWORK_FAILURE);
      assert.notCalled(passportUse);
      assert.notCalled(appUse);
    });

    it(`should register the OIDC strategy under its fixed name ${TestTypes.ORCHESTRATION}`, async () => {
      await setupAuth(createApp(AUTH_CONFIG));

      assert.calledWith(
        passportUse,
        match.instanceOf(StatefulOidcStrategy).and(match.has('name', OIDC_STRATEGY_NAME)),
      );
    });

    it(`should register the cookie strategy under its fixed name ${TestTypes.ORCHESTRATION}`, async () => {
      await setupAuth(createApp(AUTH_CONFIG));

      assert.calledWith(passportUse, COOKIE_STRATEGY_NAME, match.object);
    });

    it(`should mount passport on the app ${TestTypes.ORCHESTRATION}`, async () => {
      await setupAuth(createApp(AUTH_CONFIG));

      assert.calledWith(appUse, INITIALIZE_MIDDLEWARE);
    });
  });

  describe('readCookie', () => {
    it(`should return the value when the header holds only that cookie ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth=at-123', 'iengineer_auth')).to.equal('at-123');
    });

    it(`should return the named cookie when the header holds several ${TestTypes.UNIT}`, () => {
      expect(readCookie('theme=dark; iengineer_auth=at-123; lang=en', 'iengineer_auth')).to.equal(
        'at-123',
      );
    });

    it(`should ignore the whitespace around names and values ${TestTypes.UNIT}`, () => {
      expect(
        readCookie('theme=dark;   iengineer_auth = at-123 ;lang=en', 'iengineer_auth'),
      ).to.equal('at-123');
    });

    it(`should return undefined when the header has no cookie of that name ${TestTypes.UNIT}`, () => {
      expect(readCookie('theme=dark; lang=en', 'iengineer_auth')).to.equal(undefined);
    });

    it(`should not match a longer name that starts with the name ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth_refresh=rt-0001', 'iengineer_auth')).to.equal(undefined);
    });

    it(`should find the name when a longer name starting with it comes first ${TestTypes.UNIT}`, () => {
      expect(
        readCookie('iengineer_auth_refresh=rt-0001; iengineer_auth=at-123', 'iengineer_auth'),
      ).to.equal('at-123');
    });

    it(`should not match a longer name that ends with the name ${TestTypes.UNIT}`, () => {
      expect(readCookie('old_iengineer_auth=at-old', 'iengineer_auth')).to.equal(undefined);
    });

    it(`should decode a URI-encoded value ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth=eyJ0eXAi%3D%3D.a%20b', 'iengineer_auth')).to.equal(
        'eyJ0eXAi==.a b',
      );
    });

    it(`should keep the equals signs inside a value ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth=dG9rZW4=', 'iengineer_auth')).to.equal('dG9rZW4=');
    });

    it(`should return undefined when the value's encoding is malformed ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth=%E0%A4%A', 'iengineer_auth')).to.equal(undefined);
    });

    it(`should return an empty string when the cookie has no value ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth=', 'iengineer_auth')).to.equal('');
    });

    it(`should return the first value when the name appears twice ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth=first; iengineer_auth=second', 'iengineer_auth')).to.equal(
        'first',
      );
    });

    it(`should skip a pair without an equals sign ${TestTypes.UNIT}`, () => {
      expect(readCookie('iengineer_auth; iengineer_auth=at-123', 'iengineer_auth')).to.equal(
        'at-123',
      );
    });

    it(`should return undefined when the header is empty ${TestTypes.UNIT}`, () => {
      expect(readCookie('', 'iengineer_auth')).to.equal(undefined);
    });

    it(`should return undefined when there is no header ${TestTypes.UNIT}`, () => {
      expect(readCookie(undefined, 'iengineer_auth')).to.equal(undefined);
    });
  });

  describe('createSocketAuthenticator', () => {
    const ACCESS_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.access.current';
    const AUTH_CONFIG = {
      open_id_config: ISSUER,
      client: 'iengineer',
      secret: 'client-secret',
      callbackUrl: 'https://iengineer.homelab.lan/api/v1/auth/code',
    };
    let oidcConfig: client.Configuration;
    let fetchUserInfo: SinonStub;
    let users: ReturnType<typeof createUsers>;

    function upgradeRequest(cookie: string | undefined) {
      return { headers: { cookie } } as IncomingMessage;
    }

    /** setupAuth with discovery stubbed is what makes auth active for the module. */
    async function configureAuth() {
      oidcConfig = providerConfig();
      stub(oidc, 'discovery').resolves(oidcConfig);
      stub(passport, 'use');
      stub(passport, 'initialize').returns(stub());
      await setupAuth({
        config: { getSection: stub().withArgs('auth').returns(AUTH_CONFIG) },
        logger: createLogger(),
        use: stub(),
        dao: { users: asUserDao(createUsers()) },
      } as unknown as Application);
    }

    beforeEach(async () => {
      await configureAuth();
      fetchUserInfo = stub(oidc, 'fetchUserInfo').resolves(
        USER_INFO as Awaited<ReturnType<typeof oidc.fetchUserInfo>>,
      );
      users = createUsers();
    });

    it(`should resolve undefined without asking the provider when auth is not configured ${TestTypes.EXTERNAL}`, async () => {
      // Auth is module state that setupAuth sets and nothing clears, so a fresh instance of the module is the only one
      // where it was never configured, whatever ran before this test.
      const fresh = (await import(
        './auth-strategies.js?unconfigured' as string
      )) as typeof import('./auth-strategies.js');
      const freshFetchUserInfo = stub(fresh.oidc, 'fetchUserInfo');
      const authenticate = fresh.createSocketAuthenticator(asUserDao(users));

      const user = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`));

      expect(user).to.equal(undefined);
      assert.notCalled(freshFetchUserInfo);
    });

    it(`should resolve undefined without asking the provider when there is no access token cookie ${TestTypes.EXTERNAL}`, async () => {
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const user = await authenticate(upgradeRequest('iengineer_auth_refresh=rt-rotated-0002'));

      expect(user).to.equal(undefined);
      assert.notCalled(fetchUserInfo);
    });

    it(`should resolve undefined without asking the provider when the upgrade has no cookie header ${TestTypes.EXTERNAL}`, async () => {
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const user = await authenticate(upgradeRequest(undefined));

      expect(user).to.equal(undefined);
      assert.notCalled(fetchUserInfo);
    });

    it(`should resolve undefined without asking the provider when the access token cookie is empty ${TestTypes.EXTERNAL}`, async () => {
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const user = await authenticate(upgradeRequest('iengineer_auth='));

      expect(user).to.equal(undefined);
      assert.notCalled(fetchUserInfo);
    });

    it(`should ask the provider who the access token cookie belongs to ${TestTypes.EXTERNAL}`, async () => {
      const authenticate = createSocketAuthenticator(asUserDao(users));

      await authenticate(upgradeRequest(`theme=dark; iengineer_auth=${ACCESS_TOKEN}`));

      assert.calledOnceWithExactly(
        fetchUserInfo,
        oidcConfig,
        ACCESS_TOKEN,
        client.skipSubjectCheck,
      );
    });

    it(`should find or create the user from the userinfo claims ${TestTypes.EXTERNAL}`, async () => {
      const authenticate = createSocketAuthenticator(asUserDao(users));

      await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`));

      assert.calledOnceWithExactly(users.findOrCreateBySub, SUB, 'Jane Racer');
    });

    it(`should resolve the user when the provider accepts the access token ${TestTypes.EXTERNAL}`, async () => {
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const user = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`));

      expect(user).to.deep.equal({
        id: 7,
        sub: SUB,
        publicId: '0123456789abcdef',
        displayName: 'Jane Racer',
        signInName: 'Jane Racer',
        username: 'jracer',
        email: 'jane@example.com',
        emailVerified: true,
        roles: [],
        groups: ['authentik Admins', 'iengineer-users'],
        iracingId: null,
        iracingName: null,
        discordId: null,
        discordName: null,
        iracingPending: null,
        preferences: DEFAULT_PREFERENCES,
        createdAt: USER_ROW.createdAt,
        updatedAt: USER_ROW.updatedAt,
      });
    });

    it(`should resolve undefined when the provider rejects the access token with a 401 ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.rejects(invalidToken());
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const user = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`));

      expect(user).to.equal(undefined);
      assert.notCalled(users.findOrCreateBySub);
    });

    it(`should reject with the provider error when the provider is unavailable (503) ${TestTypes.EXTERNAL}`, async () => {
      const failure = unexpectedStatus(503);
      fetchUserInfo.rejects(failure);
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const result = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`)).catch(
        (err) => err,
      );

      expect(result).to.equal(failure);
    });

    it(`should reject with the provider error when the provider answers 400 ${TestTypes.EXTERNAL}`, async () => {
      const failure = invalidGrant();
      fetchUserInfo.rejects(failure);
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const result = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`)).catch(
        (err) => err,
      );

      expect(result).to.equal(failure);
    });

    it(`should reject with the network error when the provider cannot be reached ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.rejects(NETWORK_FAILURE);
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const result = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`)).catch(
        (err) => err,
      );

      expect(result).to.equal(NETWORK_FAILURE);
    });

    it(`should reject with the database error when the user lookup fails ${TestTypes.EXTERNAL}`, async () => {
      const failure = new Error('Connection terminated unexpectedly');
      users.findOrCreateBySub.rejects(failure);
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const result = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`)).catch(
        (err) => err,
      );

      expect(result).to.equal(failure);
    });

    it(`should reject with a ZodError when the userinfo response has no subject ${TestTypes.EXTERNAL}`, async () => {
      fetchUserInfo.resolves({ email: 'jane@example.com' });
      const authenticate = createSocketAuthenticator(asUserDao(users));

      const result = await authenticate(upgradeRequest(`iengineer_auth=${ACCESS_TOKEN}`)).catch(
        (err) => err,
      );

      expect(result).to.be.an.instanceOf(ZodError);
    });
  });
});
